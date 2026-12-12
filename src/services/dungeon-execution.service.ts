import db from '@/lib/db'
import { splitIntegerReward } from '@/lib/reward-distribution'
import type { RunResult, HeroData } from '@/lib/combat-engine/dungeon-runner'
import { applyLevelUpInTransaction, publishLevelUpEffectsDurably, type LevelUpResult } from '@/lib/level-up'
import { grantMaterialDrops } from '@/lib/craft/material-drops'
import { updateQuestProgress } from '@/lib/quests/progress'
import { checkAchievements } from '@/lib/achievements/checker'
import { notify } from '@/lib/notifications/emitter'
import { trackDungeonCompleted } from "@/lib/analytics/events"
import logger from "@/lib/logger"
import { trackHeroEventProgress } from '@/services/event.service'
import { adjustRep } from '@/services/faction.service'

interface DungeonRewardShare {
  heroId: string
  epGained: number
  goldGained: number
  fameGained: number
}

function createDungeonRewardShares(result: RunResult): DungeonRewardShare[] {
  const finalStates = result.heroesFinalState
  const heroIds = finalStates.map(hero => hero.id)
  if (
    heroIds.length === 0 ||
    heroIds.some(id => typeof id !== "string" || id.length === 0) ||
    new Set(heroIds).size !== heroIds.length
  ) {
    throw new Error("DUNGEON_PARTICIPANT_ROSTER_INVALID")
  }

  const epShares = splitIntegerReward(result.epGained, heroIds.length)
  const goldShares = splitIntegerReward(result.goldGained, heroIds.length)
  const fameShares = splitIntegerReward(result.fameGained, heroIds.length)
  return finalStates.map((hero, index) => ({
    heroId: hero.id,
    epGained: epShares[index],
    goldGained: goldShares[index],
    fameGained: fameShares[index],
  }))
}

function validateRewardShares(
  result: RunResult,
  rewardShares: DungeonRewardShare[],
): DungeonRewardShare[] {
  const finalIds = result.heroesFinalState.map(hero => hero.id)
  const totals = [result.epGained, result.goldGained, result.fameGained]
  const dimensions = ["epGained", "goldGained", "fameGained"] as const
  const hasInvalidRoster =
    finalIds.length === 0 ||
    finalIds.some(id => typeof id !== "string" || id.length === 0) ||
    new Set(finalIds).size !== finalIds.length
  const hasInvalidShares =
    rewardShares.length !== finalIds.length ||
    rewardShares.some((share, index) =>
      share.heroId !== finalIds[index] ||
      dimensions.some(key => !Number.isSafeInteger(share[key]) || share[key] < 0)
    )
  const sumsMatchTotals = dimensions.every((key, index) => {
    const total = totals[index]
    const sum = rewardShares.reduce((value, share) => value + share[key], 0)
    return Number.isSafeInteger(total) && total >= 0 && Number.isSafeInteger(sum) && sum === total
  })

  if (hasInvalidRoster || hasInvalidShares || !sumsMatchTotals) {
    throw new Error("DUNGEON_REWARD_SHARES_INVALID")
  }
  return rewardShares
}

interface PersistParams {
  runId: string
  result: RunResult
  heroesData: HeroData[]
  totalHeroes: number
  isGroup: boolean
  dungeon?: { id: number; name: string; slug: string }
  clanMemberRec?: { clanId: string; clan: { upgrades: { upgradeId: string; tier: number }[] } } | null
}

