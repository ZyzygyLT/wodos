import { describe, expect, it, vi } from "vitest"

const {
  buildHeroDataMock,
  loadGroupParticipantsMock,
  hasHeroRunDungeonTodayMock,
  hasGroupRunDungeonTodayMock,
  enrichDungeonLevelsMock,
  snapshotDungeonParticipantMock,
  runDungeonMock,
  persistRunResultMock,
  postProcessingMock,
} = vi.hoisted(() => ({
  buildHeroDataMock: vi.fn(),
  loadGroupParticipantsMock: vi.fn(),
  hasHeroRunDungeonTodayMock: vi.fn(),
  hasGroupRunDungeonTodayMock: vi.fn(),
  enrichDungeonLevelsMock: vi.fn(),
  snapshotDungeonParticipantMock: vi.fn(),
  runDungeonMock: vi.fn(),
  persistRunResultMock: vi.fn(),
  postProcessingMock: vi.fn(),
}))
vi.mock("@/lib/dungeon-helpers", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dungeon-helpers")>("@/lib/dungeon-helpers")
  return {
    ...actual,
    buildHeroData: buildHeroDataMock,
    loadGroupParticipants: loadGroupParticipantsMock,
    hasHeroRunDungeonToday: hasHeroRunDungeonTodayMock,
    hasGroupRunDungeonToday: hasGroupRunDungeonTodayMock,
    enrichDungeonLevels: enrichDungeonLevelsMock,
    snapshotDungeonParticipant: snapshotDungeonParticipantMock,
  }
})
vi.mock("@/lib/combat-engine/dungeon-runner", () => ({ runDungeon: runDungeonMock }))
vi.mock("@/services/dungeon-execution.service", () => ({
  persistRunResult: persistRunResultMock,
  processDungeonRunPostProcessing: postProcessingMock,
}))

import {
  equipmentSnapshotStillMatches,
  lockAndValidateGroupComposition,
  markInstantDungeonExecutionFailed,
  processInstantDungeon,
  registerScheduledDungeon,
  snapshotConsumablesStillExist,
} from "@/services/dungeon-registration.service"
import { createEquipmentFingerprint } from "@/lib/dungeon-helpers"
import type { HeroData } from "@/lib/combat-engine/dungeon-runner"
import { mockDb } from "../setup"

function makeTransaction(options: {
  clanId: string | null
  independentMembers?: string[]
  clanMembers?: string[]
}) {
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: "group-1" }]),
    clanGroup: {
      findUnique: vi.fn(async () => ({ id: "group-1", clanId: options.clanId })),
    },
    groupMember: {
      findMany: vi.fn(async () => (options.independentMembers ?? []).map(heroId => ({ heroId }))),
    },
    clanMember: {
      findMany: vi.fn(async () => (options.clanMembers ?? []).map(heroId => ({ heroId }))),
    },
  }
  return tx
}

describe("lockAndValidateGroupComposition", () => {
  it("locks and validates an independent group's exact roster", async () => {
    const tx = makeTransaction({ clanId: null, independentMembers: ["hero-2", "hero-1"] })

    await expect(lockAndValidateGroupComposition(tx as never, "group-1", ["hero-1", "hero-2"])).resolves.toBe(true)

    expect(tx.$queryRaw).toHaveBeenCalledTimes(3)
    expect(tx.groupMember.findMany).toHaveBeenCalledWith({
      where: { groupId: "group-1" },
      select: { heroId: true },
      orderBy: { heroId: "asc" },
    })
  })

  it("rejects an independent group's changed roster", async () => {
    const tx = makeTransaction({ clanId: null, independentMembers: ["hero-1", "hero-3"] })

    await expect(lockAndValidateGroupComposition(tx as never, "group-1", ["hero-1", "hero-2"])).resolves.toBe(false)

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1)
  })

  it("locks clan membership rows and validates the exact clan-group roster", async () => {
    const tx = makeTransaction({ clanId: "clan-1", clanMembers: ["hero-1", "hero-2"] })

    await expect(lockAndValidateGroupComposition(tx as never, "group-1", ["hero-2", "hero-1"])).resolves.toBe(true)

    expect(tx.$queryRaw).toHaveBeenCalledTimes(4)
    expect(tx.clanMember.findMany).toHaveBeenCalledWith({
      where: { groupId: "group-1" },
      select: { heroId: true },
      orderBy: { heroId: "asc" },
    })
  })

  it("rejects a clan group's changed roster", async () => {
    const tx = makeTransaction({ clanId: "clan-1", clanMembers: ["hero-1"] })

    await expect(lockAndValidateGroupComposition(tx as never, "group-1", ["hero-1", "hero-2"])).resolves.toBe(false)

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2)
  })
})

