import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { NextRequest } from "next/server"
import { auth } from "@/auth"
import { mockDb } from "../setup"

const USER_ID = "user-report"
const RUN_ID = "run-history"

function mockSession() {
  ;(auth as Mock).mockResolvedValue({ user: { id: USER_ID } })
}

function mockRun(overrides: Record<string, unknown> = {}) {
  ;(mockDb.dungeonRun.findUnique as Mock).mockResolvedValue({
    id: RUN_ID,
    heroId: "hero-leader",
    groupId: "group-1",
    status: "done",
    result: "victory",
    completesAt: new Date(),
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    levelsCleared: 2,
    epGained: 100,
    goldGained: 50,
    fameGained: 12,
    report: [],
    levelReports: [{
      levelNumber: 1,
      victory: true,
      epGained: 100,
      goldGained: 50,
      rounds: [{
        roundNumber: 1,
        stateAfter: {
          heroes: [
            { id: "hero-leader", name: "Leader", hp: 12, maxHp: 100, mp: 8, maxMp: 40, isHero: true },
            { id: "hero-member", name: "Former member", hp: 25, maxHp: 90, mp: 4, maxMp: 30, isHero: true },
          ],
          enemies: [],
        },
        actions: [{
          actorId: "hero-leader",
          tacticRuleEvaluationTrace: [
            { priority: 1, condition: { type: "hp_self_lt", value: 1 }, matched: false },
            { priority: 2, condition: { type: "always" }, matched: true },
          ],
        }],
      }],
    }],
    loot: [],
    dungeon: { id: 1, name: "Crypt" },
    participants: [
      { heroId: "hero-leader", snapshot: { name: "Leader" } },
      { heroId: "hero-member", snapshot: { name: "Former member" } },
    ],
    postProcessing: { payload: { levelUps: [
      { heroId: "hero-leader", result: { leveledUp: true, levelsGained: 1, newLevel: 2, pointsAwarded: 5, effectiveHpMax: 110, effectiveMpMax: 42 } },
      { heroId: "hero-member", result: { leveledUp: false, levelsGained: 0, newLevel: 1, pointsAwarded: 0, effectiveHpMax: 90, effectiveMpMax: 30 } },
    ], result: {
      epGained: 100, goldGained: 50, fameGained: 12,
      heroesFinalState: [{ id: "hero-leader" }, { id: "hero-member" }],
    } } },
    ...overrides,
  })
}