export async function persistRunResult(tx: Parameters<Parameters<typeof db.$transaction>[0]>[0], params: PersistParams) {
  const { runId, result, heroesData } = params
  const heroDataById = new Map(heroesData.map(hero => [hero.id, hero]))
  const finalHeroIds = result.heroesFinalState.map(hero => hero.id)
  if (
    heroDataById.size !== heroesData.length ||
    heroDataById.size !== finalHeroIds.length ||
    finalHeroIds.some(id => !heroDataById.has(id))
  ) {
    throw new Error("DUNGEON_PARTICIPANT_ROSTER_MISMATCH")
  }
  const rewardShares = createDungeonRewardShares(result)
  const settledAt = new Date()
  const activeWeeklyEvents = await tx.weeklyEvent.findMany({
    where: { isActive: true, startsAt: { lte: settledAt }, endsAt: { gte: settledAt } },
    select: { id: true },
  })
  const finalized = await tx.dungeonRun.updateMany({
    where: { id: runId, status: 'running' },
    data: {
      status: result.victory ? 'done' : 'failed',
      result: result.victory ? 'victory' : 'defeat',
      report: result.log as unknown as any,
      levelReports: result.levelReports as unknown as any,
      levelsCleared: result.levelsCleared,
      epGained: result.epGained,
      goldGained: result.goldGained,
      fameGained: result.fameGained,
      loot: result.loot,
      executedAt: settledAt,
      completesAt: settledAt,
    },
  })
  if (finalized.count !== 1) {
    throw new Error('DUNGEON_RUN_ALREADY_FINALIZED')
  }

  const consumedByHero = new Map<string, string[]>()
  for (const consumedItem of result.consumedConsumables ?? []) {
    const ids = consumedByHero.get(consumedItem.heroId) ?? []
    ids.push(consumedItem.heroItemId)
    consumedByHero.set(consumedItem.heroId, ids)
  }
  for (const [heroId, consumedIds] of consumedByHero) {
    const consumed = await tx.heroItem.deleteMany({
      where: { id: { in: consumedIds }, heroId },
    })
    if (consumed.count !== consumedIds.length) throw new Error('DUNGEON_CONSUMABLE_INVENTORY_MISMATCH')
  }

  const levelUps: Array<{ heroId: string; result: LevelUpResult }> = []
  for (const [index, fs] of result.heroesFinalState.entries()) {
    const share = rewardShares[index]
    await tx.hero.update({
      where: { id: fs.id },
      data: {
        epTotal: { increment: share.epGained },
        gold: { increment: share.goldGained },
        fame: { increment: share.fameGained },
        hpCurrent: fs.hp,
        mpCurrent: fs.mp,
        lastResourceRegenerationAt: new Date(),
        dungeonRegisteredId: null,
      },
    })
    const levelUp = await applyLevelUpInTransaction(tx, fs.id)
    levelUps.push({ heroId: fs.id, result: levelUp })
  }

  if (result.loot && result.loot.length > 0) {
    await persistLootToHeroes(tx, result, params.isGroup)
  }

  if (params.dungeon) {
    await tx.dungeonRunPostProcessing.create({
      data: {
        runId,
        payload: {
          result,
          heroIds: result.heroesFinalState.map(hero => hero.id),
          rewardShares,
          weeklyEventIds: activeWeeklyEvents.map(event => event.id),
          clanEventId: activeWeeklyEvents[0]?.id ?? null,
          analyticsTimestamp: settledAt.toISOString(),
          totalHeroes: params.totalHeroes,
          dungeon: params.dungeon,
          clanMemberRec: params.clanMemberRec ?? null,
          levelUps,
        } as any,
      },
    })
  }

  return { levelUps }
}

async function persistLootToHeroes(tx: any, result: RunResult, isGroup: boolean) {
  const participantIds = new Set(result.heroesFinalState.map(hero => hero.id))
  const lootByHero = new Map<string, Array<{ itemId: number; qty: number }>>()
  for (const loot of result.loot) {
    // Unassigned legacy loot may fall back to the sole hero in a solo run,
    // but must never be attributed to the leader in a group expedition.
    const heroId = loot.heroId ?? (!isGroup ? result.heroesFinalState[0]?.id : undefined)
    if (!heroId) continue
    if (!participantIds.has(heroId)) {
      throw new Error("DUNGEON_LOOT_OWNER_NOT_IN_PARTICIPANT_ROSTER")
    }
    if (!Number.isSafeInteger(loot.itemId) || loot.itemId <= 0 ||
      !Number.isSafeInteger(loot.qty) || loot.qty <= 0) {
      throw new Error("DUNGEON_LOOT_ENTRY_INVALID")
    }
    if (!lootByHero.has(heroId)) lootByHero.set(heroId, [])
    lootByHero.get(heroId)!.push({ itemId: loot.itemId, qty: loot.qty })
  }
  for (const [heroId, items] of lootByHero) {
    const data = items.flatMap(loot =>
      Array.from({ length: loot.qty }, () => ({
        heroId,
        itemId: loot.itemId,
        equipped: false,
      }))
    )
    const inserted = await tx.heroItem.createMany({ data })
    if (inserted.count !== data.length) {
      throw new Error("DUNGEON_LOOT_INVENTORY_MISMATCH")
    }
  }
}

