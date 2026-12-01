import type { Prisma } from "@prisma/client"
import db from "@/lib/db"
import { updateQuestProgress } from "@/lib/quests/progress"
import { checkAchievements } from "@/lib/achievements/checker"
import { calcHpMax, calcMpMax, type HeroAttrs } from "@/lib/combat-engine/formulas"
import { calculateEffectiveResourceMaxima } from "@/engine/core/stats/derived-stats"
import { notify } from "@/lib/notifications/emitter"
import logger from "@/lib/logger"

const POINTS_PER_LEVEL = 5

export function epForLevel(level: number): number {
  return Math.round(200 * Math.pow(1.6, level - 1))
}

export function totalEpForLevel(level: number): number {
  let total = 0
  for (let i = 1; i < level; i++) {
    total += epForLevel(i)
  }
  return total
}

export function levelFromEp(epTotal: number): number {
  let level = 1
  while (totalEpForLevel(level + 1) <= epTotal) level++
  return level
}

export interface LevelUpResult {
  leveledUp: boolean
  levelsGained: number
  newLevel: number
  newHpMax: number
  newMpMax: number
  effectiveHpMax: number
  effectiveMpMax: number
  pointsAwarded: number
}

export interface LevelUpResourceContext {
  equipmentStats?: Readonly<Record<string, number>>
  skillEffects?: readonly string[]
}

/**
 * Applies level progression using the caller's transaction. Keeping this in the
 * reward transaction prevents a claimed reward from losing its level-up.
 */
export async function applyLevelUpInTransaction(
  tx: Prisma.TransactionClient,
  heroId: string,
  resourceContext: LevelUpResourceContext = {},
): Promise<LevelUpResult> {
  const hero = await tx.hero.findFirst({ where: { id: heroId } })
  if (!hero) throw new Error("Hero not found")

  let levelsGained = 0
  let newLevel = hero.level
  let newHpMax = hero.hpMax
  let newMpMax = hero.mpMax
  const attrs = hero.attrs as unknown as HeroAttrs

  while (hero.epTotal >= totalEpForLevel(newLevel + 1)) {
    newLevel++
    levelsGained++
    newHpMax = calcHpMax(attrs, newLevel)
    newMpMax = calcMpMax(attrs)
  }

  const equipmentStats = resourceContext.equipmentStats ?? {}
  const effectiveAttributes = Object.fromEntries(
    Object.entries(attrs).map(([key, value]) => [key, value + (equipmentStats[key] ?? 0)])
  )
  const effectiveResources = calculateEffectiveResourceMaxima({
    baseHpMax: newHpMax,
    baseMpMax: newMpMax,
    level: newLevel,
    baseAttributes: attrs,
    effectiveAttributes,
    equipmentHp: equipmentStats.hp,
    equipmentMp: equipmentStats.mp,
    skillEffects: resourceContext.skillEffects,
  })

  if (levelsGained === 0) {
    return {
      leveledUp: false, levelsGained: 0, newLevel, newHpMax, newMpMax,
      effectiveHpMax: effectiveResources.hpMax, effectiveMpMax: effectiveResources.mpMax,
      pointsAwarded: 0,
    }
  }

  const pointsAwarded = levelsGained * POINTS_PER_LEVEL
  await tx.hero.update({
    where: { id: heroId },
    data: {
      level: newLevel,
      hpMax: newHpMax,
      mpMax: newMpMax,
      hpCurrent: effectiveResources.hpMax,
      mpCurrent: effectiveResources.mpMax,
      freeAttrPoints: { increment: pointsAwarded },
    },
  })

  return {
    leveledUp: true, levelsGained, newLevel, newHpMax, newMpMax,
    effectiveHpMax: effectiveResources.hpMax, effectiveMpMax: effectiveResources.mpMax,
    pointsAwarded,
  }
}

/** Publishes non-critical effects only after the level-up transaction commits. */
export function publishLevelUpEffects(heroId: string, result: LevelUpResult, sourceRunId?: string): void {
  if (!result.leveledUp) return

  updateQuestProgress(heroId, { type: "level", ...(sourceRunId ? { sourceRunId } : {}) }).catch(e => logger.error("level-up", "Background operation failed", e))
  checkAchievements(heroId, { type: "level" }).catch(e => logger.error("level-up", "Background operation failed", e))
  notify({
    heroId,
    type: "level_up",
    title: `¡Subiste a nivel ${result.newLevel}!`,
    body: `Ganaste ${result.pointsAwarded} puntos de atributo. HP: ${result.effectiveHpMax}, MP: ${result.effectiveMpMax}`,
    ...(sourceRunId ? { dedupeKey: `level_up:${sourceRunId}:${heroId}` } : {}),
    data: {
      newLevel: result.newLevel,
      levelsGained: result.levelsGained,
      pointsAwarded: result.pointsAwarded,
    },
  }).catch(e => logger.error("level-up", "Background operation failed", e))
}

export async function checkLevelUp(heroId: string): Promise<LevelUpResult> {
  const result = await db.$transaction(tx => applyLevelUpInTransaction(tx, heroId))
  publishLevelUpEffects(heroId, result)
  return result
}
