import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  updateQuestProgress: vi.fn(),
  checkAchievements: vi.fn(),
  trackHeroEventProgress: vi.fn(),
  adjustRep: vi.fn(),
  grantMaterialDrops: vi.fn(),
  notify: vi.fn(),
  trackDungeonCompleted: vi.fn(),
  splitIntegerReward: vi.fn((value: number) => [value]),
}))

vi.mock("@/lib/db", () => ({ default: {} }))
vi.mock("@/lib/reward-distribution", () => ({ splitIntegerReward: mocks.splitIntegerReward }))
vi.mock("@/lib/level-up", () => ({ applyLevelUpInTransaction: vi.fn(), publishLevelUpEffects: vi.fn() }))
vi.mock("@/lib/craft/material-drops", () => ({ grantMaterialDrops: mocks.grantMaterialDrops }))
vi.mock("@/lib/quests/progress", () => ({ updateQuestProgress: mocks.updateQuestProgress }))
vi.mock("@/lib/achievements/checker", () => ({ checkAchievements: mocks.checkAchievements }))
vi.mock("@/lib/notifications/emitter", () => ({ notify: mocks.notify }))
vi.mock("@/lib/analytics/events", () => ({ trackDungeonCompleted: mocks.trackDungeonCompleted }))
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn() } }))
vi.mock("@/services/event.service", () => ({ trackHeroEventProgress: mocks.trackHeroEventProgress }))
vi.mock("@/services/faction.service", () => ({ adjustRep: mocks.adjustRep }))

import { processPostRun } from "@/services/dungeon-execution.service"

describe("dungeon completion progress", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.splitIntegerReward.mockImplementation((value: number) => [value])
  })

  const makeParams = (victory: boolean) => ({
    result: {
      victory,
      levelsCleared: victory ? 1 : 0,
      epGained: 12,
      goldGained: 4,
      fameGained: 1,
      loot: [],
      heroesFinalState: [{ id: "hero-1", hp: 30, mp: 8 }],
      log: [{ type: "death", targetId: "enemy-1", isBoss: false }],
    } as never,
    heroesData: [{ id: "hero-1" }] as never[],
    totalHeroes: 1,
    dungeon: { id: 1, name: "Crypt", slug: "crypt" },
    runId: "run-1",
    levelUps: [],
  })

  it("does not count a defeat as a completed dungeon for quests, achievements, or dungeon events", async () => {
    await processPostRun(makeParams(false))

    expect(mocks.updateQuestProgress).not.toHaveBeenCalledWith("hero-1", expect.objectContaining({ type: "dungeon_complete" }))
    expect(mocks.checkAchievements).not.toHaveBeenCalled()
    expect(mocks.trackHeroEventProgress).not.toHaveBeenCalledWith("hero-1", "invasion", expect.anything(), "run-1")
    expect(mocks.trackHeroEventProgress).not.toHaveBeenCalledWith("hero-1", "dungeon", 1, "run-1")
    expect(mocks.trackHeroEventProgress).not.toHaveBeenCalledWith("hero-1", "boss", 1, "run-1")
    expect(mocks.updateQuestProgress).toHaveBeenCalledWith("hero-1", expect.objectContaining({ type: "ep_total", value: 12 }))
  })

  it("counts a victory as a completed dungeon", async () => {
    await processPostRun(makeParams(true))

    expect(mocks.updateQuestProgress).toHaveBeenCalledWith("hero-1", expect.objectContaining({ type: "dungeon_complete", dungeonSlug: "crypt" }))
    expect(mocks.updateQuestProgress).toHaveBeenCalledWith("hero-1", expect.objectContaining({ type: "total_kills", dungeonSlug: "crypt", kills: expect.any(Number) }))
    expect(mocks.checkAchievements).toHaveBeenCalledWith("hero-1", { type: "dungeon_complete" })
    expect(mocks.trackHeroEventProgress).toHaveBeenCalledWith("hero-1", "dungeon", 1, "run-1")
    expect(mocks.trackHeroEventProgress).not.toHaveBeenCalledWith("hero-1", "boss", expect.anything(), "run-1")
  })
  it("tracks only bosses actually defeated, including boss kills on a failed run", async () => {
    const params = makeParams(false)
    Object.assign(params.result, {
      log: [
        { type: "death", targetId: "enemy-1", isBoss: false },
        { type: "death", targetId: "enemy-2", isBoss: true },
        { type: "death", targetId: "enemy-3", isBoss: true },
        { type: "death", targetId: "hero-1", isBoss: true },
      ],
    })

    await processPostRun(params)

    expect(mocks.trackHeroEventProgress).toHaveBeenCalledWith("hero-1", "invasion", 3, "run-1")
    expect(mocks.trackHeroEventProgress).toHaveBeenCalledWith("hero-1", "boss", 2, "run-1")
    expect(mocks.trackHeroEventProgress).not.toHaveBeenCalledWith("hero-1", "dungeon", 1, "run-1")
  })
  
})
