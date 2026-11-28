import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST(req: NextRequest, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { include: { clanMember: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (!hero.clanMember) return NextResponse.json({ error: "No pertenecés a un clan" }, { status: 400 })

  const group = await db.clanGroup.findUnique({ where: { id: groupId } })
  if (!group) return NextResponse.json({ error: "Grupo no encontrado" }, { status: 404 })
  if (group.clanId !== hero.clanMember.clanId) return NextResponse.json({ error: "No es tu clan" }, { status: 403 })
  if (group.leaderId !== hero.id) return NextResponse.json({ error: "Solo el líder del grupo puede transferir" }, { status: 403 })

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
  if (heroId === hero.id) return NextResponse.json({ error: "Ya sos el líder" }, { status: 400 })

  const member = await db.clanMember.findUnique({ where: { heroId } })
  if (member?.groupId !== group.id) return NextResponse.json({ error: "No está en este grupo" }, { status: 404 })

  await db.$transaction([
    db.clanMember.update({ where: { heroId }, data: { groupRole: "leader" } }),
    db.clanMember.update({ where: { heroId: hero.id }, data: { groupRole: "member" } }),
    db.clanGroup.update({ where: { id: groupId }, data: { leaderId: heroId } }),
  ])

  return NextResponse.json({ success: true, newLeader: heroId })
}
