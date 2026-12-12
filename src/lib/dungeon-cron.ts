import db from '@/lib/db'
import { runDungeon, HeroData } from '@/lib/combat-engine/dungeon-runner'
import { buildHeroData, enrichDungeonLevels, loadGroupParticipants, hasHeroRunDungeonToday, hasGroupRunDungeonToday, restoreDungeonParticipantSnapshots, reconcileDungeonParticipantConsumables } from '@/lib/dungeon-helpers'
import { calcClanBonuses } from '@/lib/clan/upgrades'
import { persistRunResult, processDungeonRunPostProcessing, processPendingDungeonRunPostProcessing } from '@/services/dungeon-execution.service'
import { tickTournament } from '@/lib/arena/tournament-cron'
import logger from '@/lib/logger'
import { recoverStaleDungeonRuns } from '@/lib/dungeon-run-recovery'
import { DUNGEON_SCHEDULE_TIMES, hasScheduledTimePassed } from '@/lib/dungeon-schedule'

function getNextScheduledTime(times: string[]): Date | null {
  if (!times || times.length === 0) return null
  const now = new Date()
  const todayStr = now.toISOString().slice(0, 10)

  const candidates: Date[] = []
  for (const t of times) {
    const dt = new Date(`${todayStr}T${t}:00Z`)
    if (dt <= now) {
      dt.setDate(dt.getDate() + 1)
    }
    candidates.push(dt)
  }
  candidates.sort((a, b) => a.getTime() - b.getTime())
  return candidates[0] ?? null
}

export async function tick() {
  await processPendingDungeonRunPostProcessing()
  await recoverStaleDungeonRuns()
  const pending = await db.dungeonRun.findMany({
    where: { status: 'registered' },
    include: { dungeon: true, participants: true },
  })

  const failures: string[] = []
  for (const run of pending) {
    try {
      await processScheduledRun(run)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      failures.push(`${run.id}: ${message}`)
      logger.error('dungeon-cron', `No se pudo procesar la expedición ${run.id}`, err)
    }
  }

  if (failures.length > 0) {
    throw new Error(`DUNGEON_CRON_PARTIAL_FAILURE: ${failures.length}/${pending.length} expediciones; ${failures.join('; ')}`)
  }

  return { processed: pending.length, failed: 0 }
}

async function processScheduledRun(run: any) {
  const times = DUNGEON_SCHEDULE_TIMES
  if (!times || times.length === 0) {
    await failRegisteredRun(run, 'La mazmorra no tiene horarios de ejecución configurados')
    return
  }

  const dungeon = run.dungeon

  const participants = await loadRunParticipants(run)
  if (!participants) {
    await failRegisteredRun(run, 'No se pudieron recuperar los participantes registrados')
    return
  }

  const { heroesData, allHeroIds } = participants
  const totalHeroes = heroesData.length
  const isGroup = totalHeroes > 1

  const clanInfo = await loadClanInfo(run.heroId)
  const clanBonuses = clanInfo?.bonuses ?? {}
  const clanMemberRec = clanInfo?.memberRec ?? null

  if (!hasScheduledTimePassed(times, run.registeredAt)) return

  // Scheduled runs must enforce the same downed-hero rule as instant runs.
  // Do this before claiming the run so invalid registrations remain unexecuted.
  const downedParticipants = run.participants?.length
    ? heroesData.filter((participant: HeroData) => (participant.hpCurrent ?? 0) <= 0).map((participant: HeroData) => ({ id: participant.id }))
    : await db.hero.findMany({
        where: { id: { in: allHeroIds }, hpCurrent: { lte: 0 } },
        select: { id: true },
      })
  if (downedParticipants.length > 0) {
    const participantIds = [...new Set([run.heroId, ...allHeroIds])]
    await db.$transaction(async tx => {
      const failedAt = new Date()
      const finalized = await tx.dungeonRun.updateMany({
        where: { id: run.id, status: 'registered' },
        // No combat took place; this is an invalid registration, not a combat defeat.
        data: { status: 'failed', result: null, executedAt: failedAt, completesAt: failedAt },
      })
      if (finalized.count !== 1) return
      await tx.hero.updateMany({
        where: {
          id: { in: participantIds },
          OR: [{ dungeonRegisteredId: run.id }, { dungeonRegisteredId: null }],
        },
        data: { dungeonRegisteredId: null, lastResourceRegenerationAt: failedAt },
      })
    })
    return
  }

  const executionStartedAt = new Date()
  const claim = await db.dungeonRun.updateMany({
    where: { id: run.id, status: 'registered' },
    data: { status: 'running', executionStartedAt },
  })
  if (claim.count !== 1) return

  try {
    const dungeonData = await enrichDungeonLevels(dungeon)

    const firstOfDay = isGroup
      ? !(await hasGroupRunDungeonToday(allHeroIds))
      : !(await hasHeroRunDungeonToday(run.heroId))

    const result = await runDungeon(heroesData, dungeonData, { clanBonuses, groupBonus: isGroup, firstOfDay })

    await db.$transaction(async (tx) =>
      persistRunResult(tx, {
        runId: run.id, result, heroesData, totalHeroes, isGroup: Boolean(run.groupId),
        dungeon: { id: dungeon.id, name: dungeon.name, slug: dungeon.slug },
        clanMemberRec,
      })
    )

    await processDungeonRunPostProcessing(run.id)
  } catch (err) {
    logger.error('dungeon-cron', `Falló la ejecución programada ${run.id}`, err)
    await db.dungeonRun.updateMany({
      where: { id: run.id, status: 'running', executionStartedAt },
      data: { status: 'registered', executionStartedAt: null },
    }).catch(releaseError => logger.error('dungeon-cron', 'No se pudo liberar la ejecución fallida', releaseError))
    throw err
  }
}