describe("equipmentSnapshotStillMatches", () => {
  const originalItems = [{
    id: "equipped-1",
    itemId: 17,
    equipped: true,
    slot: "mainHand",
    upgradeLevel: 3,
    runesIn: [{ slotIndex: 0, itemId: 91 }],
  }]

  it("accepts the same equipped items, upgrades and runes that produced the snapshot", async () => {
    const heroesData = [{
      id: "hero-1",
      equipmentFingerprint: createEquipmentFingerprint(originalItems),
    }] as unknown as HeroData[]
    const tx = {
      heroItem: { findMany: vi.fn().mockResolvedValue(originalItems.map(item => ({ ...item, heroId: "hero-1" }))) },
    }

    await expect(equipmentSnapshotStillMatches(tx as never, heroesData)).resolves.toBe(true)
    expect(tx.heroItem.findMany).toHaveBeenCalledWith({
      where: { heroId: { in: ["hero-1"] }, equipped: true },
      select: {
        id: true, heroId: true, itemId: true, equipped: true,
        slot: true, upgradeLevel: true, runesIn: true,
      },
    })
  })

  it.each([
    ["replacement", [{ ...originalItems[0], id: "equipped-2" }]],
    ["upgrade", [{ ...originalItems[0], upgradeLevel: 4 }]],
    ["rune", [{ ...originalItems[0], runesIn: [{ slotIndex: 0, itemId: 92 }] }]],
    ["slot", [{ ...originalItems[0], slot: "offHand" }]],
  ])("rejects a stale %s snapshot", async (_change, changedItems) => {
    const heroesData = [{
      id: "hero-1",
      equipmentFingerprint: createEquipmentFingerprint(originalItems),
    }] as unknown as HeroData[]
    const tx = {
      heroItem: { findMany: vi.fn().mockResolvedValue(changedItems.map(item => ({ ...item, heroId: "hero-1" }))) },
    }

    await expect(equipmentSnapshotStillMatches(tx as never, heroesData)).resolves.toBe(false)
  })

  it("rejects snapshots created without an equipment fingerprint", async () => {
    const tx = { heroItem: { findMany: vi.fn() } }
    await expect(equipmentSnapshotStillMatches(tx as never, [{ id: "hero-1" } as HeroData])).resolves.toBe(false)
    expect(tx.heroItem.findMany).not.toHaveBeenCalled()
  })
})

