import db from '@/lib/db'
import logger from '@/lib/logger'

const EXECUTION_STALE_AFTER_MS = 15 * 60 * 1000

/**
 * Reconcile claims abandoned by a crashed worker. We finalize instead of
 * replaying because the previous worker's settlement outcome may be uncertain.
 */
export async function recoverStaleDungeonRuns() {
  const cutoff = new Date(Date.now() - EXECUTION_STALE_AFTER_MS)
  const staleRuns = await db.dungeonRun.findMany({
    where: {
      status: 'running',
      OR: [
        { executionStartedAt: { lt: cutoff } },
        { executionStartedAt: null, startedAt: { lt: cutoff } },
      ],
    },
    include: { participants: { select: { heroId: true } } },
  })

  for (const run of staleRuns) {
    // Legacy group runs may predate participant snapshots. Recover their roster
    // independently so a crashed worker cannot strand member reservations.
    const groupHeroIds = run.groupId ? await loadGroupHeroIds(run.groupId) : []
    const participantIds = [...new Set([
      run.heroId,
      ...groupHeroIds,
      ...run.participants.map((participant: { heroId: string }) => participant.heroId),
    ])]
    await db.$transaction(async tx => {
      const finalized = await tx.dungeonRun.updateMany({
        where: {
          id: run.id,
          status: 'running',
          OR: [
            { executionStartedAt: { lt: cutoff } },
            { executionStartedAt: null, startedAt: { lt: cutoff } },
          ],
        },
        data: {
          status: 'failed',
          // A stale worker has no trustworthy combat outcome. Never present it as a defeat.
          result: null,
          completesAt: new Date(),
        },
      })
      if (finalized.count !== 1) return

      // The group roster may have changed since registration. Also find any hero
      // whose reservation still points at this run, including departed members.
      const reservedHeroes = await tx.hero.findMany({
        where: { dungeonRegisteredId: run.id },
        select: { id: true },
      }) ?? []
      const cleanupIds = [...new Set([
        ...participantIds,
        ...reservedHeroes.map((hero: { id: string }) => hero.id),
      ])]
      await tx.hero.updateMany({
        where: {
          id: { in: cleanupIds },
          OR: [{ dungeonRegisteredId: run.id }, { dungeonRegisteredId: null }],
        },
        data: { dungeonRegisteredId: null, lastResourceRegenerationAt: new Date() },
      })
      logger.warn('dungeon-recovery', `Expedición ${run.id} finalizada por expiración de ejecución`)
    })
  }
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
