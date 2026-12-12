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
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 })
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Solicitud inválida" }, { status: 400 })
  }
  const targetId = "heroId" in body && typeof body.heroId === "string" ? body.heroId.trim() : ""
  if (!targetId) return NextResponse.json({ error: "heroId requerido" }, { status: 400 })
  if (targetId === hero.id) return NextResponse.json({ error: "No podés expulsarte a vos mismo" }, { status: 400 })

  const result = await db.$transaction(async tx => {
    // Keep the same group-then-hero lock order as invitation acceptance.
    const lockedGroups = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM clan_groups WHERE id = ${id} FOR UPDATE`
    if (lockedGroups.length === 0) return { error: "Grupo independiente no encontrado", status: 404 }

    await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${targetId} FOR UPDATE`

    const group = await tx.clanGroup.findUnique({ where: { id } })
    if (!group || group.clanId !== null) return { error: "Grupo independiente no encontrado", status: 404 }
    if (group.leaderId !== hero.id) return { error: "Solo el líder puede expulsar", status: 403 }

    const member = await tx.groupMember.findUnique({
      where: { groupId_heroId: { groupId: id, heroId: targetId } },
    })
    if (!member) return { error: "Ese héroe no está en el grupo", status: 400 }

    await tx.groupMember.delete({ where: { id: member.id } })
    return { success: true as const }
  })

  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json(result)
}