describe("snapshotConsumablesStillExist", () => {
  function makeHeroesData(): HeroData[] {
    return [{
      id: "hero-1",
      consumables: [
        { heroItemId: "potion-listed" },
        { heroItemId: "potion-free" },
      ],
    }] as unknown as HeroData[]
  }

  it("excludes listed consumables but keeps other inventory available for the expedition", async () => {
    const heroesData = makeHeroesData()
    const tx = {
      heroItem: {
        findMany: vi.fn().mockResolvedValue([{ id: "potion-free", heroId: "hero-1" }]),
      },
      bazarListing: {
        findMany: vi.fn().mockResolvedValue([{ heroItemId: "potion-listed" }]),
      },
    }

    await expect(snapshotConsumablesStillExist(tx as never, heroesData)).resolves.toBe(true)
    expect(heroesData[0].consumables).toEqual([{ heroItemId: "potion-free" }])
    expect(tx.heroItem.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["potion-free"] }, heroId: { in: ["hero-1"] } },
      select: { id: true, heroId: true },
    })
  })

  it("accepts an expedition when its only consumable is listed and removes it from the snapshot", async () => {
    const heroesData = [{
      id: "hero-1",
      consumables: [{ heroItemId: "potion-listed" }],
    }] as unknown as HeroData[]
    const tx = {
      heroItem: { findMany: vi.fn() },
      bazarListing: {
        findMany: vi.fn().mockResolvedValue([{ heroItemId: "potion-listed" }]),
      },
    }

    await expect(snapshotConsumablesStillExist(tx as never, heroesData)).resolves.toBe(true)
    expect(heroesData[0].consumables).toEqual([])
    expect(tx.heroItem.findMany).not.toHaveBeenCalled()
  })

  it("rejects when an unlisted consumable disappeared before the snapshot was committed", async () => {
    const heroesData = [{
      id: "hero-1",
      consumables: [{ heroItemId: "potion-free" }],
    }] as unknown as HeroData[]
    const tx = {
      heroItem: { findMany: vi.fn().mockResolvedValue([]) },
      bazarListing: { findMany: vi.fn().mockResolvedValue([]) },
    }

    await expect(snapshotConsumablesStillExist(tx as never, heroesData)).resolves.toBe(false)
  })
})

describe("markInstantDungeonExecutionFailed", () => {
  it("records a technical failure and restarts idle regeneration for every participant", async () => {
    mockDb.dungeonRun.findUnique.mockResolvedValue({
      heroId: "hero-1",
      participants: [{ heroId: "hero-1" }, { heroId: "hero-2" }],
    } as never)
    mockDb.dungeonRun.updateMany.mockResolvedValue({ count: 1 } as never)

    await markInstantDungeonExecutionFailed("run-failed")

    expect(mockDb.dungeonRun.updateMany).toHaveBeenCalledWith({
      where: { id: "run-failed", status: "running" },
      data: expect.objectContaining({
        status: "failed",
        result: null,
        executedAt: expect.any(Date),
        completesAt: expect.any(Date),
      }),
    })
    expect(mockDb.hero.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["hero-1", "hero-2"] },
        OR: [{ dungeonRegisteredId: "run-failed" }, { dungeonRegisteredId: null }],
      },
      data: {
        dungeonRegisteredId: null,
        lastResourceRegenerationAt: expect.any(Date),
      },
    })
  })
})


