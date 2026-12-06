import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { select: { id: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Solicitud JSON inválida" }, { status: 400 })
  }

  const targetName = body && typeof body === "object" && "targetName" in body && typeof body.targetName === "string"
    ? body.targetName.trim()
    : ""
  if (!targetName) return NextResponse.json({ error: "Nombre del héroe a invitar requerido" }, { status: 400 })

  // Reject clan groups before resolving the target; the transaction below revalidates under lock.
  const candidateGroup = await db.clanGroup.findUnique({ where: { id }, select: { id: true, clanId: true } })
  if (!candidateGroup || candidateGroup.clanId !== null) {
    return NextResponse.json({ error: "Grupo independiente no encontrado" }, { status: 404 })
  }

  const target = await db.hero.findFirst({ where: { name: { equals: targetName, mode: "insensitive" } } })
  if (!target) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (target.id === hero.id) return NextResponse.json({ error: "No podés invitarte a vos mismo" }, { status: 400 })

  const result = await db.$transaction(async tx => {
    // Serialize invitations with transfers, deletion, and membership changes.
    const lockedGroups = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM clan_groups WHERE id = ${id} FOR UPDATE`
    if (lockedGroups.length === 0) return { error: "Grupo independiente no encontrado", status: 404 }

    // Keep the same group-then-leader lock order as leadership transfers.
    await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${hero.id} FOR UPDATE`

    const group = await tx.clanGroup.findUnique({
      where: { id },
      include: { groupMembers: true, _count: { select: { groupMembers: true } } },
    })
    if (!group || group.clanId !== null) return { error: "Grupo independiente no encontrado", status: 404 }
    if (group.leaderId !== hero.id) return { error: "Solo el líder puede invitar", status: 403 }

    const leaderMembership = await tx.groupMember.findUnique({
      where: { groupId_heroId: { groupId: id, heroId: hero.id } },
    })
    if (leaderMembership?.role !== "leader") {
      return { error: "Ya no sos el líder de este grupo", status: 403 }
    }
    if (group._count.groupMembers >= 10) return { error: "Grupo completo (máx 10)", status: 400 }

    const alreadyMember = group.groupMembers.some(member => member.heroId === target.id)
    if (alreadyMember) return { error: "Ya está en el grupo", status: 400 }

    const existingInvite = await tx.groupInvite.findUnique({
      where: { groupId_heroId: { groupId: id, heroId: target.id } },
    })
    if (existingInvite?.status === "pending") {
      return { error: "Ya tiene una invitación pendiente", status: 400 }
    }

    const invite = await tx.groupInvite.upsert({
      where: { groupId_heroId: { groupId: id, heroId: target.id } },
      update: { status: "pending" },
      create: { groupId: id, heroId: target.id, status: "pending" },
    })

    return { invite, groupName: group.name }
  })

  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status })

  await db.notification.create({
    data: {
      heroId: target.id,
      type: "group_invite",
      title: "Invitación a grupo",
      body: `Fuiste invitado al grupo "${result.groupName}"`,
      data: { groupId: id, inviteId: result.invite.id },
    },
  })

  return NextResponse.json(result.invite, { status: 201 })
}
