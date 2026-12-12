import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { getQuestAvailability } from "@/lib/quests/availability"

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const { questSlug } = await req.json()
  if (!questSlug) return NextResponse.json({ error: "Falta questSlug" }, { status: 400 })

  const hero = await getActiveHeroByUserId(session.user.id, { include: { heroQuests: true } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const quest = await db.quest.findUnique({ where: { slug: questSlug } })
  if (!quest) return NextResponse.json({ error: "Quest no encontrada" }, { status: 404 })
  if (hero.level < quest.levelReq) {
    return NextResponse.json({ error: `Requiere nivel ${quest.levelReq}` }, { status: 400 })
  }

  const predecessors = await db.quest.findMany({
    where: { chainNext: quest.slug },
    select: { id: true },
  })
  const completedQuestIds = new Set(
    hero.heroQuests.filter(hq => hq.status === "completed").map(hq => hq.questId)
  )
  if (predecessors.some(predecessor => !completedQuestIds.has(predecessor.id))) {
    return NextResponse.json({ error: "Debes completar la misión anterior de esta cadena" }, { status: 400 })
  }

  const objectives = quest.objectives as any[]
  const initialProgress: Record<string, number> = {}
  for (const obj of objectives) {
    initialProgress[obj.id] = 0
  }

  const result = await db.$transaction(async tx => {
    // Serialize accept/reaccept requests so concurrent requests cannot bypass
    // the repeat cooldown or race the unique heroQuest record.
    await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${hero.id} FOR UPDATE`
    const existing = await tx.heroQuest.findUnique({
      where: { heroId_questId: { heroId: hero.id, questId: quest.id } },
    })
    const availability = getQuestAvailability(quest, existing)

    if (!availability.available) {
      if (existing?.status === "active") return { error: "Quest ya activa" as const }
      if (availability.availableAt) {
        return { error: "repeat_cooldown" as const, availableAt: availability.availableAt }
      }
      return { error: "Quest ya completada" as const }
    }

    const now = new Date()
    const heroQuest = existing
      ? await tx.heroQuest.update({
          where: { id: existing.id },
          data: { status: "active", progress: initialProgress, startedAt: now, completedAt: null },
        })
      : await tx.heroQuest.create({
          data: { heroId: hero.id, questId: quest.id, progress: initialProgress },
        })

    return { heroQuest }
  })

  if ("error" in result) {
    if (result.error === "repeat_cooldown") {
      return NextResponse.json({
        error: "La misión todavía está en periodo de espera",
        availableAt: result.availableAt,
      }, { status: 429 })
    }
    return NextResponse.json({ error: result.error }, { status: 400 })
  }

  return NextResponse.json(result.heroQuest, { status: 201 })
}
