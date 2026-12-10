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

  it("uses completed solo and group dungeon runs for count-based dungeon achievements", async () => {
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-dungeons-3",
      name: "Explorador",
      condition: { type: "dungeon_complete", count: 3 },
    }])

    await expect(checkAchievements("hero-1", { type: "dungeon_complete" }))
      .resolves.toEqual(["Explorador"])

    expect(mocks.dungeonRunCount).toHaveBeenCalledWith({
      where: {
        status: "done",
        OR: [
          { heroId: "hero-1" },
          { participants: { some: { heroId: "hero-1" } } },
        ],
      },
    })
    expect(mocks.heroAchievementUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        completed: true,
        progress: { dungeon_complete: 3 },
      }),
    }))
  })

  it("supports the seeded count threshold instead of producing an undefined target", async () => {
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-dungeons-5",
      name: "Explorador constante",
      condition: { type: "dungeon_complete", count: 5 },
    }])
    mocks.dungeonRunCount.mockResolvedValue(2)

    await expect(checkAchievements("hero-1", { type: "dungeon_complete" }))
      .resolves.toEqual([])

    expect(mocks.heroAchievementUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        completed: false,
        progress: { dungeon_complete: 2 },
      }),
    }))
  })

})
