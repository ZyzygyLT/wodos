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

  const group = await db.clanGroup.findUnique({ where: { id } })
  if (!group || group.clanId !== null) return NextResponse.json({ error: "Grupo independiente no encontrado" }, { status: 404 })
  if (group.leaderId !== hero.id) return NextResponse.json({ error: "Solo el líder puede transferir" }, { status: 403 })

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
  if (targetId === hero.id) return NextResponse.json({ error: "Ya sos el líder" }, { status: 400 })

  const targetMember = await db.groupMember.findUnique({
    where: { groupId_heroId: { groupId: id, heroId: targetId } },
  })
  if (!targetMember) return NextResponse.json({ error: "Ese héroe no está en el grupo" }, { status: 400 })

  await db.$transaction([
    db.groupMember.update({
      where: { groupId_heroId: { groupId: id, heroId: targetId } },
      data: { role: "leader" },
    }),
    db.groupMember.update({
      where: { groupId_heroId: { groupId: id, heroId: hero.id } },
      data: { role: "member" },
    }),
    db.clanGroup.update({
      where: { id },
      data: { leaderId: targetId },
    }),
  ])

  return NextResponse.json({ success: true })
}
