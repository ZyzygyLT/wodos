import { NextRequest, NextResponse } from "next/server"
import logger from "@/lib/logger"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { notify } from "@/lib/notifications/emitter"
import { getMaxMembers } from "@/lib/clan/leveling"

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const hero = await getActiveHeroByUserId(session.user.id)
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const { clanId } = await req.json()
  if (!clanId) return NextResponse.json({ error: "Falta clanId" }, { status: 400 })

  const outcome = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "clans" WHERE "id" = ${clanId} FOR UPDATE`

    const clan = await tx.clan.findUnique({
      where: { id: clanId },
      select: { id: true, level: true },
    })
    if (!clan) return { status: 404 as const, error: "Clan no encontrado" }

    const existingMembership = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
    if (existingMembership) return { status: 400 as const, error: "Ya pertenecés a un clan" }

    const maxMembers = getMaxMembers(clan.level)
    const memberCount = await tx.clanMember.count({ where: { clanId } })
    if (memberCount >= maxMembers) {
      return { status: 400 as const, error: `El clan está lleno (max ${maxMembers})` }
    }

    const member = await tx.clanMember.create({
      data: { heroId: hero.id, clanId, role: "member" },
    })

    return { status: 201 as const, member }
  })

  if (outcome.status !== 201) {
    return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  }

  const clanMembers = await db.clanMember.findMany({
    where: { clanId, role: { in: ["leader", "officer"] } },
    select: { heroId: true },
  })
  for (const cm of clanMembers) {
    notify({
      heroId: cm.heroId,
      type: "clan_join",
      title: "👋 Nuevo miembro",
      body: `${hero.name} se unió al clan. Asignale un grupo desde la pestaña Grupos.`,
    }).catch(e => logger.error("api", "Background operation failed", e))
  }

  return NextResponse.json(outcome.member, { status: 201 })
}
