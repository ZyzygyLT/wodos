import { beforeEach, describe, expect, it, vi } from "vitest"
import db from "@/lib/db"
import { notify } from "@/lib/notifications/emitter"

const { checkAchievements } = await vi.importActual<typeof import("@/lib/achievements/checker")>(
  "@/lib/achievements/checker",
)

const mocks = {
  heroFindFirst: db.hero.findFirst as ReturnType<typeof vi.fn>,
  achievementFindMany: db.achievement.findMany as ReturnType<typeof vi.fn>,
  heroAchievementFindMany: db.heroAchievement.findMany as ReturnType<typeof vi.fn>,
  heroAchievementUpsert: db.heroAchievement.upsert as ReturnType<typeof vi.fn>,
  notify: notify as ReturnType<typeof vi.fn>,
  dungeonRunCount: db.dungeonRun.count as ReturnType<typeof vi.fn>,
}

describe("checkAchievements notification durability", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.heroFindFirst.mockResolvedValue({
      id: "hero-1",
      userId: "user-1",
      level: 2,
      fame: 0,
      gold: 0,
      arenaWins: 0,
      _count: { items: 0 },
    })
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-1",
      name: "Primer nivel",
      condition: { type: "level", target: 2 },
    }])
    mocks.heroAchievementFindMany.mockResolvedValue([])
    mocks.heroAchievementUpsert.mockResolvedValue({})
    mocks.notify.mockResolvedValue(undefined)
    mocks.dungeonRunCount.mockResolvedValue(3)
  })

  it("persists the idempotent notification before marking the achievement complete", async () => {
    await expect(checkAchievements("hero-1", { type: "level" }))
      .resolves.toEqual(["Primer nivel"])

    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({
      heroId: "hero-1",
      type: "achievement_unlock",
      dedupeKey: "achievement:hero-1:achievement-1",
    }))
    expect(mocks.notify.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.heroAchievementUpsert.mock.invocationCallOrder[0])
    expect(mocks.heroAchievementUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ completed: true }),
    }))
  })

  it("does not mark an achievement complete when notification persistence fails", async () => {
    mocks.notify.mockRejectedValueOnce(new Error("notification write failed"))

    await expect(checkAchievements("hero-1", { type: "level" }))
      .rejects.toThrow("notification write failed")

    expect(mocks.heroAchievementUpsert).not.toHaveBeenCalled()
  })
})