interface PostRunParams {
  result: RunResult
  heroesData: HeroData[]
  rewardShares?: DungeonRewardShare[]
  weeklyEventIds?: string[]
  clanEventId?: string | null
  analyticsTimestamp?: string
  totalHeroes: number
  dungeon: { id: number; name: string; slug: string }
  runId: string
  levelUps: Array<{ heroId: string; result: LevelUpResult }>
  clanMemberRec?: { clanId: string; clan: { upgrades: { upgradeId: string; tier: number }[] } } | null
}

interface PersistedPostRunPayload {
  result: RunResult
  heroIds: string[]
  rewardShares?: DungeonRewardShare[]
  weeklyEventIds?: string[]
  clanEventId?: string | null
  analyticsTimestamp?: string
  totalHeroes: number
  dungeon: { id: number; name: string; slug: string }
  clanMemberRec: PostRunParams["clanMemberRec"]
  levelUps: Array<{ heroId: string; result: LevelUpResult }>
}

const POST_RUN_STALE_AFTER_MS = 10 * 60 * 1000
const POST_RUN_MAX_RETRY_DELAY_MS = 5 * 60 * 1000

/**
 * Claims and executes the durable post-settlement task. The conditional update
 * prevents cron and queue workers from processing the same run concurrently.
 */