describe("instant group settlement context", () => {
  it("preserves group loot ownership for an instant run with one group member", async () => {
    vi.clearAllMocks()
    const hero = {
      id: "hero-1",
      level: 1,
      combatProfiles: [{ id: "profile-1", dungeonLevel: null }],
      skills: [],
      items: [],
    }
    const heroData = {
      id: "hero-1",
      level: 1,
      hpCurrent: 100,
      equipmentFingerprint: createEquipmentFingerprint([]),
      consumables: [],
    } as unknown as HeroData
    const result = {
      victory: true,
      totalRounds: 1,
      epGained: 10,
      goldGained: 5,
      fameGained: 0,
      heroesFinalState: [{ id: "hero-1", hp: 100 }],
      loot: [],
      log: [],
    }

    mockDb.hero.findFirst.mockResolvedValue(hero as never)
    mockDb.dungeon.findUnique.mockResolvedValue({
      id: 7, levelReq: 1, name: "Bosque", slug: "bosque",
    } as never)
    mockDb.clanMember.findUnique.mockResolvedValue(null as never)
    mockDb.$queryRaw.mockResolvedValue([{ id: "group-1" }] as never)
    mockDb.clanGroup.findUnique.mockResolvedValue({ id: "group-1", clanId: null } as never)
    mockDb.groupMember.findMany.mockResolvedValue([{ heroId: "hero-1" }] as never)
    mockDb.heroItem.findMany.mockResolvedValue([] as never)
    mockDb.bazarListing.findMany.mockResolvedValue([] as never)
    mockDb.heroAdventure.findFirst.mockResolvedValue(null as never)
    mockDb.dungeonRunParticipant.findFirst.mockResolvedValue(null as never)
    mockDb.dungeonRun.findFirst.mockResolvedValue(null as never)
    mockDb.dungeonRun.create.mockResolvedValue({ id: "instant-group-run" } as never)
    mockDb.item.findMany.mockResolvedValue([] as never)

    buildHeroDataMock.mockResolvedValue(heroData)
    loadGroupParticipantsMock.mockResolvedValue({
      heroesData: [heroData],
      heroIds: ["hero-1"],
    })
    hasHeroRunDungeonTodayMock.mockResolvedValue(false)
    hasGroupRunDungeonTodayMock.mockResolvedValue(false)
    enrichDungeonLevelsMock.mockImplementation(async dungeon => dungeon)
    snapshotDungeonParticipantMock.mockReturnValue({})
    runDungeonMock.mockResolvedValue(result)
    persistRunResultMock.mockResolvedValue({ levelUps: [] })
    postProcessingMock.mockResolvedValue(true)

    const response = await processInstantDungeon({
      heroId: "hero-1",
      dungeonId: 7,
      profileId: null,
      groupId: "group-1",
    })

    expect(response).toMatchObject({ ok: true, data: { runId: "instant-group-run", isGroup: false, totalHeroes: 1 } })
    expect(runDungeonMock).toHaveBeenCalledWith([heroData], expect.anything(), expect.objectContaining({
      groupBonus: false,
    }))
    expect(persistRunResultMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: "instant-group-run",
      totalHeroes: 1,
      isGroup: true,
    }))
  })
})

describe("registerScheduledDungeon", () => {
  it("rejects a second pending registration instead of silently turning the previous run into a defeat", async () => {
    vi.clearAllMocks()
    const hero = {
      id: "hero-1",
      level: 1,
      combatProfiles: [{ id: "profile-1", dungeonLevel: null }],
    }
    const heroesData = [{
      id: "hero-1",
      level: 1,
      hpCurrent: 100,
      equipmentFingerprint: createEquipmentFingerprint([]),
      consumables: [],
    }] as unknown as HeroData[]

    mockDb.hero.findFirst.mockResolvedValue(hero as never)
    mockDb.dungeon.findUnique.mockResolvedValue({ id: 7, levelReq: 1 } as never)
    mockDb.clanMember.findUnique.mockResolvedValue(null as never)
    mockDb.heroItem.findMany.mockResolvedValue([] as never)
    mockDb.dungeonRun.findFirst.mockResolvedValueOnce({ id: "existing-run" } as never)
    buildHeroDataMock.mockResolvedValue(heroesData[0])

    const result = await registerScheduledDungeon({
      heroId: "hero-1",
      dungeonId: 7,
      profileId: null,
      groupId: null,
    })

    expect(result).toEqual({
      ok: false,
      error: "Uno de los héroes ya está comprometido en otra expedición",
      status: 409,
    })
    expect(mockDb.dungeonRun.update).not.toHaveBeenCalled()
    expect(mockDb.dungeonRun.create).not.toHaveBeenCalled()
    expect(mockDb.hero.update).not.toHaveBeenCalled()
  })
})


