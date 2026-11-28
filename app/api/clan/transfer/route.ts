import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { include: { clanMember: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (!hero.clanMember) return NextResponse.json({ error: "No pertenecés a un clan" }, { status: 400 })
  if (hero.clanMember.role !== "leader") return NextResponse.json({ error: "Solo el líder puede transferir el clan" }, { status: 403 })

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
      const firstHeroId = hero.id < heroId ? hero.id : heroId
      const secondHeroId = hero.id < heroId ? heroId : hero.id
      await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${firstHeroId} FOR UPDATE`
      await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${secondHeroId} FOR UPDATE`

      const leader = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
      if (leader?.clanId !== hero.clanMember.clanId || leader.role !== "leader") {
        return { status: 403, error: "Ya no sos el líder del clan" }
      }

      const target = await tx.clanMember.findUnique({ where: { heroId } })
      if (target?.clanId !== hero.clanMember.clanId) {
        return { status: 404, error: "No está en tu clan" }
      }
      if (target.role === "leader") {
        return { status: 409, error: "El objetivo ya es líder del clan" }
      }

      const demoted = await tx.clanMember.updateMany({
        where: { heroId: hero.id, clanId: hero.clanMember.clanId, role: "leader" },
        data: { role: "member" },
      })
      if (demoted.count !== 1) throw new Error("CLAN_TRANSFER_CONFLICT")

      const promoted = await tx.clanMember.updateMany({
        where: { heroId, clanId: hero.clanMember.clanId, role: target.role },
        data: { role: "leader" },
      })
      if (promoted.count !== 1) throw new Error("CLAN_TRANSFER_CONFLICT")

      return { status: 200 }
    })
  } catch {
    return NextResponse.json({ error: "La transferencia cambió durante la operación. Actualizá e intentá de nuevo." }, { status: 409 })
  }

  if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json({ success: true, newLeader: heroId })
}
