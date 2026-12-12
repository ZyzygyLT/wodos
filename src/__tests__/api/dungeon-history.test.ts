import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { mockDb } from "../setup"

describe("GET /api/dungeon/history", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(mockDb.user.findUnique as Mock).mockResolvedValue({ currentHeroId: "hero-member" })
    ;(mockDb.hero.findFirst as Mock).mockResolvedValue({ id: "hero-member" })
  })

  it("returns the participant's settled share rather than the group total", async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: "run-led-by-someone-else",
      heroId: "hero-leader",
      groupId: "group-1",
      status: "done",
      result: "victory",
      levelsCleared: 3,
      epGained: 240,
      goldGained: 90,
      fameGained: 11,
      createdAt: new Date("2026-11-24T12:00:00.000Z"),
      dungeon: { name: "Crypt", icon: "🏰" },
      participants: [{ heroId: "hero-leader" }, { heroId: "hero-member" }],
      postProcessing: { payload: { result: {
        epGained: 240, goldGained: 90, fameGained: 11,
        heroesFinalState: [{ id: "hero-leader" }, { id: "hero-member" }],
      } } },
    }])

    const { GET } = await import("@/app/api/dungeon/history/route")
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
    expect(data).toEqual([expect.objectContaining({
      id: "run-led-by-someone-else",
      dungeonName: "Crypt",
      result: "victory",
      epGained: 120,
      goldGained: 45,
      fameGained: 5,
    })])
  })

  it("labels a failed run without a combat result as an execution failure", async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: "execution-failure",
      heroId: "hero-member",
      groupId: null,
      status: "failed",
      result: null,
      levelsCleared: 0,
      epGained: 0,
      goldGained: 0,
      fameGained: 0,
      createdAt: new Date("2026-11-27T12:00:00.000Z"),
      dungeon: { name: "Crypt", icon: "🏰" },
      participants: [],
      postProcessing: null,
    }])

    const { GET } = await import("@/app/api/dungeon/history/route")
    const response = await GET()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data).toEqual([expect.objectContaining({
      id: "execution-failure",
      status: "failed",
      result: "execution_failed",
    })])
  })

  it("preserves an explicit cancellation result in the history", async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: "cancelled-run",
      heroId: "hero-member",
      groupId: null,
      status: "failed",
      result: "cancelled",
      levelsCleared: 0,
      epGained: 0,
      goldGained: 0,
      fameGained: 0,
      createdAt: new Date("2026-11-28T12:00:00.000Z"),
      dungeon: { name: "Crypt", icon: "🏰" },
      participants: [],
      postProcessing: null,
    }])

    const { GET } = await import("@/app/api/dungeon/history/route")
    const response = await GET()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data).toEqual([expect.objectContaining({
      id: "cancelled-run",
      status: "failed",
      result: "cancelled",
    })])
  })

  it("returns 401 when unauthenticated", async () => {
    ;(auth as Mock).mockResolvedValue(null)
    const { GET } = await import("@/app/api/dungeon/history/route")
    const response = await GET()
    expect(response.status).toBe(401)
  })
})
