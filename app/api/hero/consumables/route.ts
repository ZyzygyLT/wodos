import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { assertHeroItemNotListed } from "@/services/bazar-item-guard"
import { buildHeroData, mergeHeroAttrs } from "@/lib/dungeon-helpers"
import { calculateEffectiveResourceMaxima } from "@/engine/core/stats/derived-stats"
import { regenerateHeroResources } from "@/lib/hero-resource-regeneration"

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const hero = await getActiveHeroByUserId(session.user.id, {
    include: {
      items: {
        where: { item: { category: 'consumable' } },
        include: { item: true, bazarListing: true },
      },
    },
  })
  if (!hero) {
    return NextResponse.json({ error: "No tenés un héroe" }, { status: 404 })
  }

  return NextResponse.json(hero.items
    .filter(hi => hi.bazarListing?.status !== 'active')
    .map(hi => ({
    heroItemId: hi.id,
    itemId: hi.item.id,
    name: hi.item.name,
    icon: hi.item.icon,
    description: hi.item.description,
    stats: hi.item.stats,
  })))
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const { heroItemId } = await req.json()
  if (typeof heroItemId !== "string" || !heroItemId) {
    return NextResponse.json({ error: "Falta heroItemId" }, { status: 400 })
  }

  const hero = await getActiveHeroByUserId(session.user.id, { select: { id: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  // Persist idle recovery before applying an immediate potion effect. Active
  // dungeon runs/adventures are excluded by the shared regeneration service.
  await regenerateHeroResources(hero.id)

  const result = await db.$transaction(async tx => {
    // Serialize consumable effects with combat, other consumables and resource changes.
    await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${hero.id} FOR UPDATE`

    const currentHero = await tx.hero.findUnique({
      where: { id: hero.id },
      include: {
        skills: { include: { skill: true } },
        items: { where: { equipped: true }, include: { item: true } },
      },
    })
    if (!currentHero) throw new Error("HERO_NOT_FOUND")

    // A registered/running expedition uses an immutable participant snapshot.
    // Prevent consumable changes until that snapshot is no longer active.
    const activeRun = await tx.dungeonRun.findFirst({
      where: {
        status: { in: ["registered", "running"] },
        OR: [
          { heroId: hero.id },
          { participants: { some: { heroId: hero.id } } },
        ],
      },
      select: { id: true },
    })
    if (activeRun) throw new Error("CONSUMABLE_EXPEDITION_ACTIVE")

    const hi = await tx.heroItem.findFirst({
      where: { id: heroItemId, heroId: hero.id, item: { category: "consumable" } },
      include: { item: true },
    })
    if (!hi) throw new Error("CONSUMABLE_STALE")

    await assertHeroItemNotListed(tx, hi.id, hero.id)

    const stats = hi.item.stats as Record<string, number> | null
    if (!stats) throw new Error("CONSUMABLE_NO_EFFECTS")

    // Consumables must use the same equipment/passive bonuses as combat and the
    // hero status UI, rather than capping at the persisted base maxima.
    const combatHero = await buildHeroData(currentHero, null)
    const equipStats = combatHero.equipStats ?? {}
    const effectiveResources = calculateEffectiveResourceMaxima({
      baseHpMax: currentHero.hpMax,
      baseMpMax: currentHero.mpMax,
      level: currentHero.level,
      baseAttributes: currentHero.attrs as Record<string, number>,
      effectiveAttributes: mergeHeroAttrs({
        attrs: currentHero.attrs as Record<string, number>,
        equipStats,
      }),
      equipmentHp: equipStats.hp ?? 0,
      equipmentMp: equipStats.mp ?? 0,
      skillEffects: combatHero.skills.map(skill => skill.effect),
    })
    // Keep compatibility with the canonical starter item data (heal/mana)
    // while accepting the explicit API names used by newer consumables.
    const healHp = typeof stats.healHp === "number" ? stats.healHp : stats.heal
    const healMp = typeof stats.healMp === "number" ? stats.healMp : stats.mana
    const updateData: Record<string, number> = {}
    if (typeof healHp === "number" && healHp > 0 && currentHero.hpCurrent < effectiveResources.hpMax) {
      updateData.hpCurrent = Math.min(currentHero.hpCurrent + healHp, effectiveResources.hpMax)
    }
    if (typeof healMp === "number" && healMp > 0 && currentHero.mpCurrent < effectiveResources.mpMax) {
      updateData.mpCurrent = Math.min(currentHero.mpCurrent + healMp, effectiveResources.mpMax)
    }
    if (Object.keys(updateData).length === 0) throw new Error("CONSUMABLE_NO_EFFECTS")

    await tx.hero.update({ where: { id: hero.id }, data: updateData })
    const consumed = await tx.heroItem.deleteMany({ where: { id: hi.id, heroId: hero.id } })
    if (consumed.count !== 1) throw new Error("CONSUMABLE_STALE")

    return {
      effects: {
        healHp: updateData.hpCurrent === undefined ? 0 : updateData.hpCurrent - currentHero.hpCurrent,
        healMp: updateData.mpCurrent === undefined ? 0 : updateData.mpCurrent - currentHero.mpCurrent,
      },
      hpCurrent: updateData.hpCurrent,
      mpCurrent: updateData.mpCurrent,
    }
  }).catch(error => {
    if (error instanceof Error && error.message === "ITEM_LISTED") {
      return { error: "No podés usar un consumible mientras esté publicado en el bazar.", status: 409 }
    }
    if (error instanceof Error && error.message === "CONSUMABLE_STALE") {
      return { error: "El consumible ya no está disponible.", status: 409 }
    }
    if (error instanceof Error && error.message === "HERO_NOT_FOUND") {
      return { error: "Héroe no encontrado", status: 404 }
    }
    if (error instanceof Error && error.message === "CONSUMABLE_EXPEDITION_ACTIVE") {
      return { error: "No podés usar consumibles mientras participás en una expedición activa.", status: 409 }
    }
    if (error instanceof Error && error.message === "CONSUMABLE_NO_EFFECTS") {
      return { error: "Este item no tiene efectos válidos", status: 400 }
    }
    throw error
  })

  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status })


  return NextResponse.json({ success: true, ...result })
}
