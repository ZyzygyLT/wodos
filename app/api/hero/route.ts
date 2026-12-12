import { NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { computeDefenseForHero } from "@/lib/combat-engine/hero-stats"
import { buildHeroData } from "@/lib/dungeon-helpers"
import { calculateEffectiveResourceMaxima } from "@/engine/core/stats/derived-stats"
import { regenerateHeroResources } from "@/lib/hero-resource-regeneration"

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const user = await db.user.findUnique({ where: { id: session.user.id }, select: { maxHeroes: true, _count: { select: { heroes: true } } } })
  const hero = await getActiveHeroByUserId(session.user.id, {
    include: {
      class: true,
      race: true,
      combatProfiles: { orderBy: { createdAt: 'asc' } },
      skills: { include: { skill: true } },
      items: { include: { item: true } },
    },
  })
  if (!hero) {
    return NextResponse.json({ error: "No tenés un héroe. Creá uno primero." }, { status: 404 })
  }

  const regeneratedResources = await regenerateHeroResources(hero.id)
  const currentHero = regeneratedResources ? { ...hero, ...regeneratedResources } : hero

  // Match the combat loadout pipeline: equipped item stats, overrides, runes and upgrades.
  const profile = currentHero.combatProfiles?.find((p: any) => p.dungeonLevel === null)
    ?? currentHero.combatProfiles?.[0]
    ?? null
  const combatHero = await buildHeroData(currentHero, profile)
  const equipStats = combatHero.equipStats ?? {}
  const defData = computeDefenseForHero({ ...currentHero, equipStats })
  const effectiveResources = calculateEffectiveResourceMaxima({
    baseHpMax: currentHero.hpMax,
    baseMpMax: currentHero.mpMax,
    level: currentHero.level,
    baseAttributes: currentHero.attrs as Record<string, number>,
    effectiveAttributes: Object.fromEntries(
      Object.entries(currentHero.attrs as Record<string, number>).map(([key, value]) => [key, value + (equipStats[key] ?? 0)])
    ),
    equipmentHp: equipStats.hp,
    equipmentMp: equipStats.mp,
    skillEffects: combatHero.skills.map(skill => skill.effect),
  })

  return NextResponse.json({
    ...currentHero,
    computedDefense: defData.values,
    computedHpMax: effectiveResources.hpMax,
    computedMpMax: effectiveResources.mpMax,
    defenseBreakdown: defData.breakdown,
    heroCount: user?._count?.heroes ?? 1,
    maxHeroes: user?.maxHeroes ?? 3,
  })
}
