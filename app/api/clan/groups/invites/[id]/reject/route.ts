import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const hero = await getActiveHeroByUserId(session.user.id, { include: { clanMember: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (!hero.clanMember) return NextResponse.json({ error: "No pertenecés a un clan" }, { status: 400 })

  const invite = await db.groupInvite.findUnique({
    where: { id },
    include: { group: { select: { clanId: true } } },
  })
  if (!invite) return NextResponse.json({ error: "Invitación no encontrada" }, { status: 404 })
  if (invite.heroId !== hero.id) return NextResponse.json({ error: "No es tu invitación" }, { status: 403 })
  if (invite.group.clanId !== hero.clanMember.clanId) {
    return NextResponse.json({ error: "La invitación no pertenece a tu clan" }, { status: 403 })
  }
  if (invite.status !== "pending") {
    return NextResponse.json({ error: "La invitación ya fue procesada" }, { status: 400 })
  }

  const rejectedInvite = await db.groupInvite.updateMany({
    where: { id, heroId: hero.id, status: "pending" },
    data: { status: "rejected" },
  })
  if (rejectedInvite.count !== 1) {
    return NextResponse.json({ error: "La invitación ya fue procesada" }, { status: 409 })
  }

  return NextResponse.json({ ok: true })
}
