import { NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { getIndividualDungeonRewards } from "@/lib/dungeon-run-rewards"

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const hero = await getActiveHeroByUserId(session.user.id)
  if (!hero) {
    return NextResponse.json({ error: "No tenés un héroe" }, { status: 404 })
  }

  const runs = await db.dungeonRun.findMany({
    where: {
      OR: [
        { heroId: hero.id },
        { participants: { some: { heroId: hero.id } } },
      ],
      status: { in: ["done", "failed"] },
    },
    orderBy: { createdAt: "desc" },
    take: 20,
    include: {
      dungeon: { select: { name: true, icon: true } },
      participants: { select: { heroId: true } },
      postProcessing: { select: { payload: true } },
    },
  })

  return NextResponse.json(
    runs.map(run => ({
      id: run.id,
      dungeonName: run.dungeon.name,
      dungeonIcon: run.dungeon.icon,
      status: run.status,
      result: run.result ?? (run.status === "failed" ? "execution_failed" : null),
      levelsCleared: run.levelsCleared,
      ...getIndividualDungeonRewards(run, hero.id),
      createdAt: run.createdAt,
    }))
  )
}
