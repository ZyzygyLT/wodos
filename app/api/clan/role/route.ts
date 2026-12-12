import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

const VALID_ROLES = ["officer", "member"] as const

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { include: { clanMember: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })
  if (!hero.clanMember) return NextResponse.json({ error: "No pertenecés a un clan" }, { status: 400 })
  if (hero.clanMember.role !== "leader") return NextResponse.json({ error: "Solo el líder puede cambiar roles" }, { status: 403 })

  const clanId = hero.clanMember.clanId
  const { heroId, role } = await req.json()
  if (!heroId || !role) return NextResponse.json({ error: "Faltan heroId o role" }, { status: 400 })
  if (!VALID_ROLES.includes(role)) return NextResponse.json({ error: "Rol inválido. Usá officer o member" }, { status: 400 })
  if (heroId === hero.id) return NextResponse.json({ error: "No podés cambiar tu propio rol" }, { status: 400 })

  const [firstHeroId, secondHeroId] = [hero.id, heroId].sort()

  const result = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${firstHeroId} FOR UPDATE`
    await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${secondHeroId} FOR UPDATE`

    const actor = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
    if (actor?.clanId !== clanId || actor.role !== "leader") {
      return { status: 403, error: "Ya no sos el líder del clan" }
    }

    const target = await tx.clanMember.findUnique({ where: { heroId } })
    if (target?.clanId !== clanId) return { status: 404, error: "No está en tu clan" }
    if (target.role === "leader") {
      return { status: 403, error: "No podés cambiar el rol del líder" }
    }

    const updated = await tx.clanMember.updateMany({
      where: { heroId, clanId, role: target.role },
      data: { role },
    })
    if (updated.count !== 1) return { status: 409, error: "El miembro cambió; actualizá e intentá de nuevo" }

    return { status: 200 }
  })

  if (result.status !== 200) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json({ success: true, newRole: role })
}
