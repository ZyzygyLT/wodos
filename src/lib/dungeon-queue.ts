import { Queue, Worker, Job } from 'bullmq'
import { Redis } from 'ioredis'
import db from '@/lib/db'
import { runDungeon, HeroData } from '@/lib/combat-engine/dungeon-runner'
import { buildHeroData, enrichDungeonLevels, loadGroupParticipants, hasHeroRunDungeonToday, hasGroupRunDungeonToday, restoreDungeonParticipantSnapshots, reconcileDungeonParticipantConsumables } from '@/lib/dungeon-helpers'
import { calcClanBonuses } from '@/lib/clan/upgrades'
import { persistRunResult, processDungeonRunPostProcessing } from '@/services/dungeon-execution.service'
import logger from '@/lib/logger'

let connection: Redis | null = null
let queue: Queue | null = null

try {
  const url = process.env.REDIS_URL
  if (url) {
    connection = new Redis(url, { maxRetriesPerRequest: null })
    queue = new Queue('dungeon-runs', { connection: connection as any })
  }
} catch {
  connection = null
  queue = null
}

export function isQueueAvailable() {
  return queue !== null && connection !== null
}

async function executeRun(runId: string, heroId: string, dungeonId: number) {
  const run = await db.dungeonRun.findUnique({
    where: { id: runId },
    include: { dungeon: true, participants: true }
  })
  if (run?.status !== 'registered') return

  // Queue and cron workers compete for the same conditional claim. Only one
  // executor can transition a pending run to running.
  const executionStartedAt = new Date()
  const claim = await db.dungeonRun.updateMany({
    where: { id: runId, status: 'registered' },
    data: { status: 'running', executionStartedAt },
  })
  if (claim.count !== 1) return

  try {
  const dungeon = run.dungeon

  // Prefer the immutable party captured when the run was registered.
  let heroesData: HeroData[]
  let totalHeroes: number

  if (run.participants?.length) {
    const snapshots = restoreDungeonParticipantSnapshots(run.participants)
    if (!snapshots) throw new Error('DUNGEON_RUN_PARTICIPANT_SNAPSHOT_INVALID')
    heroesData = snapshots
    await reconcileDungeonParticipantConsumables(heroesData)
    totalHeroes = heroesData.length
  } else if (run.groupId) {
    // Legacy runs created before participant snapshots retain the previous loading behavior.
    const groupResult = await loadGroupParticipants(run.groupId)
    if (groupResult.heroesData.length === 0) throw new Error('DUNGEON_RUN_GROUP_PARTICIPANTS_MISSING')
    heroesData = groupResult.heroesData
    totalHeroes = heroesData.length
  } else {
    const hero = await db.hero.findFirst({
      where: { id: heroId },
      include: {
        skills: { include: { skill: true } },
        items: { include: { item: true } },
        combatProfiles: true
      }
    })
    if (!hero) throw new Error('DUNGEON_RUN_HERO_MISSING')

    const profile = run.profileId
      ? hero.combatProfiles.find(candidate => candidate.id === run.profileId) ?? hero.combatProfiles[0]
      : hero.combatProfiles[0]
    heroesData = [await buildHeroData(hero, profile)]
    totalHeroes = 1
  }

  const dungeonData = await enrichDungeonLevels(dungeon)

  // Clan bonuses
  let clanBonuses: Record<string, number> | undefined
  let clanMemberRec: { clanId: string; clan: { upgrades: { upgradeId: string; tier: number }[] } } | null = null
  try {
    const cm = await db.clanMember.findUnique({
      where: { heroId: run.heroId },
      include: { clan: { include: { upgrades: true } } },
    })
    if (cm) {
      clanBonuses = calcClanBonuses(cm.clan.upgrades)
      clanMemberRec = { clanId: cm.clanId, clan: cm.clan }
    }
  } catch {}

  const isGroup = totalHeroes > 1
  const firstOfDay = isGroup
    ? !(await hasGroupRunDungeonToday(heroesData.map(h => h.id)))
    : !(await hasHeroRunDungeonToday(heroId))

  const result = await runDungeon(heroesData, dungeonData, { clanBonuses, groupBonus: isGroup, firstOfDay })

  await db.$transaction(async (tx) =>
    persistRunResult(tx, {
      runId: run.id, result, heroesData, totalHeroes, isGroup: Boolean(run.groupId),
      dungeon: { id: dungeon.id, name: dungeon.name, slug: dungeon.slug },
      clanMemberRec,
    })
  )

  await processDungeonRunPostProcessing(run.id)

  return result
  } catch (error) {
    // Only release the claim owned by this job. A committed settlement has
    // already changed status to done/failed and cannot be replayed here.
    await db.dungeonRun.updateMany({
      where: { id: runId, status: 'running', executionStartedAt },
      data: { status: 'registered', executionStartedAt: null },
    }).catch(releaseError => logger.error('dungeon-queue', 'No se pudo liberar la ejecución fallida', releaseError))
    throw error
  }
}

export async function enqueueDungeonRun(runId: string, heroId: string, dungeonId: number) {
  if (!queue || !connection) {
    throw new Error('Redis queue unavailable')
  }
  await queue.add('run-dungeon', { runId, heroId, dungeonId })
}

export function startWorker() {
  if (!connection || !queue) {
    logger.info('dungeon-queue', 'Redis no disponible — cola de dungeons deshabilitada')
    return
  }

  const worker = new Worker('dungeon-runs', async (job: Job) => {
    await executeRun(job.data.runId, job.data.heroId, job.data.dungeonId)
  }, { connection: connection as any })

  worker.on('completed', (job) => {
    logger.info('dungeon-queue', `Dungeon run ${job.id} completado`)
  })

  worker.on('failed', (job, err) => {
    logger.error('dungeon-queue', `Dungeon run ${job?.id} falló`, err)
  })

  logger.info('dungeon-queue', 'Worker de dungeons iniciado')
}
