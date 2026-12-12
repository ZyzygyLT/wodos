import db from "@/lib/db"
import { sendNotificationPush } from "@/lib/notifications/emitter"

type AchievementEvent = {
  type: "create_hero" | "dungeon_complete" | "enemy_kills" | "level" | "arena_wins" | "join_clan" | "craft_items" | "items_acquired" | "gold_accumulated" | "fame" | "enchant_level" | "socket_rune" | "skills_unlocked" | "skills_upgraded" | "login"
  value?: number
  sourceRunId?: string
  killsByEnemyId?: Record<string, number>
}

type AchievementCondition = { type: string; target?: number; count?: number; level?: number; enemyId?: number }
type AchievementRewards = { gold?: number; fame?: number; ep?: number; items?: string[] }

export async function checkAchievements(heroId: string, event: AchievementEvent) {
  const hero = await db.hero.findFirst({
    where: { id: heroId },
    select: { id: true, level: true, fame: true, gold: true, arenaWins: true, _count: { select: { items: true } } },
  })
  if (!hero) return []

  const [achievements, heroAchievements] = await Promise.all([
    db.achievement.findMany(),
    db.heroAchievement.findMany({ where: { heroId } }),
  ])
  const completedIds = new Set(heroAchievements.filter(h => h.completed).map(h => h.achievementId))
  const needsUniqueItems = achievements.some(achievement => (achievement.condition as AchievementCondition).type === "unique_items")
  const stats = await buildHeroStats(heroId, hero, event, needsUniqueItems)
  const newCompletions: string[] = []

  for (const achievement of achievements) {
    if (completedIds.has(achievement.id)) continue

    const condition = achievement.condition as AchievementCondition
    const statKey = condition.type === "level_reach"
      ? "level"
      : condition.type === "kill_enemy"
        ? `enemy_kills:${condition.enemyId ?? ""}`
        : condition.type
    const target = condition.level ?? condition.target ?? condition.count ?? 1
    const current = stats[statKey] ?? 0
    const progress = Math.min(current, target)
    const isComplete = current >= target
    const progressData = { [condition.type]: progress }

    if (!isComplete) {
      await db.heroAchievement.upsert({
        where: { heroId_achievementId: { heroId, achievementId: achievement.id } },
        update: { progress: progressData },
        create: { heroId, achievementId: achievement.id, progress: progressData },
      })
      continue
    }

    const rewards = (achievement.rewards ?? {}) as AchievementRewards
    const completion = await db.$transaction(async tx => {
      await tx.heroAchievement.upsert({
        where: { heroId_achievementId: { heroId, achievementId: achievement.id } },
        update: { progress: progressData },
        create: { heroId, achievementId: achievement.id, progress: progressData },
      })

      const claimed = await tx.heroAchievement.updateMany({
        where: { heroId, achievementId: achievement.id, completed: false },
        data: { completed: true, completedAt: new Date(), progress: progressData },
      })
      if (claimed.count !== 1) return null

      const gold = Math.max(0, Math.floor(rewards.gold ?? 0))
      const fame = Math.max(0, Math.floor(rewards.fame ?? 0))
      const ep = Math.max(0, Math.floor(rewards.ep ?? 0))
      if (gold || fame || ep) {
        await tx.hero.update({
          where: { id: heroId },
          data: {
            ...(gold ? { gold: { increment: gold } } : {}),
            ...(fame ? { fame: { increment: fame } } : {}),
            ...(ep ? { epTotal: { increment: ep } } : {}),
          },
        })
      }

      if (rewards.items?.length) {
        const items = await tx.item.findMany({
          where: { slug: { in: rewards.items } },
          select: { id: true, slug: true },
        })
        const itemIds = new Map(items.map((item: { id: number; slug: string }) => [item.slug, item.id]))
        const missing = rewards.items.filter(slug => !itemIds.has(slug))
        if (missing.length) throw new Error(`Achievement ${achievement.slug} references missing reward items: ${missing.join(", ")}`)
        await tx.heroItem.createMany({
          data: rewards.items.map(slug => ({ heroId, itemId: itemIds.get(slug)! })),
        })
      }

      const levelUp = ep > 0
        ? await (await import("@/lib/level-up")).applyLevelUpInTransaction(tx, heroId)
        : null

      const title = "🏅 ¡Logro desbloqueado!"
      const body = achievement.name
      await tx.notification.create({
        data: {
          heroId,
          type: "achievement_unlock",
          title,
          body,
          data: { achievementId: achievement.id, achievementName: achievement.name },
          dedupeKey: `achievement:${heroId}:${achievement.id}`,
        },
      })
      return {
        notification: { heroId, title, body, data: { achievementId: achievement.id, achievementName: achievement.name } },
        levelUp,
      }
    })

    if (completion?.notification) {
      newCompletions.push(achievement.name)
      void sendNotificationPush(completion.notification).catch(() => undefined)
      if (completion.levelUp?.leveledUp) {
        const { publishLevelUpEffects } = await import("@/lib/level-up")
        publishLevelUpEffects(heroId, completion.levelUp)
      }
    }
  }

  return newCompletions
}

