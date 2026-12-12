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
  if (targetId === hero.id) return NextResponse.json({ error: "Ya sos el líder" }, { status: 400 })

  let outcome: { status: number; error?: string }
  try {
    outcome = await db.$transaction(async tx => {
      // Serialize leadership changes with leave/kick/invite acceptance on this group.
      const lockedGroups = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM clan_groups WHERE id = ${id} FOR UPDATE`
      if (lockedGroups.length === 0) return { status: 404, error: "Grupo independiente no encontrado" }

      // Keep the group-then-hero lock order used by the other membership mutations.
      const firstHeroId = hero.id < targetId ? hero.id : targetId
      const secondHeroId = hero.id < targetId ? targetId : hero.id
      await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${firstHeroId} FOR UPDATE`
      await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${secondHeroId} FOR UPDATE`

      const group = await tx.clanGroup.findUnique({ where: { id } })
      if (!group || group.clanId !== null) return { status: 404, error: "Grupo independiente no encontrado" }
      if (group.leaderId !== hero.id) return { status: 403, error: "Solo el líder puede transferir" }

      const [leaderMember, targetMember] = await Promise.all([
        tx.groupMember.findUnique({ where: { groupId_heroId: { groupId: id, heroId: hero.id } } }),
        tx.groupMember.findUnique({ where: { groupId_heroId: { groupId: id, heroId: targetId } } }),
      ])
      if (leaderMember?.role !== "leader") {
        return { status: 403, error: "Ya no sos el líder de este grupo" }
      }
      if (!targetMember || targetMember.role !== "member") {
        return { status: 400, error: "Ese héroe no está en el grupo" }
      }

      const promoted = await tx.groupMember.updateMany({
        where: { groupId: id, heroId: targetId, role: "member" },
        data: { role: "leader" },
      })
      if (promoted.count !== 1) throw new Error("GROUP_TRANSFER_CONFLICT")

      const demoted = await tx.groupMember.updateMany({
        where: { groupId: id, heroId: hero.id, role: "leader" },
        data: { role: "member" },
      })
      if (demoted.count !== 1) throw new Error("GROUP_TRANSFER_CONFLICT")

      const transferred = await tx.clanGroup.updateMany({
        where: { id, clanId: null, leaderId: hero.id },
        data: { leaderId: targetId },
      })
      if (transferred.count !== 1) throw new Error("GROUP_TRANSFER_CONFLICT")

      return { status: 200 }
    })
  } catch {
    return NextResponse.json({ error: "La transferencia cambió durante la operación. Actualizá e intentá de nuevo." }, { status: 409 })
  }

  if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json({ success: true, newLeader: targetId })
}
