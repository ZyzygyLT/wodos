import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { select: { id: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const result = await db.$transaction(async tx => {
    // Match the group-then-hero lock order used by invitation acceptance.
    const lockedGroups = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM clan_groups WHERE id = ${id} FOR UPDATE`
    if (lockedGroups.length === 0) return { error: "Grupo independiente no encontrado", status: 404 }

    await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${hero.id} FOR UPDATE`

    const group = await tx.clanGroup.findUnique({ where: { id }, select: { id: true, clanId: true } })
    if (!group || group.clanId !== null) return { error: "Grupo independiente no encontrado", status: 404 }

    const member = await tx.groupMember.findUnique({
      where: { groupId_heroId: { groupId: id, heroId: hero.id } },
    })
    if (!member) return { error: "No estás en este grupo", status: 400 }
    if (member.role === "leader") {
      return { error: "El líder no puede irse. Transferí el liderazgo primero.", status: 400 }
    }

    await tx.groupMember.delete({ where: { id: member.id } })
    return { success: true as const }
  })

  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json(result)
}
