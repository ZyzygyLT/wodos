import { NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { include: { clanMember: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (!hero.clanMember) return NextResponse.json({ error: "No pertenecés a un clan" }, { status: 400 })

  const expectedClanId = hero.clanMember.clanId
  const expectedGroupId = hero.clanMember.groupId

  try {
    const outcome = await db.$transaction(async tx => {
      // Keep the same group -> membership lock order as group deletion and leadership operations.
      if (expectedGroupId) {
        await tx.$queryRaw`SELECT "id" FROM "clan_groups" WHERE "id" = ${expectedGroupId} FOR UPDATE`
      }
      await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${hero.id} FOR UPDATE`

      const member = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
      if (!member) return { status: 400, error: "No pertenecés a un clan" }
      if (member.clanId !== expectedClanId || member.groupId !== expectedGroupId) {
        return { status: 409, error: "Tu pertenencia al clan o grupo cambió. Actualizá e intentá de nuevo." }
      }
      if (member.role === "leader") {
        return { status: 400, error: "El líder no puede irse. Transferí el liderazgo primero" }
      }

      let groupToDelete: { id: string; clanId: string | null; leaderId: string } | null = null
      if (member.groupId) {
        const group = await tx.clanGroup.findUnique({ where: { id: member.groupId } })
        if (!group || group.clanId !== member.clanId) {
          return { status: 409, error: "El grupo asociado ya no es válido. Actualizá e intentá de nuevo." }
        }
        if (group.leaderId === hero.id) groupToDelete = group
      }

      if (groupToDelete) {
        await tx.groupInvite.deleteMany({ where: { groupId: groupToDelete.id } })
        await tx.groupMember.deleteMany({ where: { groupId: groupToDelete.id } })
      } else if (member.groupId) {
        await tx.groupMember.deleteMany({ where: { groupId: member.groupId, heroId: hero.id } })
      }

      const deleted = await tx.clanMember.deleteMany({
        where: { heroId: hero.id, clanId: member.clanId, groupId: member.groupId },
      })
      if (deleted.count !== 1) throw new Error("CLAN_LEAVE_CONFLICT")

      if (groupToDelete) {
        await tx.clanMember.updateMany({
          where: { clanId: member.clanId, groupId: groupToDelete.id },
          data: { groupId: null, groupRole: null },
        })
        await tx.dungeonRun.updateMany({
          where: { groupId: groupToDelete.id },
          data: { groupId: null },
        })
        const removed = await tx.clanGroup.deleteMany({
          where: { id: groupToDelete.id, clanId: member.clanId, leaderId: hero.id },
        })
        if (removed.count !== 1) throw new Error("CLAN_GROUP_LEAVE_CONFLICT")
      }

      await tx.groupInvite.deleteMany({
        where: { heroId: hero.id, group: { clanId: member.clanId } },
      })

      return { status: 200 }
    })

    if (outcome.status !== 200) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status })
    }
    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: "La pertenencia al clan cambió durante la operación. Actualizá e intentá de nuevo." }, { status: 409 })
  }
}