type AchievementHeroStats = {
  level: number
  fame: number
  gold: number
  arenaWins: number
  _count: { items: number }
}

async function buildHeroStats(heroId: string, hero: AchievementHeroStats, event: AchievementEvent, needsUniqueItems: boolean): Promise<Record<string, number>> {
  const stats: Record<string, number> = {
    create_hero: 0,
    dungeon_complete: 0,
    level: hero.level,
    arena_wins: hero.arenaWins,
    join_clan: 0,
    craft_items: 0,
    items_acquired: hero._count.items,
    unique_items: 0,
    kill_lobo_hambre: 0,
    gold_accumulated: hero.gold,
    fame: hero.fame,
    enchant_level: 0,
    socket_rune: 0,
    skills_unlocked: 0,
    skills_upgraded: 0,
    login: 0,
  }

  if (needsUniqueItems) {
    const uniqueItems = await db.heroItem.findMany({
      where: { heroId },
      distinct: ["itemId"],
      select: { itemId: true },
    })
    stats.unique_items = uniqueItems.length
  }

  switch (event.type) {
    case "enemy_kills": {
      const previousRuns = await db.dungeonRun.findMany({
        where: {
          OR: [{ heroId }, { participants: { some: { heroId } } }],
          postProcessing: {
            is: {
              status: "completed",
              ...(event.sourceRunId ? { runId: { not: event.sourceRunId } } : {}),
            },
          },
        },
        select: { postProcessing: { select: { payload: true } } },
      })
      const killsByEnemyId: Record<string, number> = { ...(event.killsByEnemyId ?? {}) }
      for (const run of previousRuns) {
        const payload = run.postProcessing?.payload as {
          result?: { log?: Array<{ type?: string; targetEnemyId?: number }> }
        } | undefined
        for (const entry of payload?.result?.log ?? []) {
          if (entry.type !== "death" || !Number.isSafeInteger(entry.targetEnemyId) || (entry.targetEnemyId ?? 0) <= 0) continue
          const enemyId = String(entry.targetEnemyId)
          killsByEnemyId[enemyId] = (killsByEnemyId[enemyId] ?? 0) + 1
        }
      }
      for (const [enemyId, count] of Object.entries(killsByEnemyId)) {
        stats[`enemy_kills:${enemyId}`] = count
      }
      // Enemy ID 1 is the seeded Lobo Hambriento. Keep the achievement's
      // descriptive condition while deriving progress from canonical IDs.
      stats.kill_lobo_hambre = stats["enemy_kills:1"] ?? 0
      break
    }
    case "create_hero":
      stats.create_hero = event.value ?? 0
      break
    case "dungeon_complete":
      stats.dungeon_complete = event.value ?? await db.dungeonRun.count({
        where: { status: "done", OR: [{ heroId }, { participants: { some: { heroId } } }] },
      })
      break
    case "craft_items":
      stats.craft_items = await db.heroItem.count({ where: { heroId } })
      break
    case "join_clan": {
      const member = await db.clanMember.findUnique({ where: { heroId } })
      stats.join_clan = member ? 1 : 0
      break
    }
    case "enchant_level": {
      const maxLevel = await db.heroItem.aggregate({ where: { heroId, upgradeLevel: { gt: 0 } }, _max: { upgradeLevel: true } })
      stats.enchant_level = maxLevel._max.upgradeLevel ?? 0
      break
    }
    case "socket_rune": {
      const count = await db.heroItem.count({ where: { heroId, runesIn: { not: "[]" } } })
      stats.socket_rune = count > 0 ? 1 : 0
      break
    }
    case "skills_unlocked":
      stats.skills_unlocked = await db.heroSkill.count({ where: { heroId } })
      break
    case "skills_upgraded": {
      const maxRank = await db.heroSkill.aggregate({ where: { heroId }, _max: { rank: true } })
      stats.skills_upgraded = maxRank._max.rank ?? 0
      break
    }
    case "login": {
      const currentHero = await db.hero.findFirst({ where: { id: heroId }, select: { loginStreak: true } })
      stats.login = currentHero?.loginStreak ?? 0
      break
    }
  }
  return stats
}
