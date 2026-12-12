import { NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function POST(_req: Request, { params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id)
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const outcome = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${hero.id} FOR UPDATE`
    const member = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
    if (!member) return { status: 400, error: "No pertenecés a un clan" }
    if (member.groupId !== groupId) return { status: 409, error: "No estás en este grupo" }

    const group = await tx.clanGroup.findUnique({ where: { id: groupId } })
    if (!group) return { status: 404, error: "Grupo no encontrado" }
    if (group.clanId !== member.clanId) return { status: 403, error: "No es tu clan" }
    if (group.leaderId === hero.id) {
      return { status: 400, error: "El líder no puede irse. Transferí el liderazgo primero." }
    }

    const left = await tx.clanMember.updateMany({
      where: { heroId: hero.id, clanId: member.clanId, groupId },
      data: { groupId: null, groupRole: null },
    })
    if (left.count !== 1) return { status: 409, error: "La pertenencia al grupo cambió. Actualizá e intentá de nuevo." }
    return { status: 200 }
  })

  if (outcome.status !== 200) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json({ success: true })
}
