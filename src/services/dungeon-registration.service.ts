import db from '@/lib/db'
import type { Prisma } from '@/generated/prisma'
import { runDungeon, HeroData, RunResult } from '@/lib/combat-engine/dungeon-runner'
import { buildHeroData, createEquipmentFingerprint, enrichDungeonLevels, loadGroupParticipants, hasHeroRunDungeonToday, hasGroupRunDungeonToday, snapshotDungeonParticipant } from '@/lib/dungeon-helpers'
import type { LevelUpResult } from '@/lib/level-up'
import { persistRunResult, processDungeonRunPostProcessing } from '@/services/dungeon-execution.service'
import { calcClanBonuses } from "@/lib/clan/upgrades"
import logger from "@/lib/logger"

type CombatHero = Prisma.HeroGetPayload<{
  include: {
    combatProfiles: true
    skills: { include: { skill: true } }
    items: { include: { item: true } }
  }
}>
type CombatProfile = CombatHero['combatProfiles'][number]
type DungeonRecord = NonNullable<Awaited<ReturnType<typeof db.dungeon.findUnique>>>
type LootItem = Awaited<ReturnType<typeof db.item.findMany>>[number]

export async function markInstantDungeonExecutionFailed(runId: string): Promise<void> {
  await db.$transaction(async tx => {
    const run = await tx.dungeonRun.findUnique({
      where: { id: runId },
      select: { heroId: true, participants: { select: { heroId: true } } },
    })
    if (!run) return

    const failedAt = new Date()
    const finalized = await tx.dungeonRun.updateMany({
      where: { id: runId, status: 'running' },
      data: { status: 'failed', result: null, executedAt: failedAt, completesAt: failedAt },
    })
    if (finalized.count !== 1) return

    const participantIds = [...new Set([
      run.heroId,
      ...run.participants.map(participant => participant.heroId),
    ])]
    await tx.hero.updateMany({
      where: {
        id: { in: participantIds },
        OR: [{ dungeonRegisteredId: runId }, { dungeonRegisteredId: null }],
      },
      data: { dungeonRegisteredId: null, lastResourceRegenerationAt: failedAt },
    })
  })
}

export interface InstantRunParams {
  heroId: string
  dungeonId: number
  profileId: string | null
  groupId?: string | null
}

export interface InstantRunResult {
  runId: string
  isGroup: boolean
  totalHeroes: number
  victory: boolean
  rounds: number
  epGained: number
  goldGained: number
  fameGained: number
  heroFinalHp: number
  heroesFinalState: RunResult['heroesFinalState']
  loot: Array<{ itemId: number; qty: number; name: string }>
  log: string[]
  levelUp?: LevelUpResult
  firstOfDay?: boolean
}

