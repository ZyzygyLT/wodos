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

  it("includes completed group expeditions for every participant", async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: "run-led-by-someone-else",
      heroId: "hero-leader",
      dungeonId: 7,
      result: "victory",
      levelsCleared: 2,
      epGained: 120,
      goldGained: 45,
      fameGained: 8,
      createdAt: new Date("2026-11-24T12:00:00.000Z"),
      levelReports: [],
      dungeon: { id: 7, name: "Crypt", icon: "🏰", difficulty: 2, difficultyLabel: "Normal" },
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
    }))
    expect(data.summary).toMatchObject({
      totalRuns: 1,
      victories: 1,
      defeats: 0,
      totalEp: 120,
      totalGold: 45,
      totalFame: 8,
      totalLevelsCleared: 2,
    })
    expect(data.dungeonStats).toEqual([expect.objectContaining({
      name: "Crypt",
      runs: 1,
      wins: 1,
      totalEp: 120,
      totalGold: 45,
    })])
  })

  it("returns 401 when unauthenticated", async () => {
    ;(auth as Mock).mockResolvedValue(null)
    const { GET } = await import("@/app/api/hero/stats/route")
    const response = await GET()
    expect(response.status).toBe(401)
  })
})