export async function processDungeonRunPostProcessing(runId: string): Promise<boolean> {
  const now = new Date()
  const staleBefore = new Date(now.getTime() - POST_RUN_STALE_AFTER_MS)
  const claimed = await db.dungeonRunPostProcessing.updateMany({
    where: {
      runId,
      OR: [
        { status: { in: ["pending", "failed"] }, nextAttemptAt: { lte: now } },
        { status: "processing", startedAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: "processing",
      attempts: { increment: 1 },
      startedAt: now,
      lastError: null,
    },
  })
  if (claimed.count !== 1) return false

  const task = await db.dungeonRunPostProcessing.findUnique({ where: { runId } })
  if (!task) return false

  try {
    const payload = task.payload as unknown as PersistedPostRunPayload
    await processPostRun({
      result: payload.result,
      heroesData: payload.heroIds.map(id => ({ id } as HeroData)),
      rewardShares: payload.rewardShares,
      weeklyEventIds: payload.weeklyEventIds,
      clanEventId: payload.clanEventId,
      analyticsTimestamp: payload.analyticsTimestamp,
      totalHeroes: payload.totalHeroes,
      dungeon: payload.dungeon,
      runId,
      clanMemberRec: payload.clanMemberRec,
      levelUps: payload.levelUps,
    })
    // startedAt is the lease identity: a worker whose lease was reclaimed
    // must not complete the task owned by the newer worker.
    await db.dungeonRunPostProcessing.updateMany({
      where: { runId, status: "processing", startedAt: now },
      data: { status: "completed", completedAt: new Date(), startedAt: null, lastError: null },
    })
    return true
  } catch (error) {
    const attempts = Number(task.attempts ?? 1)
    const delay = Math.min(POST_RUN_MAX_RETRY_DELAY_MS, 5_000 * Math.pow(2, Math.max(0, attempts - 1)))
    await db.dungeonRunPostProcessing.updateMany({
      where: { runId, status: "processing", startedAt: now },
      data: {
        status: "failed",
        startedAt: null,
        lastError: error instanceof Error ? error.message.slice(0, 2000) : String(error).slice(0, 2000),
        nextAttemptAt: new Date(Date.now() + delay),
      },
    })
    throw error
  }
}

/** Retry pending, failed, and abandoned post-run tasks from the dungeon cron. */
export async function processPendingDungeonRunPostProcessing(limit = 20) {
  const now = new Date()
  const staleBefore = new Date(now.getTime() - POST_RUN_STALE_AFTER_MS)
  const tasks = await db.dungeonRunPostProcessing.findMany({
    where: {
      OR: [
        { status: { in: ["pending", "failed"] }, nextAttemptAt: { lte: now } },
        { status: "processing", startedAt: { lt: staleBefore } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { runId: true },
  })

  let completed = 0
  for (const task of tasks) {
    try {
      if (await processDungeonRunPostProcessing(task.runId)) completed++
    } catch (error) {
      logger.error("dungeon-post-processing", `No se pudo completar el post-procesamiento de ${task.runId}`, error)
    }
  }
  return { attempted: tasks.length, completed }
}

export async function processPostRun(params: PostRunParams) {
  const { result, heroesData, dungeon, runId, clanMemberRec, levelUps } = params
  const rewardShares = validateRewardShares(
    result,
    params.rewardShares ?? createDungeonRewardShares(result),
  )
  const failures: string[] = []

  // Death log entries identify the defeated unit via targetId (not actorId).
  // Exclude participant heroes so their deaths never count as enemy kills.
  const participantIds = new Set(heroesData.map(hero => hero.id))
  const enemyDeaths = result.log.filter(
    entry => entry.type === 'death' &&
      typeof entry.targetId === 'string' &&
      !participantIds.has(entry.targetId)
  )
  const kills = enemyDeaths.length
  const bossKills = enemyDeaths.filter(entry => entry.isBoss === true).length
  const enemyKillsById = enemyDeaths.reduce<Record<string, number>>((counts, entry) => {
    if (Number.isSafeInteger(entry.targetEnemyId) && (entry.targetEnemyId ?? 0) > 0) {
      const enemyId = String(entry.targetEnemyId)
      counts[enemyId] = (counts[enemyId] ?? 0) + 1
    }
    return counts
  }, {})

  for (const [index, fs] of result.heroesFinalState.entries()) {
    const share = rewardShares[index]
    await processPostRunForHero(fs.id, {
      result, dungeon, runId, kills, bossKills, enemyKillsById,
      epShare: share.epGained,
      goldShare: share.goldGained,
      levelUp: levelUps.find(entry => entry.heroId === fs.id)?.result,
      weeklyEventIds: params.weeklyEventIds,
    }, failures)
  }

  // Clan event contribution belongs to the expedition, not to each participant.
  // Apply it once so group size cannot multiply the same kill count.
  await runPostRunEffect(failures, 'clan event contribution', runId, () =>
    contributeToEvent(clanMemberRec, kills, runId, result.heroesFinalState[0]?.id, params.clanEventId)
  )
  await runPostRunEffect(failures, 'analytics', runId, () =>
    trackAnalytics(result, heroesData, dungeon, runId, params.analyticsTimestamp)
  )

  // Keep the outbox retryable, but never let one optional integration prevent
  // the remaining independent effects (or other party members) from running.
  if (failures.length > 0) {
    throw new Error(`DUNGEON_POST_PROCESSING_PARTIAL_FAILURE: ${failures.join('; ')}`)
  }
}

interface PostRunHeroContext {
  result: RunResult
  dungeon: { id: number; name: string; slug: string }
  runId: string
  weeklyEventIds?: string[]
  kills: number
  bossKills: number
  enemyKillsById: Record<string, number>
  epShare: number
  goldShare: number
  levelUp?: LevelUpResult
}

async function runPostRunEffect(
  failures: string[],
  effect: string,
  subjectId: string,
  action: () => Promise<unknown> | unknown,
) {
  try {
    await action()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    failures.push(`${effect} [${subjectId}]: ${message}`)
    logger.error('dungeon-post-processing', `Falló el efecto "${effect}" para ${subjectId}`, error)
  }
}

async function processPostRunForHero(heroId: string, ctx: PostRunHeroContext, failures: string[]) {
  const { result, dungeon, runId, kills, bossKills, enemyKillsById, epShare, goldShare, levelUp, weeklyEventIds } = ctx
  if (levelUp) {
    await runPostRunEffect(failures, 'level-up effects', heroId, () =>
      publishLevelUpEffectsDurably(heroId, levelUp, runId)
    )
  }

  await runPostRunEffect(failures, 'material drops', heroId, () =>
    grantMaterialDrops(heroId, dungeon.id, runId)
  )
  if (result.victory) {
    await runPostRunEffect(failures, 'dungeon quest progress', heroId, () =>
      updateQuestProgress(heroId, { type: 'dungeon_complete', dungeonSlug: dungeon.slug, kills, sourceRunId: runId })
    )
  }
  if (kills > 0) {
    await runPostRunEffect(failures, 'kill quest progress', heroId, () =>
      updateQuestProgress(heroId, { type: 'total_kills', dungeonSlug: dungeon.slug, kills, sourceRunId: runId })
    )
  }
  await runPostRunEffect(failures, 'experience quest progress', heroId, () =>
    updateQuestProgress(heroId, { type: 'ep_total', value: epShare, sourceRunId: runId })
  )
  if (result.victory) {
    await runPostRunEffect(failures, 'achievement checks', heroId, () =>
      checkAchievements(heroId, { type: 'dungeon_complete' })
    )
  }
  if (Object.keys(enemyKillsById).length > 0) {
    await runPostRunEffect(failures, 'enemy achievement checks', heroId, () =>
      checkAchievements(heroId, { type: 'enemy_kills', sourceRunId: runId, killsByEnemyId: enemyKillsById })
    )
  }
  if (kills > 0) {
    await runPostRunEffect(failures, 'invasion event progress', heroId, () =>
      trackHeroEventProgress(heroId, 'invasion', kills, runId, weeklyEventIds)
    )
  }
  if (result.victory) {
    await runPostRunEffect(failures, 'dungeon event progress', heroId, () =>
      trackHeroEventProgress(heroId, 'dungeon', 1, runId, weeklyEventIds)
    )
  }
  if (bossKills > 0) {
    await runPostRunEffect(failures, 'boss event progress', heroId, () =>
      trackHeroEventProgress(heroId, 'boss', bossKills, runId, weeklyEventIds)
    )
  }

  const repGain = result.victory ? 5 : 1
  const source = { sourceType: 'dungeon_run', sourceId: runId }
  await runPostRunEffect(failures, 'guard faction reputation', heroId, () =>
    adjustRep(heroId, 1, repGain, undefined, source)
  )
  if (result.victory) {
    await runPostRunEffect(failures, 'scholar faction reputation', heroId, () =>
      adjustRep(heroId, 5, 2, undefined, source)
    )
  }
  await runPostRunEffect(failures, 'dungeon notification', heroId, () =>
    sendNotificationForHero(heroId, result, dungeon, runId, epShare, goldShare)
  )
}

type ClanMemberRecord = NonNullable<PostRunParams['clanMemberRec']>

async function contributeToEvent(
  clanMemberRec: ClanMemberRecord | null | undefined,
  kills: number,
  runId: string,
  leaderHeroId?: string,
  clanEventId?: string | null,
) {
  if (!clanMemberRec || kills <= 0 || !leaderHeroId || clanEventId === null) return
  const activeEvent = clanEventId
    ? { id: clanEventId }
    : await db.weeklyEvent.findFirst({
        where: { isActive: true, startsAt: { lte: new Date() }, endsAt: { gte: new Date() } },
        select: { id: true },
      })
  if (!activeEvent) return

  const score = Math.max(0, Math.min(Math.floor(kills), 1000))
  try {
    await db.$transaction(async tx => {
      await tx.dungeonRunRewardGrant.create({
        data: { runId, heroId: leaderHeroId, kind: `clan_event:${activeEvent.id}` },
      })
      await tx.clanEventParticipation.upsert({
        where: { clanId_eventId: { clanId: clanMemberRec.clanId, eventId: activeEvent.id } },
        update: { score: { increment: score } },
        create: { clanId: clanMemberRec.clanId, eventId: activeEvent.id, score },
      })
    })
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return
    throw error
  }
}

async function sendNotificationForHero(heroId: string, result: RunResult, dungeon: { id: number; name: string; slug: string }, runId: string, epShare: number, goldShare: number) {
  const lootCount = (result.loot ?? []).length
  await notify({
    heroId,
    type: result.victory ? 'dungeon_victory' : 'dungeon_defeat',
    title: result.victory ? `🏆 ${heroId.substring(0, 8)} venció ${dungeon.name}` : `⚔️ Derrota en ${dungeon.name}`,
    body: result.victory
      ? `${lootCount} items · +${epShare} EP · +${goldShare}💰`
      : `El grupo cayó en nivel ${result.levelsCleared + 1}. +${epShare} EP igual.`,
    data: { runId, dungeonId: dungeon.id },
    dedupeKey: `dungeon_run:${runId}:${heroId}`,
  })
}

async function trackAnalytics(
  result: RunResult,
  heroesData: HeroData[],
  dungeon: { id: number; name: string; slug: string },
  runId: string,
  analyticsTimestamp?: string,
) {
  try {
    const firstHero = heroesData[0]
    if (!firstHero) return
    trackDungeonCompleted(firstHero.id, {
      dungeonName: dungeon.name,
      victory: result.victory,
      epGained: result.epGained,
      goldGained: result.goldGained,
      lootCount: (result.loot as any[])?.length ?? 0,
      runId,
    }, {
      // PostHog deduplicates retries by event UUID, distinct ID, event name and timestamp.
      // Keep the settlement timestamp in the durable payload so retries across midnight
      // retain the same event identity.
      uuid: runId,
      timestamp: new Date(analyticsTimestamp ?? Date.now()),
    })
  } catch (e) {
    logger.error('dungeon-service', 'Error en analytics', e)
  }
}
