import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

const MAX_GROUPS = 3

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id, {
    include: {
      clanMember: {
        include: {
          clan: {
            include: {
              groups: {
                include: {
                  members: {
                    include: {
                      hero: { include: { class: true } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  if (!hero?.clanMember) return NextResponse.json({ error: "Sin clan" }, { status: 400 })

  return NextResponse.json(hero.clanMember.clan.groups)
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id)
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

  const outcome = await db.$transaction(async tx => {
    const initialMember = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
    if (!initialMember) return { status: 400, error: "No pertenecés a un clan" }

    await tx.$queryRaw`SELECT "id" FROM "clans" WHERE "id" = ${initialMember.clanId} FOR UPDATE`
    await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "heroId" = ${hero.id} FOR UPDATE`

    const member = await tx.clanMember.findUnique({ where: { heroId: hero.id } })
    if (!member) return { status: 400, error: "No pertenecés a un clan" }
    if (member.groupId) return { status: 400, error: "Ya estás en un grupo. Salí primero para crear otro." }

    const groupCount = await tx.clanGroup.count({ where: { clanId: member.clanId } })
    if (groupCount >= MAX_GROUPS) return { status: 400, error: `Máximo ${MAX_GROUPS} grupos por clan` }

    const group = await tx.clanGroup.create({
      data: { name, clanId: member.clanId, leaderId: hero.id },
    })
    const joined = await tx.clanMember.updateMany({
      where: { heroId: hero.id, clanId: member.clanId, groupId: null },
      data: { groupId: group.id, groupRole: "leader" },
    })
    if (joined.count !== 1) throw new Error("Clan group membership changed during group creation")

    return {
      status: 201,
      group: await tx.clanGroup.findUnique({
        where: { id: group.id },
        include: { members: { include: { hero: true } } },
      }),
    }
  })

  if (outcome.status !== 201) return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  return NextResponse.json(outcome.group, { status: 201 })
}
