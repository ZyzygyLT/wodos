import { NextRequest, NextResponse } from "next/server"
import { auth } from "@/auth"
import db from "@/lib/db"
import { getIndividualDungeonRewards } from "@/lib/dungeon-run-rewards"
import { getActiveHeroByUserId } from "@/lib/hero-utils"

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 })
  }

  const ownedHeroes = await db.hero.findMany({
    where: { userId: session.user.id },
    select: { id: true, name: true },
  })
  if (ownedHeroes.length === 0) {
    return NextResponse.json({ error: "No tenés un héroe" }, { status: 404 })
  }
  const ownedHeroIds = new Set(ownedHeroes.map(hero => hero.id))

  const run = await db.dungeonRun.findUnique({
    where: { id },
    include: {
      dungeon: true,
      participants: { select: { heroId: true, snapshot: true } },
      postProcessing: { select: { payload: true } },
    },
  })

  if (!run) {
    return NextResponse.json({ error: "Run no encontrado" }, { status: 404 })
  }

  const historicalParticipants = run.participants.map(participant => {
    const snapshot = participant.snapshot as { name?: string }
    return { heroId: participant.heroId, name: snapshot?.name ?? "Héroe" }
  })

  let respParticipants = historicalParticipants
  let authorized =
    (run.heroId != null && ownedHeroIds.has(run.heroId)) ||
    historicalParticipants.some(participant => ownedHeroIds.has(participant.heroId))

  const persistedPostPayload = run.postProcessing?.payload as {
    heroIds?: unknown
    levelUps?: Array<{ heroId: string; result?: { leveledUp?: boolean; levelsGained?: number; newLevel?: number; pointsAwarded?: number; effectiveHpMax?: number; effectiveMpMax?: number } }>
  } | null
  if (run.participants.length === 0 && run.groupId) {
    // Settled legacy runs already persist their exact roster in the durable
    // post-processing payload. Prefer it over current membership, which may
    // have changed since the expedition ended.
    const durableHeroIds = Array.isArray(persistedPostPayload?.heroIds)
      ? [...new Set(persistedPostPayload.heroIds.filter((heroId): heroId is string =>
          typeof heroId === "string" && heroId.length > 0
        ))]
      : []
    if (durableHeroIds.length > 0) {
      const durableHeroes = await db.hero.findMany({
        where: { id: { in: durableHeroIds } },
        select: { id: true, name: true },
      })
      const namesById = new Map(durableHeroes.map(hero => [hero.id, hero.name]))
      respParticipants = durableHeroIds.map(heroId => ({
        heroId,
        name: namesById.get(heroId) ?? "Héroe",
      }))
      authorized = authorized || respParticipants.some(participant => ownedHeroIds.has(participant.heroId))
    }
    // Older runs without a durable roster must fall back to historical
    // membership records where they still exist.
    if (respParticipants.length === 0) {
      const groupMembers = await db.groupMember.findMany({
        where: { groupId: run.groupId, joinedAt: { lte: run.createdAt } },
        orderBy: { joinedAt: "asc" },
        include: { hero: { select: { id: true, name: true } } },
      })
      if (groupMembers.length > 0) {
        const seen = new Set<string>()
        respParticipants = groupMembers.flatMap(member => {
          if (seen.has(member.hero.id)) return []
          seen.add(member.hero.id)
          return [{ heroId: member.hero.id, name: member.hero.name }]
        })
        authorized = authorized || respParticipants.some(participant => ownedHeroIds.has(participant.heroId))
      } else {
        const group = await db.clanGroup.findUnique({
          where: { id: run.groupId },
          include: {
            members: {
              where: { joinedAt: { lte: run.createdAt } },
              include: { hero: { select: { id: true, name: true } } },
            },
            groupMembers: {
              where: { joinedAt: { lte: run.createdAt } },
              include: { hero: { select: { id: true, name: true } } },
            },
          },
        })
        if (group) {
          respParticipants = [
            ...group.members.map(member => ({ heroId: member.hero.id, name: member.hero.name })),
            ...group.groupMembers.map(member => ({ heroId: member.hero.id, name: member.hero.name })),
          ]
          authorized = respParticipants.some(participant => ownedHeroIds.has(participant.heroId))
        }
      }
    }
  }

  if (!authorized) {
    return NextResponse.json({ error: "No autorizado" }, { status: 403 })
  }

  const isGroup = respParticipants.length > 1 || run.groupId != null
  if (respParticipants.length === 0 && ownedHeroes.some(owned => owned.id === run.heroId)) {
    const owner = ownedHeroes.find(owned => owned.id === run.heroId)!
    respParticipants = [{ heroId: owner.id, name: owner.name }]
  }

  const report = run.report as any[] | null
  const rawLevelReports = Array.isArray(run.levelReports) ? run.levelReports as Array<{
    rounds?: Array<{ stateAfter?: { heroes?: Array<{
      id: string; name: string; hp: number; maxHp: number; mp: number; maxMp: number; isHero: boolean
    }> } }>
  }> : []
  const lastCombatRound = [...rawLevelReports]
    .reverse()
    .flatMap(level => [...(level.rounds ?? [])].reverse())
    .find(round => Array.isArray(round.stateAfter?.heroes))
  const participantNames = new Map(respParticipants.map(participant => [participant.heroId, participant.name]))
  const finalResources = (lastCombatRound?.stateAfter?.heroes ?? [])
    .filter(unit => unit.isHero && participantNames.has(unit.id))
    .map(unit => ({
      heroId: unit.id,
      name: participantNames.get(unit.id) ?? unit.name,
      hpCurrent: unit.hp,
      hpMax: unit.maxHp,
      mpCurrent: unit.mp,
      mpMax: unit.maxMp,
    }))
  const rawLoot = (run.loot ?? []) as Array<{ itemId: number; qty: number; heroId?: string; heroName?: string }>
  let lootItems: Array<{ itemId: number; qty: number; name: string; heroId?: string; heroName?: string }> = []
  if (rawLoot.length > 0) {
    const ids = [...new Set(rawLoot.map(loot => loot.itemId))]
    const items = await db.item.findMany({ where: { id: { in: ids } } })
    const nameMap = new Map(items.map(item => [item.id, item.name]))
    lootItems = rawLoot.map(loot => ({ ...loot, name: nameMap.get(loot.itemId) ?? `Item #${loot.itemId}` }))
  }
  const isOwnedLoot = (loot: typeof lootItems[number]) =>
    loot.heroId
      ? ownedHeroIds.has(loot.heroId)
      : !isGroup && run.heroId != null && ownedHeroIds.has(run.heroId)
  const hasOwnedLoot = lootItems.some(isOwnedLoot)
  // Group reports are visible to every historical participant, but item ownership
  // is personal: never expose another player's assigned loot in this response.
  const visibleLootItems = lootItems.filter(isOwnedLoot)

  // Progression actions belong only to the account's selected hero, never to
  // another group member (or a different hero owned by the same account).
  const activeHero = await getActiveHeroByUserId(session.user.id, { select: { id: true, name: true } })
  const viewerParticipant = activeHero
    ? respParticipants.find(participant => participant.heroId === activeHero.id) ?? null
    : null
  const viewerRewards = viewerParticipant
    ? getIndividualDungeonRewards(run, viewerParticipant.heroId)
    : null

  const levelUps = viewerParticipant && Array.isArray(persistedPostPayload?.levelUps)
    ? persistedPostPayload.levelUps!.flatMap(entry => {
        const result = entry?.result
        if (entry.heroId !== viewerParticipant.heroId || result?.leveledUp !== true) return []
        return [{
          heroId: entry.heroId,
          name: viewerParticipant.name,
          levelsGained: Number.isInteger(result.levelsGained) ? result.levelsGained! : 0,
          newLevel: Number.isInteger(result.newLevel) ? result.newLevel! : null,
          pointsAwarded: Number.isInteger(result.pointsAwarded) ? result.pointsAwarded! : 0,
          effectiveHpMax: Number.isFinite(result.effectiveHpMax) ? result.effectiveHpMax! : null,
          effectiveMpMax: Number.isFinite(result.effectiveMpMax) ? result.effectiveMpMax! : null,
        }]
      })
    : []

  const viewerProgression = viewerParticipant
    ? {
        heroId: viewerParticipant.heroId,
        name: viewerParticipant.name,
        epGained: viewerRewards?.epGained ?? null,
        levelUps,
      }
    : null

  const participantRewards = respParticipants.map(participant => ({
    ...participant,
    rewards: getIndividualDungeonRewards(run, participant.heroId),
  }))

  return NextResponse.json({
    id: run.id,
    dungeonName: run.dungeon.name,
    status: run.status,
    result: run.result ?? (run.status === "failed" ? "execution_failed" : null),
    completesAt: run.completesAt,
    levelsCleared: run.levelsCleared,
    epGained: run.epGained,
    goldGained: run.goldGained,
    fameGained: run.fameGained,
    loot: visibleLootItems,
    hasOwnedLoot,
    recentLog: report ? report.slice(-20) : null,
    fullReport: report,
    levelReports: run.levelReports as any,
    groupRun: isGroup,
    totalHeroes: respParticipants.length > 0 ? respParticipants.length : 1,
    participants: respParticipants,
    participantRewards,
    levelUps,
    viewerProgression,
    finalResources,
  })
}
