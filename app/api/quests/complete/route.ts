import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { completeQuestManually } from "@/lib/quests/progress"

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 })

  const hero = await getActiveHeroByUserId(session.user.id)
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const { questId } = await req.json()
  if (!questId) return NextResponse.json({ error: "Falta questId" }, { status: 400 })

  const completion = await completeQuestManually(hero.id, questId)
  if ("error" in completion) {
    if (completion.error === "not_found") {
      return NextResponse.json({ error: "Quest no encontrada" }, { status: 404 })
    }
    if (completion.error === "objectives_incomplete") {
      return NextResponse.json({ error: "No completaste todos los objetivos" }, { status: 400 })
    }
    return NextResponse.json({ error: "Ya completada" }, { status: 409 })
  }

  return NextResponse.json({
    completed: true,
    rewards: {
      ep: completion.rewards.ep || 0,
      gold: completion.rewards.gold || 0,
      fame: completion.rewards.fame || 0,
    },
    levelUp: completion.levelUp.leveledUp ? completion.levelUp : undefined,
  })
}
