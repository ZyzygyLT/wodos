import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import logger from "@/lib/logger"

const MAX_GROUPS = 5
const MAX_GROUP_SIZE = 10

export async function GET() {
  try {
    const session = await auth()
    if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

    const hero = await getActiveHeroByUserId(session.user.id, { select: { id: true } })
    if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

    const groups = await loadUserGroups(hero.id)
    return NextResponse.json(groups)
  } catch (e) {
    logger.error("groups", "Error in GET /api/groups:", e)
    return NextResponse.json({ error: "Error al cargar grupos" }, { status: 500 })
  }
}

async function loadUserGroups(heroId: string) {
  const memberships = await db.groupMember.findMany({
    where: { heroId },
    include: {
      group: {
        include: {
          groupMembers: { include: { hero: { include: { class: true } } } },
          _count: { select: { groupMembers: true } },
        },
      },
    },
  })

  return memberships.map(m => m.group)
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, { select: { id: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  let payload: unknown
  try {
    payload = await req.json()
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 })
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json({ error: "Solicitud inválida" }, { status: 400 })
  }

  const name = "name" in payload && typeof payload.name === "string" ? payload.name.trim() : ""
  if (name.length < 2) return NextResponse.json({ error: "Nombre del grupo (min 2 caracteres)" }, { status: 400 })

  const existingMembership = await db.groupMember.findFirst({ where: { heroId: hero.id }, select: { id: true } })
  if (existingMembership) {
    return NextResponse.json({ error: "Ya pertenecés a un grupo. Salí primero para crear otro." }, { status: 400 })
  }

  const groupCount = await db.clanGroup.count({ where: { clanId: null } })
  if (groupCount >= MAX_GROUPS) return NextResponse.json({ error: `Máximo ${MAX_GROUPS} grupos independientes` }, { status: 400 })

  const existing = await db.clanGroup.findFirst({ where: { name, clanId: null } })
  if (existing) return NextResponse.json({ error: "Ya existe un grupo con ese nombre" }, { status: 400 })

  const group = await db.$transaction(async (tx) => {
    // Serialize group creation with invitation acceptance for this hero.
    await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${hero.id} FOR UPDATE`
    const membershipAfterLock = await tx.groupMember.findFirst({
      where: { heroId: hero.id },
      select: { id: true },
    })
    if (membershipAfterLock) return null

    const g = await tx.clanGroup.create({
      data: { name, clanId: null, leaderId: hero.id },
    })
    await tx.groupMember.create({
      data: { groupId: g.id, heroId: hero.id, role: "leader" },
    })
    return tx.clanGroup.findUnique({
      where: { id: g.id },
      include: { groupMembers: { include: { hero: { include: { class: true } } } } },
    })
  })

  if (!group) {
    return NextResponse.json({ error: "Ya pertenecés a un grupo. Salí primero para crear otro." }, { status: 400 })
  }

  return NextResponse.json(group, { status: 201 })
}
