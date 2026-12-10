import { randomUUID } from "node:crypto"
import type { Prisma } from "@/generated/prisma"
import db from "@/lib/db"
import { trackQuestCompleted } from "@/lib/analytics/events"
import { applyLevelUpInTransaction, publishLevelUpEffects, type LevelUpResult } from "@/lib/level-up"
import logger from "@/lib/logger"
import { sendNotificationPush } from "@/lib/notifications/emitter"
import { adjustRepInTransaction, publishFactionRepEffects, type FactionRepUpdateResult } from "@/services/faction.service"

type QuestProgressEvent = {
  type: "dungeon_complete" | "total_kills" | "ep_total" | "level" | "arena_wins" | "skills_unlocked" | "skills_upgraded" | "enchant_item" | "socket_rune" | "craft_items" | "login"
  dungeonSlug?: string
  kills?: number
  value?: number
  sourceRunId?: string
}

type QuestRewards = { ep?: number; gold?: number; fame?: number; items?: string[] }

type QuestCompletionNotice = {
  heroId: string
  title: string
  body: string
  data: { questName: string; rewards: QuestRewards }
}

/**
 * Persist the in-app notice in the same transaction as quest completion and
 * rewards. Push delivery happens after commit and can never erase this notice.
 */
async function persistQuestCompletionNotice(
  tx: Prisma.TransactionClient,
  heroId: string,
  heroQuestId: string,
  questName: string,
  rewards: QuestRewards,
  completionId: string,
): Promise<QuestCompletionNotice> {
  const notice: QuestCompletionNotice = {
    heroId,
    title: "¡Quest completada!",
    body: `${questName} — +${rewards.ep ?? 0} EP, +${rewards.gold ?? 0} oro`,
    data: { questName, rewards },
  }
  await tx.notification.create({
    data: {
      ...notice,
      type: "quest_complete",
      data: notice.data,
      dedupeKey: `quest_complete:${heroQuestId}:${completionId}`,
    },
  })
  return notice
}

/** Grants configured item slugs inside the quest-completion transaction. */
async function grantQuestItemRewards(tx: Prisma.TransactionClient, heroId: string, rewards: QuestRewards) {
  const itemSlugs = rewards.items ?? []
  if (itemSlugs.length === 0) return

  const items = await tx.item.findMany({
    where: { slug: { in: [...new Set(itemSlugs)] } },
    select: { id: true, slug: true },
  })
  const itemIdsBySlug = new Map(items.map((item: { id: number; slug: string }) => [item.slug, item.id]))
  const missingSlugs = [...new Set(itemSlugs)].filter(slug => !itemIdsBySlug.has(slug))
  if (missingSlugs.length > 0) {
    throw new Error(`No se pueden entregar los objetos de misión inexistentes: ${missingSlugs.join(", ")}`)
  }

  await tx.heroItem.createMany({
    data: itemSlugs.map(slug => ({ heroId, itemId: itemIdsBySlug.get(slug)! })),
  })
}

