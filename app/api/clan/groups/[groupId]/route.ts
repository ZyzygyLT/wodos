import { NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function GET(_req: Request, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { include: { clanMember: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (!hero.clanMember) return NextResponse.json({ error: "No pertenecés a este clan" }, { status: 403 })

  const group = await db.clanGroup.findUnique({
    where: { id: groupId },
    include: { members: { include: { hero: { include: { class: true } } } } },
  })
  if (!group) return NextResponse.json({ error: "Grupo no encontrado" }, { status: 404 })
  if (group.clanId !== hero.clanMember.clanId) {
    return NextResponse.json({ error: "No pertenecés a este clan" }, { status: 403 })
  }

  return NextResponse.json(group)
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { include: { clanMember: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (!hero.clanMember) return NextResponse.json({ error: "Sin clan" }, { status: 400 })
  const heroClanId = hero.clanMember.clanId

  let outcome: { status: number; error?: string }
  try {
    outcome = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "clan_groups" WHERE "id" = ${groupId} FOR UPDATE`

      const group = await tx.clanGroup.findUnique({ where: { id: groupId } })
      if (!group) return { status: 404, error: "Grupo no encontrado" }
      if (group.clanId !== heroClanId) return { status: 403, error: "No es tu clan" }
      if (group.leaderId !== hero.id) {
        return { status: 403, error: "Solo el líder del grupo puede eliminarlo" }
      }

      await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${hero.id} FOR UPDATE`
      const leaderMember = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
      if (
        leaderMember?.clanId !== group.clanId ||
        leaderMember.groupId !== group.id ||
        leaderMember.groupRole !== "leader"
      ) {
        return { status: 403, error: "Ya no sos el líder de este grupo" }
      }

      await tx.groupInvite.deleteMany({ where: { groupId: group.id } })
      await tx.groupMember.deleteMany({ where: { groupId: group.id } })
      await tx.clanMember.updateMany({
        where: { clanId: group.clanId, groupId: group.id },
        data: { groupId: null, groupRole: null },
      })
      await tx.dungeonRun.updateMany({
        where: { groupId: group.id },
        data: { groupId: null },
      })

      const deleted = await tx.clanGroup.deleteMany({
        where: { id: group.id, clanId: group.clanId, leaderId: hero.id },
      })
      if (deleted.count !== 1) throw new Error("GROUP_DELETE_CONFLICT")

      return { status: 200 }
    })
  } catch {
    return NextResponse.json(
      { error: "El grupo cambió durante la operación. Actualizá e intentá de nuevo." },
      { status: 409 },
    )
  }

  if (outcome.status !== 200) {
    return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  }
  return NextResponse.json({ success: true })
}
