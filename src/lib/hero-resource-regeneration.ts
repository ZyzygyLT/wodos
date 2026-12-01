import db from "@/lib/db"
import { buildHeroData } from "@/lib/dungeon-helpers"
import { calculateEffectiveResourceMaxima } from "@/engine/core/stats/derived-stats"

export const HERO_RESOURCE_REGENERATION_PER_MINUTE = 1

export interface ResourceRegenerationInput {
  hpCurrent: number
  mpCurrent: number
  hpMax: number
  mpMax: number
  lastRegenerationAt: Date
  now: Date
}

export interface ResourceRegenerationResult {
  hpCurrent: number
  mpCurrent: number
  lastRegenerationAt: Date
}

/** Regenerates one HP and one MP per full idle minute, retaining partial minutes. */
export function calculateResourceRegeneration(input: ResourceRegenerationInput): ResourceRegenerationResult {
  const elapsedMinutes = Math.max(0, Math.floor(
    (input.now.getTime() - input.lastRegenerationAt.getTime()) / 60_000
  ))
  const hpMax = Math.max(0, input.hpMax)
  const mpMax = Math.max(0, input.mpMax)
  const hpCurrent = Math.min(hpMax, Math.max(0, input.hpCurrent) + elapsedMinutes * HERO_RESOURCE_REGENERATION_PER_MINUTE)
  const mpCurrent = Math.min(mpMax, Math.max(0, input.mpCurrent) + elapsedMinutes * HERO_RESOURCE_REGENERATION_PER_MINUTE)
  const bothFull = hpCurrent >= hpMax && mpCurrent >= mpMax
  // Never move the persisted clock backwards, even if the system clock does.
  const lastRegenerationAt = bothFull
    ? new Date(Math.max(input.now.getTime(), input.lastRegenerationAt.getTime()))
    : new Date(input.lastRegenerationAt.getTime() + elapsedMinutes * 60_000)

  return { hpCurrent, mpCurrent, lastRegenerationAt }
}

/**
 * Applies lazy resource regeneration under a hero row lock. Active dungeon runs
 * and adventures freeze regeneration; their settlement restarts the idle clock.
 */
export async function regenerateHeroResources(heroId: string, now = new Date()): Promise<{
  hpCurrent: number
  mpCurrent: number
} | null> {
  return db.$transaction(async tx => {
    await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "heroes" WHERE "id" = ${heroId} FOR UPDATE`

    const hero = await tx.hero.findUnique({
      where: { id: heroId },
      include: {
        combatProfiles: { orderBy: { createdAt: "asc" } },
        skills: { include: { skill: true } },
        items: { include: { item: true } },
      },
    })
    if (!hero) return null

    const activeRun = await tx.dungeonRun.findFirst({
      where: {
        OR: [
          { heroId },
          { participants: { some: { heroId } } },
        ],
        status: { in: ["registered", "running"] },
      },
      select: { id: true },
    })
    const activeAdventure = await tx.heroAdventure.findFirst({
      where: { heroId, status: "active" },
      select: { id: true },
    })
    if (hero.dungeonRegisteredId || activeRun || activeAdventure) {
      return { hpCurrent: hero.hpCurrent, mpCurrent: hero.mpCurrent }
    }

    const combatProfiles = hero.combatProfiles ?? []
    const profile = combatProfiles.find(candidate => candidate.dungeonLevel === null)
      ?? combatProfiles[0]
      ?? null
    const combatHero = await buildHeroData(hero, profile)
    const equipStats = combatHero.equipStats ?? {}
    const baseAttributes = hero.attrs as Record<string, number>
    const effectiveResources = calculateEffectiveResourceMaxima({
      baseHpMax: hero.hpMax,
      baseMpMax: hero.mpMax,
      level: hero.level,
      baseAttributes,
      effectiveAttributes: Object.fromEntries(
        Object.entries(baseAttributes).map(([key, value]) => [key, value + (equipStats[key] ?? 0)])
      ),
      equipmentHp: equipStats.hp,
      equipmentMp: equipStats.mp,
      skillEffects: combatHero.skills.map(skill => skill.effect),
    })
    const regenerated = calculateResourceRegeneration({
      hpCurrent: hero.hpCurrent,
      mpCurrent: hero.mpCurrent,
      hpMax: effectiveResources.hpMax,
      mpMax: effectiveResources.mpMax,
      lastRegenerationAt: hero.lastResourceRegenerationAt,
      now,
    })

    if (
      regenerated.hpCurrent !== hero.hpCurrent ||
      regenerated.mpCurrent !== hero.mpCurrent ||
      regenerated.lastRegenerationAt.getTime() !== hero.lastResourceRegenerationAt.getTime()
    ) {
      await tx.hero.update({
        where: { id: heroId },
        data: {
          hpCurrent: regenerated.hpCurrent,
          mpCurrent: regenerated.mpCurrent,
          lastResourceRegenerationAt: regenerated.lastRegenerationAt,
        },
      })
    }

    return { hpCurrent: regenerated.hpCurrent, mpCurrent: regenerated.mpCurrent }
  })
}