describe("scheduled group participant reservations", () => {
  it("reserves every participant in the frozen group roster", async () => {
    vi.clearAllMocks()
    const hero = {
      id: "hero-leader",
      level: 1,
      combatProfiles: [{ id: "profile-1", dungeonLevel: null }],
    }
    const heroesData = [
      {
        id: "hero-leader",
        level: 1,
        hpCurrent: 100,
        equipmentFingerprint: createEquipmentFingerprint([]),
        consumables: [],
        combatProfile: { position: "front" },
      },
      {
        id: "hero-member",
        level: 1,
        hpCurrent: 100,
        equipmentFingerprint: createEquipmentFingerprint([]),
        consumables: [],
        combatProfile: { position: "back" },
      },
    ] as unknown as HeroData[]
    const groupHero = (id: string) => ({
      id,
      name: id === "hero-leader" ? "Leader" : "Member",
      level: 1,
      hpCurrent: 100,
      hpMax: 100,
      mpCurrent: 50,
      mpMax: 50,
      gold: 0,
      attrs: {},
      combatProfiles: [{ id: `profile-${id}`, dungeonLevel: null, position: "front" }],
      skills: [],
      items: [],
    })

    mockDb.hero.findFirst.mockResolvedValue(hero as never)
    mockDb.dungeon.findUnique.mockResolvedValue({ id: 7, levelReq: 1, name: "Bosque", slug: "bosque" } as never)
    mockDb.clanMember.findUnique.mockResolvedValue(null as never)
    mockDb.heroItem.findMany.mockResolvedValue([] as never)
    mockDb.bazarListing.findMany.mockResolvedValue([] as never)
    mockDb.$queryRaw.mockResolvedValue([{ id: "group-1" }] as never)
    mockDb.groupMember.findMany
      .mockResolvedValueOnce([
        { hero: groupHero("hero-leader") },
        { hero: groupHero("hero-member") },
      ] as never)
      .mockResolvedValueOnce([
        { heroId: "hero-leader" },
        { heroId: "hero-member" },
      ] as never)
    mockDb.clanGroup.findUnique.mockResolvedValue({ id: "group-1", clanId: null } as never)
    mockDb.heroAdventure.findFirst.mockResolvedValue(null as never)
    mockDb.dungeonRun.findFirst.mockResolvedValue(null as never)
    mockDb.dungeonRunParticipant.findFirst.mockResolvedValue(null as never)
    loadGroupParticipantsMock.mockResolvedValue({ heroesData, heroIds: ["hero-leader", "hero-member"] })
    mockDb.dungeonRun.create.mockResolvedValue({ id: "scheduled-run" } as never)
    mockDb.hero.updateMany.mockResolvedValue({ count: 2 } as never)
    buildHeroDataMock
      .mockResolvedValueOnce(heroesData[0])
      .mockResolvedValueOnce(heroesData[1])
      .mockResolvedValueOnce(heroesData[0])

    const result = await registerScheduledDungeon({
      heroId: "hero-leader",
      dungeonId: 7,
      profileId: null,
      groupId: "group-1",
    })

    expect(result).toEqual({
      ok: true,
      data: { id: "scheduled-run", dungeon: "Bosque", status: "registered" },
    })
    expect(mockDb.hero.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["hero-leader", "hero-member"] } },
      data: { dungeonRegisteredId: "scheduled-run" },
    })
  })

  it("rejects a scheduled dungeon when any participant already has an active adventure", async () => {
    vi.clearAllMocks()
    const hero = {
      id: "hero-1",
      level: 1,
      combatProfiles: [{ id: "profile-1", dungeonLevel: null }],
    }
    const heroData = {
      id: "hero-1",
      level: 1,
      hpCurrent: 100,
      equipmentFingerprint: createEquipmentFingerprint([]),
      consumables: [],
    } as unknown as HeroData

    mockDb.hero.findFirst.mockResolvedValue(hero as never)
    mockDb.dungeon.findUnique.mockResolvedValue({ id: 7, levelReq: 1 } as never)
    mockDb.clanMember.findUnique.mockResolvedValue(null as never)
    mockDb.heroItem.findMany.mockResolvedValue([] as never)
    mockDb.bazarListing.findMany.mockResolvedValue([] as never)
    mockDb.heroAdventure.findFirst.mockResolvedValue({ id: "active-adventure" } as never)
    buildHeroDataMock.mockResolvedValue(heroData)

    const result = await registerScheduledDungeon({
      heroId: "hero-1",
      dungeonId: 7,
      profileId: null,
      groupId: null,
    })

    expect(result).toMatchObject({ ok: false, status: 409 })
    expect(mockDb.dungeonRun.create).not.toHaveBeenCalled()
  })
})
