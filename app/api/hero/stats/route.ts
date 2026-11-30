import { NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { getIndividualDungeonRewards } from "@/lib/dungeon-run-rewards"

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const hero = await getActiveHeroByUserId(session.user.id)
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const runs = await db.dungeonRun.findMany({
    where: {
      OR: [
        { heroId: hero.id },
        { participants: { some: { heroId: hero.id } } },
      ],
      status: { in: ["done", "failed"] },
    },
    include: {
      dungeon: { select: { id: true, name: true, icon: true, difficulty: true, difficultyLabel: true } },
      participants: { select: { heroId: true } },
      postProcessing: { select: { payload: true } },
    },
    orderBy: { createdAt: "asc" },
  })

  const heroRuns = runs.map(run => ({
    ...run,
    ...getIndividualDungeonRewards(run, hero.id),
  }))
  const totalRuns = heroRuns.length
  const victories = heroRuns.filter(r => r.result === "victory").length
  const defeats = heroRuns.filter(r => r.result === "defeat").length
  const executionFailures = heroRuns.filter(isExecutionFailure).length
  const combatRuns = victories + defeats
  const totalEp = heroRuns.reduce((sum, run) => sum + (run.epGained ?? 0), 0)
  const totalGold = heroRuns.reduce((sum, run) => sum + (run.goldGained ?? 0), 0)
  const totalFame = heroRuns.reduce((sum, run) => sum + (run.fameGained ?? 0), 0)
  const totalLevelsCleared = heroRuns.reduce((sum, run) => sum + (run.levelsCleared ?? 0), 0)

  const dungeonStats = buildDungeonStats(heroRuns)
  const combatCounters = computeCombatCounters(heroRuns, hero.id)
  const firstRun = heroRuns.length > 0 ? heroRuns[0].createdAt : null
  const lastRun = heroRuns.length > 0 ? heroRuns.at(-1)!.createdAt : null

  return buildStatsResponse(totalRuns, combatRuns, victories, defeats, executionFailures, totalEp, totalGold, totalFame, totalLevelsCleared, firstRun, lastRun, dungeonStats, combatCounters)
}

function isExecutionFailure(run: { status: string; result: string | null }): boolean {
  return run.status === "failed" && run.result == null
}

interface CombatCounters {
  killByEnemy: Record<string, { name: string; icon: string; count: number }>
  damageByType: Record<string, number>
  totalDamageDealt: number
  totalDamageTaken: number
  totalHealingDone: number
  totalActions: number
  criticalHits: number
  dodges: number
  blocks: number
}

function buildDungeonStats(runs: any[]) {
  const stats: Record<number, { name: string; icon: string; runs: number; combatRuns: number; wins: number; defeats: number; executionFailures: number; totalEp: number; totalGold: number; difficulty: number; difficultyLabel: string }> = {}
  for (const run of runs) mergeDungeonRunIntoStats(run, stats)
  return Object.values(stats).sort((a, b) => b.runs - a.runs)
}

function mergeDungeonRunIntoStats(run: any, stats: Record<number, any>) {
  const dungeon = stats[run.dungeonId]
  const combatResult = run.result === "victory" || run.result === "defeat"
  const executionFailure = isExecutionFailure(run)
  if (dungeon) {
    dungeon.runs++
    if (combatResult) dungeon.combatRuns++
    if (run.result === "victory") dungeon.wins++
    if (run.result === "defeat") dungeon.defeats++
    if (executionFailure) dungeon.executionFailures++
    dungeon.totalEp += run.epGained ?? 0
    dungeon.totalGold += run.goldGained ?? 0
  } else {
    stats[run.dungeonId] = {
      name: run.dungeon.name, icon: run.dungeon.icon,
      runs: 1,
      combatRuns: combatResult ? 1 : 0,
      wins: run.result === "victory" ? 1 : 0,
      defeats: run.result === "defeat" ? 1 : 0,
      executionFailures: executionFailure ? 1 : 0,
      totalEp: run.epGained ?? 0, totalGold: run.goldGained ?? 0,
      difficulty: run.dungeon.difficulty, difficultyLabel: run.dungeon.difficultyLabel,
    }
  }
}