async function failRegisteredRun(run: { id: string; heroId: string; groupId?: string | null; participants?: Array<{ heroId: string }> }, reason: string) {
  logger.error('dungeon-cron', `Expedición ${run.id} finalizada sin ejecución: ${reason}`)
  // Legacy group runs may have no participant snapshots. Recover membership IDs
  // independently so a failed hero-data restoration cannot strand reservations.
  const groupHeroIds = run.groupId ? await loadGroupHeroIds(run.groupId) : []
  const participantIds = [...new Set([
    run.heroId,
    ...groupHeroIds,
    ...(run.participants ?? []).map((participant: { heroId: string }) => participant.heroId),
  ].filter(Boolean))]

  await db.$transaction(async tx => {
    const failedAt = new Date()
    const finalized = await tx.dungeonRun.updateMany({
      where: { id: run.id, status: 'registered' },
      data: {
        status: 'failed',
        // Configuration or participant recovery failed before combat could start.
        result: null,
        executedAt: failedAt,
        completesAt: failedAt,
      },
    })
    if (finalized.count !== 1) return

    await tx.hero.updateMany({
      where: {
        id: { in: participantIds },
        OR: [{ dungeonRegisteredId: run.id }, { dungeonRegisteredId: null }],
      },
      data: { dungeonRegisteredId: null, lastResourceRegenerationAt: failedAt },
    })
  })
}

async function loadGroupHeroIds(groupId: string): Promise<string[]> {
  const groupMembers = await db.groupMember.findMany({
    where: { groupId },
    select: { heroId: true },
  })
  if (groupMembers.length > 0) {
    return [...new Set(groupMembers.map((member: { heroId: string }) => member.heroId))]
  }

  const clanGroup = await db.clanGroup.findUnique({
    where: { id: groupId },
    select: { members: { select: { heroId: true } } },
  })
  return [...new Set((clanGroup?.members ?? []).map((member: { heroId: string }) => member.heroId))]
}

async function loadRunParticipants(run: any) {
  if (run.participants?.length) {
    const heroesData = restoreDungeonParticipantSnapshots(run.participants)
    if (!heroesData) return null
    await reconcileDungeonParticipantConsumables(heroesData)
    const allHeroIds = heroesData.map((participant: HeroData) => participant.id)
    return { heroesData, allHeroIds }
  }

  if (run.groupId) {
    const groupResult = await loadGroupParticipants(run.groupId)
    if (groupResult.heroesData.length === 0) return null
    return { heroesData: groupResult.heroesData, allHeroIds: groupResult.heroIds }
  }

  const hero = await db.hero.findFirst({
    where: { id: run.heroId },
    include: {
      combatProfiles: true,
      skills: { include: { skill: true } },
      items: { include: { item: true } },
    },
  })
  if (!hero) return null

  const profile = run.profileId
    ? hero.combatProfiles.find((p: any) => p.id === run.profileId)
    : hero.combatProfiles[0]
  const heroesData = [await buildHeroData(hero, profile)]
  return { heroesData, allHeroIds: [hero.id] }
}

async function loadClanInfo(heroId: string) {
  try {
    const cm = await db.clanMember.findUnique({
      where: { heroId },
      include: { clan: { include: { upgrades: true } } },
    })
    if (!cm) return null
    return {
      bonuses: calcClanBonuses(cm.clan.upgrades),
      memberRec: { clanId: cm.clanId, clan: cm.clan },
    }
  } catch {
    return null
  }
}

export async function resetDailyQuests() {
  try {
    const now = new Date()
    const repeatableQuests = await db.quest.findMany({
      where: { isRepeatable: true, resetHours: { not: null } },
    })

    for (const quest of repeatableQuests) {
      const cutoff = new Date(now.getTime() - (quest.resetHours ?? 24) * 3600000)
      const completed = await db.heroQuest.findMany({
        where: { questId: quest.id, status: "completed", completedAt: { lt: cutoff } },
      })

      for (const hq of completed) {
        const initialProgress: Record<string, number> = {}
        const objs = quest.objectives as any[]
        for (const obj of objs) initialProgress[obj.id] = 0

        await db.heroQuest.update({
          where: { id: hq.id },
          data: { status: "active", progress: initialProgress, completedAt: null },
        })
      }
    }

    return { reset: repeatableQuests.length }
  } catch (e) {
    logger.error('dungeon-cron', 'Error en resetDailyQuests', e)
    return { reset: 0, error: String(e) }
  }
}

let interval: ReturnType<typeof setInterval> | null = null

export function startDungeonCron() {
  if (interval) return
  logger.info('dungeon-cron', 'Iniciado — revisa cada 30s')
  tick().catch(e => logger.error('dungeon-cron', 'Error en dungeon tick', e))
  tickTournament().catch(e => logger.error('dungeon-cron', 'Error en tournament tick', e))
  interval = setInterval(() => {
    tick().catch(e => logger.error('dungeon-cron', 'Error en dungeon tick', e))
    tickTournament().catch(e => logger.error('dungeon-cron', 'Error en tournament tick', e))
  }, 30_000)
}