describe("GET /api/dungeon/report/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSession()
    ;(mockDb.item.findMany as Mock).mockResolvedValue([])
    ;(mockDb.user.findUnique as Mock).mockResolvedValue({ currentHeroId: "hero-member" })
    ;(mockDb.hero.findFirst as Mock).mockResolvedValue({ id: "hero-member", name: "Former member" })
  })

  it("authorizes a participant and exposes the settled individual reward breakdown", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-member", name: "Former member" }])
    mockRun()

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.fameGained).toBe(12)
    expect(data.levelUps).toEqual([])
    expect(data.viewerProgression).toEqual({ heroId: "hero-member", name: "Former member", epGained: 50, levelUps: [] })
    expect(data.participantRewards).toEqual([
      { heroId: "hero-leader", name: "Leader", rewards: { epGained: 50, goldGained: 25, fameGained: 6 } },
      { heroId: "hero-member", name: "Former member", rewards: { epGained: 50, goldGained: 25, fameGained: 6 } },
    ])
    expect(data.finalResources).toEqual([
      { heroId: "hero-leader", name: "Leader", hpCurrent: 12, hpMax: 100, mpCurrent: 8, mpMax: 40 },
      { heroId: "hero-member", name: "Former member", hpCurrent: 25, hpMax: 90, mpCurrent: 4, mpMax: 30 },
    ])
    expect(data.levelReports[0].rounds[0].actions[0]).toEqual({
      actorId: "hero-leader",
      tacticRuleEvaluationTrace: [
        { priority: 1, condition: { type: "hp_self_lt", value: 1 }, matched: false },
        { priority: 2, condition: { type: "always" }, matched: true },
      ],
    })
    expect(data.participants).toEqual([
      { heroId: "hero-leader", name: "Leader" },
      { heroId: "hero-member", name: "Former member" },
    ])
    expect(mockDb.clanGroup.findUnique).not.toHaveBeenCalled()
  })

  it("labels failed runs without a combat result as execution failures", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-member", name: "Former member" }])
    mockRun({ status: "failed", result: null })

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.status).toBe("failed")
    expect(data.result).toBe("execution_failed")
  })

  it("does not grant report access to a player who joined the group later", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "new-member", name: "New member" }])
    mockRun()

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })

    expect(response.status).toBe(403)
    expect(mockDb.clanGroup.findUnique).not.toHaveBeenCalled()
  })

  it("marks loot awarded to an owned group participant as personal loot", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-member", name: "Former member" }])
    mockRun({ loot: [
      { itemId: 1, qty: 1, heroId: "hero-member", heroName: "Former member", name: "Potion" },
      { itemId: 2, qty: 2, heroId: "hero-leader", heroName: "Leader", name: "Sword" },
    ] })

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })
    const data = await response.json()

    expect(data.hasOwnedLoot).toBe(true)
    expect(data.loot).toEqual([
      { itemId: 1, qty: 1, heroId: "hero-member", heroName: "Former member", name: "Item #1" },
    ])
  })

  it("does not mark another participant's loot as personal loot", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-member", name: "Former member" }])
    mockRun({ loot: [{ itemId: 1, qty: 1, heroId: "hero-leader" }] })

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })
    const data = await response.json()

    expect(data.hasOwnedLoot).toBe(false)
    expect(data.loot).toEqual([])
  })

  it("uses the run owner as the fallback for legacy loot without a heroId", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-leader", name: "Leader" }])
    mockRun({ groupId: null, participants: [], loot: [{ itemId: 1, qty: 1 }] })

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })

    expect((await response.json()).hasOwnedLoot).toBe(true)
  })


  it("does not attribute unassigned legacy loot to the run owner in a group expedition", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-leader", name: "Leader" }])
    mockRun({ loot: [{ itemId: 1, qty: 1 }] })

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })

    expect((await response.json()).hasOwnedLoot).toBe(false)
  })

  it("does not attribute legacy loot to a group member when the run owner is someone else", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-member", name: "Former member" }])
    mockRun({ loot: [{ itemId: 1, qty: 1 }] })

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })

    expect((await response.json()).hasOwnedLoot).toBe(false)
  })

  it("restores access for a non-leader in a legacy independent group without participant snapshots", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-member", name: "Former member" }])
    mockRun({ participants: [], postProcessing: null })
    ;(mockDb.groupMember.findMany as Mock).mockResolvedValue([
      { joinedAt: new Date("2025-12-01T00:00:00.000Z"), hero: { id: "hero-leader", name: "Leader" } },
      { joinedAt: new Date("2025-12-15T00:00:00.000Z"), hero: { id: "hero-member", name: "Former member" } },
    ])

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.participants).toEqual([
      { heroId: "hero-leader", name: "Leader" },
      { heroId: "hero-member", name: "Former member" },
    ])
    expect(data.groupRun).toBe(true)
    expect(mockDb.groupMember.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { groupId: "group-1", joinedAt: { lte: new Date("2026-01-01T00:00:00.000Z") } },
      include: { hero: { select: { id: true, name: true } } },
    }))
    expect(mockDb.clanGroup.findUnique).not.toHaveBeenCalled()
  })

  it("restores the historical roster when the run owner opens a legacy group report", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-leader", name: "Leader" }])
    mockRun({ participants: [], postProcessing: null })
    ;(mockDb.groupMember.findMany as Mock).mockResolvedValue([
      { joinedAt: new Date("2025-12-01T00:00:00.000Z"), hero: { id: "hero-leader", name: "Leader" } },
      { joinedAt: new Date("2025-12-15T00:00:00.000Z"), hero: { id: "hero-member", name: "Former member" } },
    ])

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.participants).toEqual([
      { heroId: "hero-leader", name: "Leader" },
      { heroId: "hero-member", name: "Former member" },
    ])
    expect(data.groupRun).toBe(true)
    expect(data.totalHeroes).toBe(2)
    expect(mockDb.groupMember.findMany).toHaveBeenCalled()
  })

  it("restores access for a former legacy group member from the persisted settlement roster", async () => {
    ;(mockDb.hero.findMany as Mock)
      .mockResolvedValueOnce([{ id: "hero-member", name: "Former member" }])
      .mockResolvedValueOnce([
        { id: "hero-leader", name: "Leader" },
        { id: "hero-member", name: "Former member" },
      ])
    mockRun({
      participants: [],
      postProcessing: { payload: {
        heroIds: ["hero-leader", "hero-member"],
        result: {
          epGained: 100,
          goldGained: 50,
          fameGained: 12,
          heroesFinalState: [{ id: "hero-leader" }, { id: "hero-member" }],
        },
        levelUps: [],
      } },
    })
    ;(mockDb.groupMember.findMany as Mock).mockResolvedValue([])

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.participants).toEqual([
      { heroId: "hero-leader", name: "Leader" },
      { heroId: "hero-member", name: "Former member" },
    ])
    expect(data.participantRewards).toEqual([
      { heroId: "hero-leader", name: "Leader", rewards: { epGained: 50, goldGained: 25, fameGained: 6 } },
      { heroId: "hero-member", name: "Former member", rewards: { epGained: 50, goldGained: 25, fameGained: 6 } },
    ])
    expect(mockDb.groupMember.findMany).not.toHaveBeenCalled()
    expect(mockDb.clanGroup.findUnique).not.toHaveBeenCalled()
  })

  it("reconstructs individual rewards for legacy group participants from the durable payload", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "hero-member", name: "Former member" }])
    mockRun({
      participants: [],
      postProcessing: { payload: { result: {
        epGained: 101,
        goldGained: 51,
        fameGained: 13,
        heroesFinalState: [{ id: "hero-leader" }, { id: "hero-member" }],
      } } },
    })
    ;(mockDb.groupMember.findMany as Mock).mockResolvedValue([
      { joinedAt: new Date("2025-12-01T00:00:00.000Z"), hero: { id: "hero-leader", name: "Leader" } },
      { joinedAt: new Date("2025-12-15T00:00:00.000Z"), hero: { id: "hero-member", name: "Former member" } },
    ])

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.participantRewards).toEqual([
      { heroId: "hero-leader", name: "Leader", rewards: { epGained: 51, goldGained: 26, fameGained: 7 } },
      { heroId: "hero-member", name: "Former member", rewards: { epGained: 50, goldGained: 25, fameGained: 6 } },
    ])
  })

  it("does not grant legacy report access to a member who joined after the expedition", async () => {
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([{ id: "late-member", name: "Late member" }])
    mockRun({ participants: [], postProcessing: null })
    ;(mockDb.groupMember.findMany as Mock).mockResolvedValue([])

    const { GET } = await import("@/app/api/dungeon/report/[id]/route")
    const response = await GET(new NextRequest("http://localhost/api/dungeon/report/run-history"), {
      params: Promise.resolve({ id: RUN_ID }),
    })

    expect(response.status).toBe(403)
    expect(mockDb.groupMember.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { groupId: "group-1", joinedAt: { lte: new Date("2026-01-01T00:00:00.000Z") } },
    }))
    expect(mockDb.clanGroup.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "group-1" },
      include: {
        members: expect.objectContaining({ where: { joinedAt: { lte: new Date("2026-01-01T00:00:00.000Z") } } }),
        groupMembers: expect.objectContaining({ where: { joinedAt: { lte: new Date("2026-01-01T00:00:00.000Z") } } }),
      },
    }))
  })

})
