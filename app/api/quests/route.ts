import { NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { getQuestAvailability } from "@/lib/quests/availability"

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const hero = await getActiveHeroByUserId(session.user.id, { include: { heroQuests: { include: { quest: true } } } })
  if (!hero) return NextResponse.json({ error: "Héroe no encontrado" }, { status: 404 })

  const activeQuests = hero.heroQuests.filter(hq => hq.status === "active")
  const allQuests = await db.quest.findMany()
  const heroQuestByQuestId = new Map(hero.heroQuests.map(hq => [hq.questId, hq]))
  const completedIds = new Set(
    hero.heroQuests.filter(hq => hq.status === "completed").map(hq => hq.questId)
  )

  const available = allQuests.filter(q => {
    if (q.levelReq > hero.level) return false
    const previousAttempt = heroQuestByQuestId.get(q.id)
    if (!getQuestAvailability(q, previousAttempt).available) return false

    const predecessors = allQuests.filter(candidate => candidate.chainNext === q.slug)
    if (predecessors.some(predecessor => !completedIds.has(predecessor.id))) return false
    return true
  })

  const rewardSlugs = [...new Set([
    ...activeQuests.flatMap(hq => ((hq.quest.rewards as { items?: string[] } | null)?.items ?? [])),
    ...available.flatMap(quest => ((quest.rewards as { items?: string[] } | null)?.items ?? [])),
  ])]
  const rewardItems = rewardSlugs.length > 0
    ? await db.item.findMany({
        where: { slug: { in: rewardSlugs } },
        select: { slug: true, name: true, icon: true },
      })
    : []
  const rewardItemsBySlug = new Map(rewardItems.map(item => [item.slug, item]))

  const withRewardItems = <T extends { rewards: unknown }>(quest: T) => {
    const rewards = quest.rewards as { items?: string[] } | null
    return {
      ...quest,
      rewardItems: (rewards?.items ?? []).flatMap(slug => {
        const item = rewardItemsBySlug.get(slug)
        return item ? [item] : []
      }),
    }
  }

  return NextResponse.json({
    active: activeQuests.map(hq => ({ ...hq, quest: withRewardItems(hq.quest) })),
    available: available.map(withRewardItems),
  })
}