export async function updateQuestProgress(heroId: string, event: QuestProgressEvent) {
  const heroQuests = await db.heroQuest.findMany({
    where: { heroId, status: "active" },
    include: { quest: true },
  })

  for (const candidate of heroQuests) {
    const objectives = candidate.quest.objectives as any[]
    const matching = objectives.filter(obj =>
      obj.type === event.type &&
      !(obj.dungeonSlug && obj.dungeonSlug !== event.dungeonSlug)
    )
    if (matching.length === 0) continue

    try {
      const completion = await db.$transaction(async tx => {
        if (event.sourceRunId) {
          await tx.dungeonRunRewardGrant.create({
            data: { runId: event.sourceRunId, heroId, kind: `quest_progress:${candidate.id}:${event.type}` },
          })
        }

        // Serialize progress changes for this hero-quest, including concurrent runs.
        await tx.$queryRaw`SELECT "id" FROM "hero_quests" WHERE "id" = ${candidate.id} FOR UPDATE`
        const current = await tx.heroQuest.findUnique({
          where: { id: candidate.id },
          include: { quest: true },
        })
        if (!current || current.status !== "active") return null

        const currentObjectives = current.quest.objectives as any[]
        const progress = { ...(current.progress as Record<string, number>) }
        let updated = false
        // A completed dungeon is one objective event, regardless of how many enemies
        // were defeated during it. Kill counts belong only to total_kills objectives.
        const increment = event.type === "dungeon_complete"
          ? 1
          : event.type === "total_kills"
            ? event.kills ?? event.value ?? 1
            : event.value ?? 1
        for (const obj of currentObjectives) {
          if (obj.type !== event.type) continue
          if (obj.dungeonSlug && obj.dungeonSlug !== event.dungeonSlug) continue
          progress[obj.id] = Math.min((progress[obj.id] || 0) + increment, obj.required)
          updated = true
        }
        if (!updated) return null

        const allDone = currentObjectives.every(obj => (progress[obj.id] || 0) >= obj.required)
        if (!allDone) {
          await tx.heroQuest.update({ where: { id: current.id }, data: { progress } })
          return null
        }

        const completedAt = new Date()
        const completionId = randomUUID()
        const claimed = await tx.heroQuest.updateMany({
          where: { id: current.id, status: "active" },
          data: { status: "completed", progress, completedAt },
        })
        if (claimed.count !== 1) return null

        const rewards = current.quest.rewards as QuestRewards
        await tx.hero.update({
          where: { id: heroId },
          data: {
            epTotal: { increment: rewards.ep || 0 },
            gold: { increment: rewards.gold || 0 },
            fame: { increment: rewards.fame || 0 },
          },
        })
        await grantQuestItemRewards(tx, heroId, rewards)
        const levelUp = await applyLevelUpInTransaction(tx, heroId)
        const completionSourceId = `${current.id}:${completionId}`
        const factionUpdates = await grantFactionRepForQuest(tx, heroId, current.quest.type, completionSourceId)
        await chainNextQuest(tx, heroId, current.quest)
        const notification = await persistQuestCompletionNotice(
          tx, heroId, current.id, current.quest.name, rewards, completionId,
        )
        return { quest: current.quest, rewards, heroQuestId: current.id, levelUp, factionUpdates, notification }
      })

      if (completion) await afterQuestCompletion(
        heroId, completion.quest, completion.rewards, completion.levelUp,
        completion.factionUpdates, completion.notification, event.sourceRunId,
      )
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "P2002" && event.sourceRunId) continue
      throw error
    }
  }
}

async function afterQuestCompletion(
  heroId: string,
  quest: any,
  rewards: any,
  levelUp: LevelUpResult,
  factionUpdates: { factionId: number; result: FactionRepUpdateResult | null }[],
  notification: QuestCompletionNotice,
  sourceRunId?: string,
) {
  try {
    const hero = await db.hero.findFirst({ where: { id: heroId }, select: { userId: true } })
    if (hero) {
      trackQuestCompleted(hero.userId, { questName: quest.name, questType: quest.type })
    }
  } catch (error) {
    logger.error("quests", "Quest completion analytics failed", error)
  }

  // The in-app notification already committed atomically with the rewards.
  // Push is best-effort; a provider outage cannot lose the in-app notice.
  void sendNotificationPush(notification)

  publishLevelUpEffects(heroId, levelUp, sourceRunId)
  for (const update of factionUpdates) {
    Promise.resolve(publishFactionRepEffects(heroId, update.factionId, update.result))
      .catch(e => logger.error("quest-progress", "Faction title notification failed", e))
  }
}

