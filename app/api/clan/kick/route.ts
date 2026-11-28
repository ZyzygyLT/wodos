import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { include: { clanMember: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (!hero.clanMember) return NextResponse.json({ error: "No pertenecés a un clan" }, { status: 400 })
  const expectedClanId = hero.clanMember.clanId

  let payload: unknown
  try {
    payload = await req.json()
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 })
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ error: "Solicitud inválida" }, { status: 400 })
  }

  const heroId = "heroId" in payload && typeof payload.heroId === "string" ? payload.heroId.trim() : ""
  if (!heroId) return NextResponse.json({ error: "Falta heroId" }, { status: 400 })
  if (heroId === hero.id) return NextResponse.json({ error: "No podés expulsarte a vos mismo" }, { status: 400 })

  const initialTarget = await db.clanMember.findUnique({
    where: { heroId },
    include: { hero: true },
  })
  if (initialTarget?.clanId !== expectedClanId) {
    return NextResponse.json({ error: "No está en tu clan" }, { status: 404 })
  }
  if (initialTarget.role === "leader") {
    return NextResponse.json({ error: "No podés expulsar al líder" }, { status: 403 })
  }

  try {
    const outcome = await db.$transaction(async tx => {
      // Match the group -> membership lock order used by group membership and deletion operations.
      if (initialTarget.groupId) {
        await tx.$queryRaw`SELECT "id" FROM "clan_groups" WHERE "id" = ${initialTarget.groupId} FOR UPDATE`
      }
      await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${hero.id} FOR UPDATE`
      await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${heroId} FOR UPDATE`

      const actorMember = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
      if (actorMember?.clanId !== expectedClanId || !["leader", "officer"].includes(actorMember.role)) {
        return { status: 403, error: "Ya no tenés permisos para expulsar miembros" }
      }

      const target = await tx.clanMember.findUnique({
        where: { heroId },
        include: { hero: true },
      })
      if (!target || target.clanId !== expectedClanId) {
        return { status: 404, error: "No está en tu clan" }
      }
      if (target.groupId !== initialTarget.groupId) {
        return { status: 409, error: "La pertenencia al grupo cambió. Actualizá e intentá de nuevo." }
      }
      if (target.role === "leader") {
        return { status: 403, error: "No podés expulsar al líder" }
      }

      let groupToDelete: { id: string; clanId: string | null; leaderId: string } | null = null
      if (target.groupId) {
        const group = await tx.clanGroup.findUnique({ where: { id: target.groupId } })
        if (!group || group.clanId !== expectedClanId) {
          return { status: 409, error: "El grupo asociado ya no es válido. Actualizá e intentá de nuevo." }
        }
        if (group.leaderId === heroId) {
          if (target.groupRole !== "leader") {
            return { status: 409, error: "El liderazgo del grupo no coincide con su membresía." }
          }
          groupToDelete = group
        } else if (target.groupRole === "leader") {
          return { status: 409, error: "El liderazgo del grupo no coincide con su registro." }
        }
      }

      const removed = await tx.clanMember.deleteMany({
        where: { heroId, clanId: expectedClanId, groupId: target.groupId },
      })
      if (removed.count !== 1) {
        return { status: 409, error: "La pertenencia al clan cambió. Actualizá e intentá de nuevo." }
      }

      if (groupToDelete) {
        await tx.groupInvite.deleteMany({ where: { groupId: groupToDelete.id } })
        await tx.groupMember.deleteMany({ where: { groupId: groupToDelete.id } })
        await tx.clanMember.updateMany({
          where: { clanId: expectedClanId, groupId: groupToDelete.id },
          data: { groupId: null, groupRole: null },
        })
        await tx.dungeonRun.updateMany({
          where: { groupId: groupToDelete.id },
          data: { groupId: null },
        })
        const deletedGroup = await tx.clanGroup.deleteMany({
          where: { id: groupToDelete.id, clanId: expectedClanId, leaderId: heroId },
        })
        if (deletedGroup.count !== 1) throw new Error("CLAN_GROUP_KICK_CONFLICT")
      } else if (target.groupId) {
        await tx.groupMember.deleteMany({ where: { groupId: target.groupId, heroId } })
      }

      await tx.groupInvite.deleteMany({
        where: { heroId, group: { clanId: expectedClanId } },
      })

      return { status: 200, kicked: target.hero.name }
    })

    if (outcome.status !== 200) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status })
    }
    return NextResponse.json({ success: true, kicked: outcome.kicked })
  } catch {
    return NextResponse.json({ error: "La pertenencia al clan cambió durante la operación. Actualizá e intentá de nuevo." }, { status: 409 })
  }
}
