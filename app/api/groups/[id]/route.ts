import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { select: { id: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const group = await db.clanGroup.findUnique({
    where: { id },
    include: {
      groupMembers: {
        include: {
          hero: {
            include: {
              class: true,
              combatProfiles: {
                select: { dungeonLevel: true, position: true },
                orderBy: { createdAt: "asc" },
              },
            },
          },
        },
      },
    },
  })
  if (!group || group.clanId !== null) return NextResponse.json({ error: "Grupo independiente no encontrado" }, { status: 404 })

  const isMember = group.groupMembers.some(member => member.heroId === hero.id)
  if (!isMember) return NextResponse.json({ error: "No pertenecés a este grupo" }, { status: 403 })

  return NextResponse.json(group)
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { select: { id: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  let outcome: { status: number; error?: string }
  try {
    outcome = await db.$transaction(async tx => {
      // Serialize deletion with leadership transfers and all group membership mutations.
      const lockedGroups = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM clan_groups WHERE id = ${id} FOR UPDATE`
      if (lockedGroups.length === 0) return { status: 404, error: "Grupo independiente no encontrado" }

      // Match the group-then-hero lock order used by leadership transfers.
      await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${hero.id} FOR UPDATE`

      const group = await tx.clanGroup.findUnique({ where: { id } })
      if (!group || group.clanId !== null) return { status: 404, error: "Grupo independiente no encontrado" }
      if (group.leaderId !== hero.id) return { status: 403, error: "Solo el líder puede eliminar el grupo" }

      const membership = await tx.groupMember.findUnique({
        where: { groupId_heroId: { groupId: id, heroId: hero.id } },
      })
      if (membership?.role !== "leader") {
        return { status: 403, error: "Ya no sos el líder de este grupo" }
      }

      const deleted = await tx.clanGroup.deleteMany({
        where: { id, clanId: null, leaderId: hero.id },
      })
      if (deleted.count !== 1) throw new Error("GROUP_DELETE_CONFLICT")

      return { status: 200 }
    })
  } catch {
    return NextResponse.json({ error: "El grupo cambió durante la operación. Actualizá e intentá de nuevo." }, { status: 409 })
  }

  if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json({ success: true })
}