async function grantFactionRepForQuest(
  tx: Prisma.TransactionClient,
  heroId: string,
  questType: string,
  completionSourceId: string,
): Promise<{ factionId: number; result: FactionRepUpdateResult | null }[]> {
  const source = { sourceType: "quest_completion", sourceId: completionSourceId }
  const rewards = questType === "main"
    ? [{ factionId: 1, amount: 10 }, { factionId: 5, amount: 5 }]
    : questType === "daily"
      ? [{ factionId: 2, amount: 3 }]
      : questType === "clan"
        ? [{ factionId: 1, amount: 5 }]
        : []

  const updates: { factionId: number; result: FactionRepUpdateResult | null }[] = []
  for (const reward of rewards) {
    const result = await adjustRepInTransaction(tx, heroId, reward.factionId, reward.amount, source)
    updates.push({ factionId: reward.factionId, result })
  }
  return updates
}

async function chainNextQuest(tx: Prisma.TransactionClient, heroId: string, quest: any) {
  if (!quest.chainNext) return
  const nextQuest = await tx.quest.findUnique({ where: { slug: quest.chainNext } })
  if (!nextQuest) return

  // A chained quest may have a higher level requirement than the quest just
  // completed. Leave it unactivated until the hero reaches that level; the
  // quests endpoint will then expose it as available.
  const hero = await tx.hero.findUnique({ where: { id: heroId }, select: { level: true } })
  if (!hero || hero.level < nextQuest.levelReq) return

  const initialProgress: Record<string, number> = {}
  const nextObjs = nextQuest.objectives as any[]
  for (const obj of nextObjs) initialProgress[obj.id] = 0
  await tx.heroQuest.upsert({
    where: { heroId_questId: { heroId, questId: nextQuest.id } },
    update: {},
    create: { heroId, questId: nextQuest.id, progress: initialProgress },
  })
}


/**
 * Claims a manually completed quest through the same atomic reward path as
 * event-driven completion. This keeps rewards, level-ups, faction reputation,
 * and chained quest activation consistent.
 */
export async function completeQuestManually(heroId: string, questId: string) {
  const completion = await db.$transaction(async tx => {
    const initial = await tx.heroQuest.findUnique({
      where: { heroId_questId: { heroId, questId } },
      select: { id: true },
    })
    if (!initial) return { error: "not_found" as const }
    await tx.$queryRaw`SELECT "id" FROM "hero_quests" WHERE "id" = ${initial.id} FOR UPDATE`
    const current = await tx.heroQuest.findUnique({
      where: { id: initial.id },
      include: { quest: true },
    })
    if (!current) return { error: "not_found" as const }
    if (current.status !== "active") return { error: "already_completed" as const }

    const objectives = current.quest.objectives as { id: string; required?: number }[]
    const progress = current.progress as Record<string, number>
    const allDone = objectives.every(obj => (progress[obj.id] || 0) >= (obj.required || 1))
    if (!allDone) return { error: "objectives_incomplete" as const }

    const completedAt = new Date()
    const completionId = randomUUID()
    const claimed = await tx.heroQuest.updateMany({
      where: { id: current.id, status: "active" },
      data: { status: "completed", completedAt },
    })
    if (claimed.count !== 1) return { error: "already_completed" as const }

    const rewards = current.quest.rewards as QuestRewards
    await tx.hero.update({
      where: { id: heroId },
      data: {
        epTotal: { increment: rewards.ep || 0 },
        gold: { increment: rewards.gold || 0 },
        fame: { increment: rewards.fame || 0 },
      },
    })
    await grantQuestItemRewards(tx, heroId, rewards)
    const levelUp = await applyLevelUpInTransaction(tx, heroId)
    const completionSourceId = `${current.id}:${completionId}`
    const factionUpdates = await grantFactionRepForQuest(tx, heroId, current.quest.type, completionSourceId)
    await chainNextQuest(tx, heroId, current.quest)
    const notification = await persistQuestCompletionNotice(
      tx, heroId, current.id, current.quest.name, rewards, completionId,
    )
    return { quest: current.quest, rewards, levelUp, factionUpdates, notification }
  })

  if ("error" in completion) return completion
  await afterQuestCompletion(
    heroId, completion.quest, completion.rewards, completion.levelUp,
    completion.factionUpdates, completion.notification,
  )
  return completion
}
