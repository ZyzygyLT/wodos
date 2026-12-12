import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  updateQuestProgress: vi.fn(),
  checkAchievements: vi.fn(),
  notify: vi.fn(),
}))

vi.mock("@/lib/quests/progress", () => ({ updateQuestProgress: mocks.updateQuestProgress }))
vi.mock("@/lib/achievements/checker", () => ({ checkAchievements: mocks.checkAchievements }))
vi.mock("@/lib/notifications/emitter", () => ({ notify: mocks.notify }))
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn() } }))

const { publishLevelUpEffectsDurably } = await import("@/lib/level-up")

const levelUp = {
  leveledUp: true,
  levelsGained: 1,
  newLevel: 2,
  newHpMax: 120,
  newMpMax: 50,
  effectiveHpMax: 120,
  effectiveMpMax: 50,
  pointsAwarded: 5,
}

describe("publishLevelUpEffectsDurably", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.updateQuestProgress.mockResolvedValue(undefined)
    mocks.checkAchievements.mockResolvedValue([])
    mocks.notify.mockResolvedValue(undefined)
  })

  it("awaits all level-up effects and uses the expedition id for idempotency", async () => {
    await publishLevelUpEffectsDurably("hero-1", levelUp, "run-1")

    expect(mocks.updateQuestProgress).toHaveBeenCalledWith("hero-1", {
      type: "level",
      sourceRunId: "run-1",
    })
    expect(mocks.checkAchievements).toHaveBeenCalledWith("hero-1", { type: "level" })
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({
      heroId: "hero-1",
      type: "level_up",
      dedupeKey: "level_up:run-1:hero-1",
    }))
  })

  it("attempts every effect and rejects when any effect fails so the outbox can retry", async () => {
    mocks.updateQuestProgress.mockRejectedValueOnce(new Error("quest write failed"))

    await expect(publishLevelUpEffectsDurably("hero-1", levelUp, "run-2"))
      .rejects.toThrow("quest write failed")

    expect(mocks.updateQuestProgress).toHaveBeenCalledTimes(1)
    expect(mocks.checkAchievements).toHaveBeenCalledTimes(1)
    expect(mocks.notify).toHaveBeenCalledTimes(1)
  })

  it("does nothing when no level was gained", async () => {
    await publishLevelUpEffectsDurably("hero-1", { ...levelUp, leveledUp: false }, "run-3")

    expect(mocks.updateQuestProgress).not.toHaveBeenCalled()
    expect(mocks.checkAchievements).not.toHaveBeenCalled()
    expect(mocks.notify).not.toHaveBeenCalled()
  })
})
