import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

const MAX_GROUP_SIZE = 10

export async function POST(_: NextRequest, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id)
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const outcome = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "clan_groups" WHERE "id" = ${groupId} FOR UPDATE`
    await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${hero.id} FOR UPDATE`

    const [member, group, invite] = await Promise.all([
      tx.clanMember.findUnique({ where: { heroId: hero.id } }),
      tx.clanGroup.findUnique({ where: { id: groupId } }),
      tx.groupInvite.findUnique({ where: { groupId_heroId: { groupId, heroId: hero.id } } }),
    ])
    if (!member) return { status: 400, error: "No pertenecés a un clan" }
    if (!group) return { status: 404, error: "Grupo no encontrado" }
    if (group.clanId !== member.clanId) return { status: 403, error: "No es tu clan" }
    if (member.groupId === group.id) return { status: 400, error: "Ya estás en este grupo" }
    if (member.groupId) return { status: 409, error: "Ya estás en otro grupo. Salí primero." }
    if (invite?.status !== "pending") return { status: 403, error: "No tenés una invitación pendiente para este grupo" }

    const memberCount = await tx.clanMember.count({ where: { groupId } })
    if (memberCount >= MAX_GROUP_SIZE) return { status: 400, error: `Máximo ${MAX_GROUP_SIZE} miembros por grupo` }

    const claimedInvite = await tx.groupInvite.updateMany({
      where: { id: invite.id, heroId: hero.id, status: "pending" },
      data: { status: "accepted" },
    })
    if (claimedInvite.count !== 1) return { status: 409, error: "La invitación ya fue procesada" }

    const joined = await tx.clanMember.updateMany({
      where: { heroId: hero.id, clanId: member.clanId, groupId: null },
      data: { groupId: group.id, groupRole: "member" },
    })
    if (joined.count !== 1) throw new Error("Clan group membership changed during group join")
    return { status: 200, groupName: group.name }
  })

  if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json({ success: true, groupName: outcome.groupName })
}
