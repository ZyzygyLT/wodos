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

  const group = await db.clanGroup.findUnique({ where: { id }, select: { id: true, clanId: true } })
  if (!group || group.clanId !== null) return NextResponse.json({ error: "Grupo independiente no encontrado" }, { status: 404 })

  const member = await db.groupMember.findUnique({
    where: { groupId_heroId: { groupId: id, heroId: hero.id } },
  })
  if (!member) return NextResponse.json({ error: "No estás en este grupo" }, { status: 400 })

  if (member.role === "leader") {
    return NextResponse.json({ error: "El líder no puede irse. Transferí el liderazgo primero." }, { status: 400 })
  }

  await db.groupMember.delete({ where: { id: member.id } })
  return NextResponse.json({ success: true })
}
