import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

describe("GET /api/hero/stats", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-member" })
  })

  it("aggregates the participant's individual rewards for group expeditions", async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: "run-led-by-someone-else",
      heroId: "hero-leader",
      groupId: "group-1",
      dungeonId: 7,
      result: "victory",
      levelsCleared: 2,
      epGained: 120,
      goldGained: 45,
      fameGained: 8,
      createdAt: new Date("2026-11-24T12:00:00.000Z"),
      levelReports: [],
      dungeon: { id: 7, name: "Crypt", icon: "🏰", difficulty: 2, difficultyLabel: "Normal" },
      participants: [{ heroId: "hero-leader" }, { heroId: "hero-member" }],
      postProcessing: { payload: { result: {
        epGained: 120, goldGained: 45, fameGained: 8,
        heroesFinalState: [{ id: "hero-leader" }, { id: "hero-member" }],
      } } },
    }])

    const { GET } = await import("@/app/api/hero/stats/route")
    const response = await GET()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(mockDb.dungeonRun.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        OR: [
          { heroId: "hero-member" },
          { participants: { some: { heroId: "hero-member" } } },
        ],
        status: { in: ["done", "failed"] },
      },
      include: expect.objectContaining({
        postProcessing: { select: { payload: true } },
      }),
    }))
    expect(data.summary).toMatchObject({
      totalRuns: 1,
      victories: 1,
      defeats: 0,
      totalEp: 60,
      totalGold: 22,
      totalFame: 4,
      totalLevelsCleared: 2,
    })
    expect(data.dungeonStats).toEqual([expect.objectContaining({
      name: "Crypt",
      runs: 1,
      wins: 1,
      totalEp: 60,
      totalGold: 22,
    })])
  })

  it("excludes failed executions without a combat result from win-rate denominators", async () => {
    const baseRun = {
      heroId: "hero-member",
      groupId: null,
      dungeonId: 9,
      levelsCleared: 0,
      epGained: 0,
      goldGained: 0,
      fameGained: 0,
      createdAt: new Date("2026-11-26T12:00:00.000Z"),
      dungeon: { id: 9, name: "Ruins", icon: "🏚️", difficulty: 1, difficultyLabel: "Fácil" },
      participants: [],
      postProcessing: null,
      levelReports: [],
    }
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([
      { ...baseRun, id: "victory", status: "done", result: "victory" },
      { ...baseRun, id: "defeat", status: "failed", result: "defeat" },
      { ...baseRun, id: "execution-failure", status: "failed", result: null },
    ])

    const { GET } = await import("@/app/api/hero/stats/route")
    const response = await GET()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.summary).toMatchObject({
      totalRuns: 3,
      combatRuns: 2,
      victories: 1,
      defeats: 1,
      executionFailures: 1,
      winRate: 50,
    })
    expect(data.dungeonStats).toEqual([expect.objectContaining({
      runs: 3,
      combatRuns: 2,
      wins: 1,
      defeats: 1,
      executionFailures: 1,
    })])
  })

  it("attributes group combat statistics only to the active hero", async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: "run-with-two-heroes",
      heroId: "hero-leader",
      groupId: "group-1",
      dungeonId: 7,
      result: "victory",
      levelsCleared: 1,
      epGained: 20,
      goldGained: 10,
      fameGained: 2,
      createdAt: new Date("2026-11-25T12:00:00.000Z"),
      dungeon: { id: 7, name: "Crypt", icon: "🏰", difficulty: 2, difficultyLabel: "Normal" },
      participants: [{ heroId: "hero-leader" }, { heroId: "hero-member" }],
      postProcessing: { payload: { result: {
        epGained: 20, goldGained: 10, fameGained: 2,
        heroesFinalState: [{ id: "hero-leader" }, { id: "hero-member" }],
      } } },
      levelReports: [{
        rounds: [{
          actions: [
            {
              actorId: "hero-member",
              criticalHits: 1,
              healAmount: 4,
              healType: "hp",
              targetResults: [{
                targetId: "enemy-member-kill",
                targetName: "Goblin",
                targetIcon: "👺",
                hpAfter: 0,
                damageBreakdown: [{ type: "physical", value: 5 }],
              }],
            },
            {
              actorId: "hero-leader",
              criticalHits: 3,
              healAmount: 12,
              healType: "hp",
              targetResults: [{
                targetId: "enemy-leader-kill",
                targetName: "Orc",
                targetIcon: "👹",
                hpAfter: 0,
                damageBreakdown: [{ type: "physical", value: 40 }],
              }],
            },
            {
              actorId: "enemy-1",
              targetResults: [{
                targetId: "hero-member",
                resultType: "success",
                damageBreakdown: [{ type: "physical", value: 3 }],
              }],
            },
            {
              actorId: "enemy-2",
              targetResults: [{
                targetId: "hero-leader",
                resultType: "failed",
                defenseEffect: "dodge",
                damageBreakdown: [],
              }],
            },
          ],
        }],
      }],
    }])

    const { GET } = await import("@/app/api/hero/stats/route")
    const response = await GET()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.topEnemies).toEqual([{ name: "Goblin", icon: "👺", count: 1 }])
    expect(data.combatStats).toMatchObject({
      totalDamageDealt: 5,
      totalDamageTaken: 3,
      totalHealingDone: 4,
      totalActions: 1,
      criticalHits: 1,
      dodges: 0,
      blocks: 0,
    })
  })

  it("returns 401 when unauthenticated", async () => {
    ;(auth as Mock).mockResolvedValue(null)
    const { GET } = await import("@/app/api/hero/stats/route")
    const response = await GET()
    expect(response.status).toBe(401)
  })
})
