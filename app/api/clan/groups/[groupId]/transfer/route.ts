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
  const heroClanId = hero.clanMember.clanId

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

  let outcome: { status: number; error?: string }
  try {
    outcome = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "clan_groups" WHERE "id" = ${groupId} FOR UPDATE`

      const firstHeroId = hero.id < heroId ? hero.id : heroId
      const secondHeroId = hero.id < heroId ? heroId : hero.id
      await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${firstHeroId} FOR UPDATE`
      await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${secondHeroId} FOR UPDATE`

      const group = await tx.clanGroup.findUnique({ where: { id: groupId } })
      if (!group) return { status: 404, error: "Grupo no encontrado" }
      if (group.clanId !== heroClanId) return { status: 403, error: "No es tu clan" }
      if (group.leaderId !== hero.id) return { status: 403, error: "Solo el líder del grupo puede transferir" }

      const leaderMember = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
      if (leaderMember?.clanId !== group.clanId || leaderMember.groupId !== group.id || leaderMember.groupRole !== "leader") {
        return { status: 403, error: "Ya no sos el líder de este grupo" }
      }

      const member = await tx.clanMember.findUnique({ where: { heroId } })
      if (member?.clanId !== group.clanId || member.groupId !== group.id || member.groupRole !== "member") {
        return { status: 404, error: "No está en este grupo" }
      }

      const promoted = await tx.clanMember.updateMany({
        where: { heroId, clanId: group.clanId, groupId: group.id, groupRole: "member" },
        data: { groupRole: "leader" },
      })
      if (promoted.count !== 1) throw new Error("GROUP_TRANSFER_CONFLICT")

      const demoted = await tx.clanMember.updateMany({
        where: { heroId: hero.id, clanId: group.clanId, groupId: group.id, groupRole: "leader" },
        data: { groupRole: "member" },
      })
      if (demoted.count !== 1) throw new Error("GROUP_TRANSFER_CONFLICT")

      const transferred = await tx.clanGroup.updateMany({
        where: { id: group.id, clanId: group.clanId, leaderId: hero.id },
        data: { leaderId: heroId },
      })
      if (transferred.count !== 1) throw new Error("GROUP_TRANSFER_CONFLICT")

      return { status: 200 }
    })
  } catch {
    return NextResponse.json({ error: "La transferencia cambió durante la operación. Actualizá e intentá de nuevo." }, { status: 409 })
  }

  if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json({ success: true, newLeader: heroId })
}
