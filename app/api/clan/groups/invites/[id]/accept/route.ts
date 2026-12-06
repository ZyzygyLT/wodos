import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id)
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const initialInvite = await db.groupInvite.findUnique({ where: { id } })
  if (!initialInvite) return NextResponse.json({ error: "Invitación no encontrada" }, { status: 404 })
  if (initialInvite.heroId !== hero.id) return NextResponse.json({ error: "No es tu invitación" }, { status: 403 })

  const outcome = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "clan_groups" WHERE "id" = ${initialInvite.groupId} FOR UPDATE`
    await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${hero.id} FOR UPDATE`

    const [member, invite] = await Promise.all([
      tx.clanMember.findUnique({ where: { heroId: hero.id } }),
      tx.groupInvite.findUnique({ where: { id }, include: { group: true } }),
    ])
    if (!member) return { status: 400, error: "No pertenecés a un clan" }
    if (member.groupId) return { status: 409, error: "Ya estás en otro grupo. Salí primero." }
    if (!invite) return { status: 404, error: "Invitación no encontrada" }
    if (invite.heroId !== hero.id) return { status: 403, error: "No es tu invitación" }
    if (invite.status !== "pending") return { status: 409, error: "La invitación ya fue procesada" }
    if (invite.group.clanId !== member.clanId) return { status: 403, error: "La invitación no pertenece a tu clan" }

    const memberCount = await tx.clanMember.count({ where: { groupId: invite.groupId } })
    if (memberCount >= 10) return { status: 400, error: "El grupo está lleno (máx 10)" }

    const claimedInvite = await tx.groupInvite.updateMany({
      where: { id, heroId: hero.id, status: "pending" },
      data: { status: "accepted" },
    })
    if (claimedInvite.count !== 1) return { status: 409, error: "La invitación ya fue procesada" }

    const joined = await tx.clanMember.updateMany({
      where: { heroId: hero.id, clanId: member.clanId, groupId: null },
      data: { groupId: invite.groupId, groupRole: "member" },
    })
    if (joined.count !== 1) throw new Error("Clan group membership changed during invitation acceptance")
    return { status: 200 }
  })

  if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json({ ok: true })
}