function buildStatsResponse(totalRuns: number, combatRuns: number, victories: number, defeats: number, executionFailures: number, totalEp: number, totalGold: number, totalFame: number, totalLevelsCleared: number, firstRun: Date | null, lastRun: Date | null, dungeonStats: any[], combatCounters: CombatCounters) {
  return NextResponse.json({
    summary: {
      totalRuns, combatRuns, victories, defeats, executionFailures,
      winRate: combatRuns > 0 ? Math.round((victories / combatRuns) * 100) : 0,
      totalEp, totalGold, totalFame,
      totalLevelsCleared,
      firstRun, lastRun,
    },
    dungeonStats,
    topEnemies: Object.values(combatCounters.killByEnemy).sort((a, b) => b.count - a.count).slice(0, 10),
    combatStats: {
      totalDamageDealt: combatCounters.totalDamageDealt,
      totalDamageTaken: combatCounters.totalDamageTaken,
      totalHealingDone: combatCounters.totalHealingDone,
      totalActions: combatCounters.totalActions,
      criticalHits: combatCounters.criticalHits,
      dodges: combatCounters.dodges,
      blocks: combatCounters.blocks,
      avgDamagePerAction: combatCounters.totalActions > 0 ? Math.round(combatCounters.totalDamageDealt / combatCounters.totalActions) : 0,
    },
  })
}

function computeCombatCounters(runs: any[], heroId: string): CombatCounters {
  const killByEnemy: Record<string, { name: string; icon: string; count: number }> = {}
  const counters = { totalDamageDealt: 0, totalDamageTaken: 0, totalHealingDone: 0, totalActions: 0, criticalHits: 0, dodges: 0, blocks: 0 }

  for (const run of runs) {
    const reports = (run.levelReports ?? []) as any[]
    const participantIds = new Set<string>([
      ...(run.heroId ? [run.heroId] : []),
      ...(run.participants ?? []).map((participant: { heroId: string }) => participant.heroId),
    ])
    for (const level of reports) {
      for (const round of (level.rounds ?? [])) {
        for (const participant of round.stateBefore?.heroes ?? []) {
          if (typeof participant.id === "string") participantIds.add(participant.id)
        }
        for (const action of (round.actions ?? [])) {
          processCombatAction(action, heroId, participantIds, killByEnemy, counters)
        }
      }
    }
  }

  const { totalDamageDealt, totalDamageTaken, totalHealingDone, totalActions, criticalHits, dodges, blocks } = counters
  return { killByEnemy, damageByType: {}, totalDamageDealt, totalDamageTaken, totalHealingDone, totalActions, criticalHits, dodges, blocks }
}

function processCombatAction(
  action: any,
  heroId: string,
  participantIds: Set<string>,
  killByEnemy: Record<string, any>,
  counters: Record<string, number>,
) {
  const isHeroAction = action.actorId === heroId
  if (isHeroAction) {
    counters.totalActions++
    counters.criticalHits += action.criticalHits ?? 0
    if (action.healAmount && action.healAmount > 0 && action.healType !== "mp") {
      counters.totalHealingDone += action.healAmount
    }
  }

  const hasTargetResults = Array.isArray(action.targetResults) && action.targetResults.length > 0
  const targets = hasTargetResults
    ? action.targetResults
    : action.targetId
      ? [{
          targetId: action.targetId,
          targetName: action.targetName,
          targetIcon: action.targetIcon,
          hpAfter: action.hpAfter,
          damageBreakdown: action.damageBreakdown,
          resultType: action.resultType,
          defenseEffect: action.defenseEffect,
        }]
      : []

  for (const target of targets) {
    const targetId = target.targetId
    if (typeof targetId !== "string") continue
    const breakdown = target.damageBreakdown
      ?? (!hasTargetResults || targets.length === 1 ? action.damageBreakdown : [])
    const damage = Array.isArray(breakdown)
      ? breakdown.reduce((sum: number, entry: any) => sum + (typeof entry.value === "number" ? entry.value : 0), 0)
      : 0

    if (isHeroAction && !participantIds.has(targetId)) {
      counters.totalDamageDealt += damage
      if (damage > 0 && target.hpAfter !== undefined && target.hpAfter <= 0) {
        if (!killByEnemy[targetId]) {
          killByEnemy[targetId] = {
            name: target.targetName ?? targetId,
            icon: target.targetIcon ?? "❓",
            count: 0,
          }
        }
        killByEnemy[targetId].count++
      }
    }

    if (targetId === heroId) {
      counters.totalDamageTaken += damage
      if (target.resultType === "failed") {
        if (target.defenseEffect === "dodge") counters.dodges++
        else if (target.defenseEffect === "block") counters.blocks++
      }
    }
  }
}
