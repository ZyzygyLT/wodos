import { NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { DUNGEON_SCHEDULE_TIMES, getNextScheduledTime } from "@/lib/dungeon-schedule"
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

  const lastRun = await db.dungeonRun.findFirst({
    where: {
      OR: [
        { heroId: hero.id },
        { participants: { some: { heroId: hero.id } } },
      ],
    },
    orderBy: { createdAt: "desc" },
    include: {
      dungeon: true,
      participants: { select: { heroId: true } },
      postProcessing: { select: { payload: true } },
    },
  })

  if (!lastRun) {
    return NextResponse.json({ status: 'idle' })
  }

  if (lastRun.status === 'registered') {
    const times = lastRun.dungeon.isInstant ? [] : DUNGEON_SCHEDULE_TIMES
    const nextTime = getNextScheduledTime(times, lastRun.registeredAt)
    return NextResponse.json({
      status: 'registered',
      dungeon: lastRun.dungeon.name,
      dungeonId: lastRun.dungeon.id,
      runId: lastRun.id,
      nextRunAt: nextTime?.toISOString() ?? null,
    })
  }

  if (lastRun.status === 'running') {
    return NextResponse.json({
      status: 'running',
      runId: lastRun.id,
      dungeon: lastRun.dungeon.name,
      completesAt: lastRun.completesAt,
    })
  }

  const rewards = getIndividualDungeonRewards(lastRun, hero.id)
  const isGroupRun = lastRun.groupId != null || (lastRun.participants?.length ?? 0) > 1
  const rawLoot = Array.isArray(lastRun.loot)
    ? lastRun.loot as Array<{ heroId?: string; itemId: number; qty: number }>
    : []
  const personalLoot = rawLoot.filter(loot =>
    loot.heroId ? loot.heroId === hero.id : !isGroupRun && lastRun.heroId === hero.id
  )

  return NextResponse.json({
    status: lastRun.status,
    runId: lastRun.id,
    result: lastRun.result ?? (lastRun.status === 'failed' ? 'execution_failed' : null),
    dungeon: lastRun.dungeon.name,
    levelsCleared: lastRun.levelsCleared,
    epGained: rewards?.epGained ?? null,
    goldGained: rewards?.goldGained ?? null,
    fameGained: rewards?.fameGained ?? null,
    rewardsAvailable: rewards !== null,
    loot: personalLoot,
  })
}