async function lockHeroes(tx: Prisma.TransactionClient, heroIds: string[]): Promise<void> {
  for (const heroId of [...heroIds].sort()) {
    await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${heroId} FOR UPDATE`
  }
}

/**
 * Freezes the current group roster before reserving a run.
 * Membership mutations lock the group first; clan departures lock their
 * clan_members row, which this transaction also locks before re-reading.
 */
export async function lockAndValidateGroupComposition(
  tx: Prisma.TransactionClient,
  groupId: string,
  expectedHeroIds: string[],
): Promise<boolean> {
  const lockedGroups = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "clan_groups" WHERE "id" = ${groupId} FOR UPDATE`
  if (lockedGroups.length === 0) return false

  const group = await tx.clanGroup.findUnique({
    where: { id: groupId },
    select: { id: true, clanId: true },
  })
  if (!group) return false

  let currentHeroIds: string[]
  if (group.clanId === null) {
    const members = await tx.groupMember.findMany({
      where: { groupId },
      select: { heroId: true },
      orderBy: { heroId: "asc" },
    })
    currentHeroIds = members.map(member => member.heroId)
  } else {
    // Clan leave does not lock clan_groups, so lock the membership rows themselves.
    await tx.$queryRaw`SELECT "heroId" FROM "clan_members" WHERE "groupId" = ${groupId} ORDER BY "heroId" FOR UPDATE`
    const members = await tx.clanMember.findMany({
      where: { groupId },
      select: { heroId: true },
      orderBy: { heroId: "asc" },
    })
    currentHeroIds = members.map(member => member.heroId)
  }

  const expected = [...expectedHeroIds].sort()
  const current = [...currentHeroIds].sort()
  if (
    expected.length !== current.length ||
    expected.some((heroId, index) => heroId !== current[index])
  ) {
    return false
  }

  // Keep the same group/membership-before-hero lock order as membership routes.
  await lockHeroes(tx, expected)
  return true
}

export async function processInstantDungeon(params: InstantRunParams): Promise<{ ok: boolean; error?: string; status?: number; data?: InstantRunResult }> {
  const hero = await db.hero.findFirst({
    where: { id: params.heroId },
    include: {
      combatProfiles: { orderBy: { createdAt: 'asc' } },
      skills: { include: { skill: true } },
      items: { include: { item: true } },
    },
  })
  if (!hero) return { ok: false, error: 'No tenés un héroe', status: 404 }
  const dungeon = await db.dungeon.findUnique({ where: { id: params.dungeonId } })
  if (!dungeon) return { ok: false, error: 'Mazmorra no encontrada', status: 404 }
  if (dungeon.levelReq > hero.level) return { ok: false, error: 'Nivel insuficiente para esta mazmorra', status: 400 }

  const profile = params.profileId
    ? hero.combatProfiles.find(p => p.id === params.profileId) ?? null
    : hero.combatProfiles.find(p => p.dungeonLevel === null) ?? hero.combatProfiles[0] ?? null
  if (params.profileId && !profile) {
    return { ok: false, error: 'Perfil de combate no válido', status: 404 }
  }

  const cm = await db.clanMember.findUnique({ where: { heroId: hero.id } })
  const effectiveGroupId = params.groupId === null ? null : params.groupId ?? cm?.groupId ?? null
  // Keep settlement ownership context separate from the combat party-size bonus.
  const isGroupContext = Boolean(effectiveGroupId)

  const groupResult = await loadCombatGroup(effectiveGroupId, hero, profile, dungeon.levelReq)
  if (!groupResult.ok) return { ok: false, error: groupResult.error!, status: groupResult.status! }
  const { heroesData, totalHeroes, isGroup } = groupResult

  if (isGroup && !heroesData.some(h => (h.combatProfile?.levelOverrides?.[1]?.position ?? h.combatProfile?.position) === 'front')) {
    return { ok: false, error: 'El grupo necesita al menos un héroe en posición frontal', status: 400 }
  }

  const clanInfo = cm
    ? await db.clanMember.findUnique({
        where: { heroId: hero.id },
        include: { clan: { include: { upgrades: true } } },
      })
    : null
  const clanBonuses = clanInfo ? calcClanBonuses(clanInfo.clan.upgrades) : undefined
  const clanMemberRec = clanInfo ? { clanId: clanInfo.clanId, clan: clanInfo.clan } : null
  const dungeonData = await enrichDungeonLevels(dungeon)

  const reservation = await createInstantRunReservation(hero.id, dungeon, profile, effectiveGroupId, heroesData)
  if (!reservation) {
    return { ok: false, error: 'Uno de los héroes ya está comprometido en otra expedición', status: 409 }
  }
  if ('compositionConflict' in reservation) {
    return { ok: false, error: 'La composición del grupo cambió mientras preparabas la expedición. Actualizá y volvé a registrarte.', status: 409 }
  }
  if ('equipmentConflict' in reservation) {
    return { ok: false, error: 'El equipo cambió mientras preparabas la expedición. Actualizá el inventario y volvé a registrarte.', status: 409 }
  }
  const runId = reservation.runId

  // Evaluate the daily bonus after reservation so concurrent runs cannot both claim first-of-day.
  let firstOfDay = false
  let result: RunResult
  let levelUps: Array<{ heroId: string; result: LevelUpResult }> = []
  let itemMap: Map<number, LootItem> = new Map()
  try {
    firstOfDay = isGroup
      ? !(await hasGroupRunDungeonToday(heroesData.map(h => h.id)))
      : !(await hasHeroRunDungeonToday(hero.id))
    result = await runDungeon(heroesData, dungeonData, { clanBonuses, groupBonus: isGroup, firstOfDay })
    itemMap = await loadLootItemMap(result)
    const settlement = await db.$transaction(async tx =>
      persistRunResult(tx, {
        runId, result, heroesData, totalHeroes, isGroup: isGroupContext,
        dungeon: { id: dungeon.id, name: dungeon.name, slug: dungeon.slug },
        clanMemberRec,
      })
    )
    levelUps = settlement.levelUps
  } catch (error) {
    logger.error('dungeon-registration', 'Instant dungeon execution failed', error)
    await markInstantDungeonExecutionFailed(runId).catch(updateError =>
      logger.error('dungeon-registration', 'Could not finalize failed instant run', updateError)
    )
    return { ok: false, error: 'No se pudo completar la expedición. Intentá nuevamente.', status: 500 }
  }

  const levelUp = levelUps.find(entry => entry.heroId === hero.id)?.result
  await processDungeonRunPostProcessing(runId).catch(error => {
    logger.error('dungeon-registration', 'Post-run processing failed; it remains queued for retry', error)
  })

  return {
    ok: true,
    data: {
      runId,
      isGroup,
      totalHeroes,
      victory: result.victory,
      rounds: result.totalRounds,
      epGained: result.epGained,
      goldGained: result.goldGained,
      fameGained: result.fameGained,
      heroFinalHp: result.heroesFinalState[0]?.hp ?? 0,
      heroesFinalState: result.heroesFinalState,
      loot: (result.loot ?? []).map(l => ({ itemId: l.itemId, qty: l.qty, name: itemMap.get(l.itemId)?.name ?? `#${l.itemId}` })),
      log: result.log.slice(-5).map(l => l.message),
      levelUp: levelUp?.leveledUp ? levelUp : undefined,
      firstOfDay,
    },
  }
}

export async function registerScheduledDungeon(params: InstantRunParams): Promise<{ ok: boolean; error?: string; status?: number; data?: { id: string; dungeon: string; status: string } }> {
  const hero = await db.hero.findFirst({
    where: { id: params.heroId },
    include: {
      combatProfiles: { orderBy: { createdAt: 'asc' } },
      skills: { include: { skill: true } },
      items: { include: { item: true } },
    },
  })
  if (!hero) return { ok: false, error: 'No tenés un héroe', status: 404 }
  const dungeon = await db.dungeon.findUnique({ where: { id: params.dungeonId } })
  if (!dungeon) return { ok: false, error: 'Mazmorra no encontrada', status: 404 }
  if (dungeon.levelReq > hero.level) return { ok: false, error: 'Nivel insuficiente para esta mazmorra', status: 400 }

  const profile = params.profileId
    ? hero.combatProfiles.find(p => p.id === params.profileId) ?? null
    : hero.combatProfiles.find(p => p.dungeonLevel === null) ?? hero.combatProfiles[0] ?? null
  if (params.profileId && !profile) {
    return { ok: false, error: 'Perfil de combate no válido', status: 404 }
  }
  const profileId = profile?.id ?? null

  const cm = await db.clanMember.findUnique({ where: { heroId: hero.id } })
  const effectiveGroupId = params.groupId === null ? null : params.groupId ?? cm?.groupId ?? null

  const groupResult = await loadCombatGroup(effectiveGroupId, hero, profile, dungeon.levelReq)
  if (!groupResult.ok) return { ok: false, error: groupResult.error!, status: groupResult.status! }
  if (groupResult.isGroup && !groupResult.heroesData.some(h => (h.combatProfile?.levelOverrides?.[1]?.position ?? h.combatProfile?.position) === 'front')) {
    return { ok: false, error: 'El grupo necesita al menos un héroe en posición frontal', status: 400 }
  }

  const participantIds = groupResult.heroesData.map(participant => participant.id)
  const run = await db.$transaction(async tx => {
    // Freeze and compare the exact roster before locking heroes or reserving the run.
    if (effectiveGroupId) {
      if (!(await lockAndValidateGroupComposition(tx, effectiveGroupId, participantIds))) {
        return { compositionConflict: true as const }
      }
    } else {
      await lockHeroes(tx, participantIds)
    }

    // Revalidate the exact equipped build after acquiring participant locks.
    if (!(await equipmentSnapshotStillMatches(tx, groupResult.heroesData))) {
      return { equipmentConflict: true as const }
    }

    // Reconcile the preloaded snapshot after acquiring participant locks. A potion
    // may have been consumed between loadCombatGroup() and this transaction.
    if (!(await snapshotConsumablesStillExist(tx, groupResult.heroesData))) {
      return { snapshotConflict: true as const }
    }

    const otherParticipantIds = participantIds.filter(participantId => participantId !== hero.id)

    // An active adventure owns the participant's hero until it is completed,
    // failed or abandoned. Do not reserve the same hero for a dungeon as well.
    const activeAdventure = await tx.heroAdventure.findFirst({
      where: { heroId: { in: participantIds }, status: 'active' },
      select: { id: true },
    })
    if (activeAdventure) return null

    const prevRun = await tx.dungeonRun.findFirst({
      where: { heroId: hero.id, status: 'registered' },
    })
    // A pending registration is an explicit reservation, not a replaceable
    // draft. The user must cancel it through the cancellation endpoint first.
    if (prevRun) return null

    const runningOwnRun = await tx.dungeonRun.findFirst({
      where: { heroId: hero.id, status: 'running' },
      select: { id: true },
    })
    if (runningOwnRun) return null

    const participatingInOtherRun = await tx.dungeonRunParticipant.findFirst({
      where: {
        heroId: hero.id,
        run: {
          is: {
            heroId: { not: hero.id },
            status: { in: ['registered', 'running'] },
          },
        },
      },
      select: { id: true },
    })
    if (participatingInOtherRun) return null

    if (otherParticipantIds.length > 0) {
      const occupiedParticipant = await tx.dungeonRunParticipant.findFirst({
        where: {
          heroId: { in: otherParticipantIds },
          run: {
            is: {
              status: { in: ['registered', 'running'] },
              
            },
          },
        },
        select: { heroId: true },
      })
      if (occupiedParticipant) return null

      const legacyActiveRun = await tx.dungeonRun.findFirst({
        where: {
          heroId: { in: otherParticipantIds },
          status: { in: ['registered', 'running'] },
          
        },
        select: { id: true },
      })
      if (legacyActiveRun) return null
    }

    const createdRun = await tx.dungeonRun.create({
      data: {
        heroId: hero.id,
        dungeonId: dungeon.id,
        profileId,
        groupId: effectiveGroupId,
        status: 'registered',
        participants: {
          create: groupResult.heroesData.map(participant => ({
            heroId: participant.id,
            profileId: participant.profileId ?? null,
            snapshot: JSON.parse(JSON.stringify(snapshotDungeonParticipant(participant))),
          })),
        },
      },
    })

    const reservedHeroes = await tx.hero.updateMany({
      where: { id: { in: participantIds } },
      data: { dungeonRegisteredId: createdRun.id },
    })
    if (reservedHeroes.count !== participantIds.length) {
      throw new Error('No se pudieron reservar todos los héroes de la expedición')
    }
    return createdRun
  })

  if (!run) {
    return { ok: false, error: 'Uno de los héroes ya está comprometido en otra expedición', status: 409 }
  }
  if ('compositionConflict' in run) {
    return { ok: false, error: 'La composición del grupo cambió mientras preparabas la expedición. Actualizá y volvé a registrarte.', status: 409 }
  }
  if ('equipmentConflict' in run) {
    return { ok: false, error: 'El equipo cambió mientras preparabas la expedición. Actualizá el inventario y volvé a registrarte.', status: 409 }
  }
  if ('snapshotConflict' in run) {
    return { ok: false, error: 'El inventario cambió mientras preparabas la expedición. Actualizá y volvé a registrarte.', status: 409 }
  }

  return { ok: true, data: { id: run.id, dungeon: dungeon.name, status: 'registered' } }
}

export async function equipmentSnapshotStillMatches(
  tx: Prisma.TransactionClient,
  heroesData: HeroData[],
): Promise<boolean> {
  if (heroesData.length === 0 || heroesData.some(hero => typeof hero.equipmentFingerprint !== 'string')) {
    return false
  }

  const equippedItems = await tx.heroItem.findMany({
    where: { heroId: { in: heroesData.map(hero => hero.id) }, equipped: true },
    select: {
      id: true,
      heroId: true,
      itemId: true,
      equipped: true,
      slot: true,
      upgradeLevel: true,
      runesIn: true,
    },
  })

  return heroesData.every(hero =>
    createEquipmentFingerprint(equippedItems
      .filter(item => item.heroId === hero.id)
      .map(item => ({
        id: item.id,
        itemId: item.itemId,
        equipped: item.equipped,
        slot: item.slot,
        upgradeLevel: item.upgradeLevel,
        runesIn: item.runesIn,
      }))) === hero.equipmentFingerprint
  )
}

export async function snapshotConsumablesStillExist(
  tx: Prisma.TransactionClient,
  heroesData: HeroData[],
): Promise<boolean> {
  const consumables = heroesData.flatMap(participant =>
    (participant.consumables ?? []).map(item => ({ id: item.heroItemId, heroId: participant.id }))
  )
  if (consumables.length === 0) return true

  // Items committed to an active bazar listing remain in the seller's inventory,
  // but are unavailable to combat. Exclude them from this snapshot rather than
  // blocking an expedition that may still use other, unlisted consumables.
  const activeListings = await tx.bazarListing.findMany({
    where: {
      heroItemId: { in: consumables.map(item => item.id) },
      status: 'active',
    },
    select: { heroItemId: true },
  })
  const listedIds = new Set(activeListings.map(listing => listing.heroItemId))
  for (const participant of heroesData) {
    participant.consumables = (participant.consumables ?? [])
      .filter(item => !listedIds.has(item.heroItemId))
  }

  const availableConsumables = consumables.filter(item => !listedIds.has(item.id))
  if (availableConsumables.length === 0) return true

  const existingItems = await tx.heroItem.findMany({
    where: {
      id: { in: availableConsumables.map(item => item.id) },
      heroId: { in: [...new Set(availableConsumables.map(item => item.heroId))] },
    },
    select: { id: true, heroId: true },
  })
  const existingKeys = new Set(existingItems.map(item => `${item.heroId}:${item.id}`))
  return availableConsumables.every(item => existingKeys.has(`${item.heroId}:${item.id}`))
}

interface CombatGroupResult {
  ok: boolean
  error?: string
  status?: number
  heroesData: HeroData[]
  totalHeroes: number
  isGroup: boolean
}

async function loadCombatGroup(effectiveGroupId: string | null | undefined, hero: CombatHero, profile: CombatProfile | null, levelReq: number): Promise<CombatGroupResult> {
  if (effectiveGroupId) {
    const groupResult = await loadGroupParticipants(effectiveGroupId)
    if (groupResult.heroesData.length === 0) return { ok: false, error: 'Grupo vacío o no encontrado', status: 404, heroesData: [], totalHeroes: 0, isGroup: false }
    if (!groupResult.heroIds.includes(hero.id)) return { ok: false, error: 'Tu héroe no pertenece a este grupo', status: 403, heroesData: [], totalHeroes: 0, isGroup: false }
    for (const h of groupResult.heroesData) {
      if (h.level < levelReq) return { ok: false, error: `${h.name} no tiene nivel suficiente (min ${levelReq})`, status: 400, heroesData: [], totalHeroes: 0, isGroup: false }
    }
    // The initiating hero may explicitly choose a combat profile. Group loading
    // uses each member's default profile, so replace only the leader's snapshot
    // with the already-authorized selection before freezing the party.
    const heroesData = await Promise.all(groupResult.heroesData.map(participant =>
      participant.id === hero.id
        ? buildHeroData(hero, profile ?? hero.combatProfiles?.find(p => p.dungeonLevel === null) ?? hero.combatProfiles?.[0] ?? null)
        : Promise.resolve(participant)
    ))
    const downedHero = heroesData.find(participant => (participant.hpCurrent ?? 0) <= 0)
    if (downedHero) return { ok: false, error: `${downedHero.name} no tiene vida suficiente para iniciar otra expedición`, status: 400, heroesData: [], totalHeroes: 0, isGroup: false }
    return { ok: true, heroesData, totalHeroes: heroesData.length, isGroup: heroesData.length > 1 }
  }
  const heroesData = [await buildHeroData(hero, profile)]
  if ((heroesData[0].hpCurrent ?? 0) <= 0) return { ok: false, error: `${heroesData[0].name} no tiene vida suficiente para iniciar otra expedición`, status: 400, heroesData: [], totalHeroes: 0, isGroup: false }
  return { ok: true, heroesData, totalHeroes: 1, isGroup: false }
}

async function loadLootItemMap(result: RunResult): Promise<Map<number, LootItem>> {
  const lootItemIds = [...new Set(result.loot.map(l => l.itemId))]
  if (lootItemIds.length === 0) return new Map()
  const lootItems = await db.item.findMany({ where: { id: { in: lootItemIds } } })
  return new Map(lootItems.map(i => [i.id, i] as const))
}

async function createInstantRunReservation(
  heroId: string,
  dungeon: DungeonRecord,
  profile: CombatProfile | null,
  groupId: string | null | undefined,
  heroesData: HeroData[],
): Promise<{ runId: string } | { compositionConflict: true } | { equipmentConflict: true } | null> {
  return db.$transaction(async tx => {
    const participantIds = heroesData.map(participant => participant.id)
    if (groupId) {
      if (!(await lockAndValidateGroupComposition(tx, groupId, participantIds))) {
        return { compositionConflict: true as const }
      }
    } else {
      await lockHeroes(tx, participantIds)
    }

    // Do not persist a stale equipment build if any equipped row changed before locks.
    if (!(await equipmentSnapshotStillMatches(tx, heroesData))) return { equipmentConflict: true as const }

    // Do not persist a stale consumable snapshot if inventory changed before locks.
    if (!(await snapshotConsumablesStillExist(tx, heroesData))) return null

    const activeAdventure = await tx.heroAdventure.findFirst({
      where: { heroId: { in: participantIds }, status: 'active' },
      select: { id: true },
    })
    if (activeAdventure) return null

    const activeParticipant = await tx.dungeonRunParticipant.findFirst({
      where: {
        heroId: { in: participantIds },
        run: { is: { status: { in: ['registered', 'running'] } } },
      },
      select: { id: true },
    })
    if (activeParticipant) return null

    const legacyActiveRun = await tx.dungeonRun.findFirst({
      where: {
        heroId: { in: participantIds },
        status: { in: ['registered', 'running'] },
      },
      select: { id: true },
    })
    if (legacyActiveRun) return null

    const run = await tx.dungeonRun.create({
      data: {
        heroId,
        dungeonId: dungeon.id,
        profileId: profile?.id ?? null,
        groupId: groupId ?? null,
        status: 'running',
        participants: {
          create: heroesData.map(participant => ({
            heroId: participant.id,
            profileId: participant.profileId ?? null,
            snapshot: JSON.parse(JSON.stringify(snapshotDungeonParticipant(participant))),
          })),
        },
      },
      select: { id: true },
    })
    return { runId: run.id }
  })
}
