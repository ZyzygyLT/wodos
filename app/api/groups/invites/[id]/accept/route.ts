import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

const MAX_GROUP_SIZE = 10

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { select: { id: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const result = await db.$transaction(async (tx) => {
    const initialInvite = await tx.groupInvite.findUnique({ where: { id } })
    if (!initialInvite) return { error: "Invitación no encontrada", status: 404 }
    if (initialInvite.heroId !== hero.id) return { error: "No es tu invitación", status: 403 }

    // Serialize joins for this group so concurrent acceptances cannot exceed its capacity.
    const lockedGroups = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM clan_groups WHERE id = ${initialInvite.groupId} FOR UPDATE`
    if (lockedGroups.length === 0) return { error: "Grupo no encontrado", status: 404 }

    // A hero can only belong to one independent group. Lock the hero row as well,
    // because different invitations may target different groups concurrently.
    await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${hero.id} FOR UPDATE`

    // Re-read after acquiring locks; another request may have processed this invite.
    const invite = await tx.groupInvite.findUnique({ where: { id } })
    if (!invite) return { error: "Invitación no encontrada", status: 404 }
    if (invite.heroId !== hero.id) return { error: "No es tu invitación", status: 403 }
    if (invite.status !== "pending") return { error: "Invitación ya procesada", status: 400 }

    const group = await tx.clanGroup.findUnique({
      where: { id: invite.groupId },
      include: { _count: { select: { groupMembers: true } } },
    })
    if (!group || group.clanId !== null) return { error: "Grupo independiente no encontrado", status: 404 }
    if (group._count.groupMembers >= MAX_GROUP_SIZE) {
      return { error: "Grupo completo (máx 10)", status: 400 }
    }

    const existingMembership = await tx.groupMember.findFirst({ where: { heroId: hero.id }, select: { id: true } })
    if (existingMembership) return { error: "Ya pertenecés a un grupo. Salí primero para aceptar otra invitación.", status: 400 }

    const claimedInvite = await tx.groupInvite.updateMany({
      where: { id, heroId: hero.id, status: "pending" },
      data: { status: "accepted" },
    })
    if (claimedInvite.count !== 1) {
      return { error: "La invitación ya fue procesada", status: 409 }
    }

    await tx.groupMember.create({
      data: { groupId: invite.groupId, heroId: hero.id, role: "member" },
    })

    return { success: true, groupName: group.name }
  })

  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json(result)
}
