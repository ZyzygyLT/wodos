import { beforeEach, describe, expect, it, vi } from "vitest"
import db from "@/lib/db"
import { sendNotificationPush } from "@/lib/notifications/emitter"

const { applyLevelUpInTransaction, publishLevelUpEffects } = vi.hoisted(() => ({
  applyLevelUpInTransaction: vi.fn(),
  publishLevelUpEffects: vi.fn(),
}))

vi.mock("@/lib/level-up", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/level-up")>(),
  applyLevelUpInTransaction,
  publishLevelUpEffects,
}))

const { checkAchievements } = await vi.importActual<typeof import("@/lib/achievements/checker")>(
  "@/lib/achievements/checker",
)

const mocks = {
  transaction: db.$transaction as ReturnType<typeof vi.fn>,
  heroFindFirst: db.hero.findFirst as ReturnType<typeof vi.fn>,
  achievementFindMany: db.achievement.findMany as ReturnType<typeof vi.fn>,
  heroAchievementFindMany: db.heroAchievement.findMany as ReturnType<typeof vi.fn>,
  heroAchievementUpsert: db.heroAchievement.upsert as ReturnType<typeof vi.fn>,
  heroAchievementUpdateMany: db.heroAchievement.updateMany as ReturnType<typeof vi.fn>,
  notificationCreate: db.notification.create as ReturnType<typeof vi.fn>,
  heroUpdate: db.hero.update as ReturnType<typeof vi.fn>,
  itemFindMany: db.item.findMany as ReturnType<typeof vi.fn>,
  heroItemCreateMany: db.heroItem.createMany as ReturnType<typeof vi.fn>,
  dungeonRunCount: db.dungeonRun.count as ReturnType<typeof vi.fn>,
  dungeonRunFindMany: db.dungeonRun.findMany as ReturnType<typeof vi.fn>,
  sendPush: sendNotificationPush as ReturnType<typeof vi.fn>,
}

describe("checkAchievements durable rewards", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.transaction.mockImplementation(async (callback: (tx: typeof db) => unknown) => callback(db))
    mocks.heroFindFirst.mockResolvedValue({
      id: "hero-1",
      level: 2,
      fame: 0,
      gold: 0,
      arenaWins: 0,
      _count: { items: 0 },
    })
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-1",
      slug: "primer-nivel",
      name: "Primer nivel",
      condition: { type: "level", target: 2 },
      rewards: { gold: 100, fame: 5 },
    }])
    mocks.heroAchievementFindMany.mockResolvedValue([])
    mocks.heroAchievementUpsert.mockResolvedValue({})
    mocks.heroAchievementUpdateMany.mockResolvedValue({ count: 1 })
    mocks.notificationCreate.mockResolvedValue({})
    mocks.heroUpdate.mockResolvedValue({})
    mocks.itemFindMany.mockResolvedValue([])
    mocks.heroItemCreateMany.mockResolvedValue({ count: 0 })
    mocks.dungeonRunCount.mockResolvedValue(3)
    mocks.dungeonRunFindMany.mockResolvedValue([])
    applyLevelUpInTransaction.mockResolvedValue({
      leveledUp: false, levelsGained: 0, newLevel: 2, newHpMax: 100, newMpMax: 50,
      effectiveHpMax: 100, effectiveMpMax: 50, pointsAwarded: 0,
    })
  })

  it("claims once and grants currency rewards with the durable notice in one transaction", async () => {
    await expect(checkAchievements("hero-1", { type: "level" }))
      .resolves.toEqual(["Primer nivel"])

    expect(mocks.heroAchievementUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { heroId: "hero-1", achievementId: "achievement-1", completed: false },
      data: expect.objectContaining({ completed: true }),
    }))
    expect(mocks.heroUpdate).toHaveBeenCalledWith({
      where: { id: "hero-1" },
      data: { gold: { increment: 100 }, fame: { increment: 5 } },
    })
    expect(mocks.notificationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        type: "achievement_unlock",
        dedupeKey: "achievement:hero-1:achievement-1",
      }),
    }))
    expect(mocks.sendPush).toHaveBeenCalledWith(expect.objectContaining({
      heroId: "hero-1",
      title: "🏅 ¡Logro desbloqueado!",
    }))
  })

  it("publishes progression effects when achievement EP causes a level-up", async () => {
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-ep",
      slug: "primer-ascenso",
      name: "Primer ascenso",
      condition: { type: "level", target: 2 },
      rewards: { ep: 200 },
    }])
    applyLevelUpInTransaction.mockResolvedValue({
      leveledUp: true, levelsGained: 1, newLevel: 3, newHpMax: 120, newMpMax: 60,
      effectiveHpMax: 120, effectiveMpMax: 60, pointsAwarded: 5,
    })

    await expect(checkAchievements("hero-1", { type: "level" }))
      .resolves.toEqual(["Primer ascenso"])

    expect(applyLevelUpInTransaction).toHaveBeenCalledWith(db, "hero-1")
    expect(publishLevelUpEffects).toHaveBeenCalledWith("hero-1", expect.objectContaining({
      leveledUp: true,
      newLevel: 3,
      pointsAwarded: 5,
    }))
  })

  it("does not grant rewards or notify when another concurrent check claimed it first", async () => {
    mocks.heroAchievementUpdateMany.mockResolvedValueOnce({ count: 0 })

    await expect(checkAchievements("hero-1", { type: "level" })).resolves.toEqual([])

    expect(mocks.heroUpdate).not.toHaveBeenCalled()
    expect(mocks.heroItemCreateMany).not.toHaveBeenCalled()
    expect(mocks.notificationCreate).not.toHaveBeenCalled()
    expect(mocks.sendPush).not.toHaveBeenCalled()
  })

  it("stores partial progress without completing or granting rewards", async () => {
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-1",
      name: "Nivel cinco",
      condition: { type: "level", target: 5 },
      rewards: { gold: 100 },
    }])

    await expect(checkAchievements("hero-1", { type: "level" })).resolves.toEqual([])

    expect(mocks.heroAchievementUpsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        heroId: "hero-1",
        achievementId: "achievement-1",
        progress: { level: 2 },
      }),
      update: { progress: { level: 2 } },
    }))
    expect(mocks.heroAchievementUpdateMany).not.toHaveBeenCalled()
    expect(mocks.heroUpdate).not.toHaveBeenCalled()
  })

  it("grants configured item rewards and fails the transaction if a reward item is missing", async () => {
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-1",
      slug: "recompensa",
      name: "Recompensa",
      condition: { type: "level", target: 2 },
      rewards: { items: ["anillo-poder"] },
    }])
    mocks.itemFindMany.mockResolvedValue([{ id: 42, slug: "anillo-poder" }])

    await checkAchievements("hero-1", { type: "level" })
    expect(mocks.heroItemCreateMany).toHaveBeenCalledWith({
      data: [{ heroId: "hero-1", itemId: 42 }],
    })

    vi.resetAllMocks()
    mocks.transaction.mockImplementation(async (callback: (tx: typeof db) => unknown) => callback(db))
    mocks.heroFindFirst.mockResolvedValue({
      id: "hero-1", level: 2, fame: 0, gold: 0, arenaWins: 0, _count: { items: 0 },
    })
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-2",
      slug: "recompensa-faltante",
      name: "Recompensa",
      condition: { type: "level", target: 2 },
      rewards: { items: ["no-existe"] },
    }])
    mocks.heroAchievementFindMany.mockResolvedValue([])
    mocks.heroAchievementUpsert.mockResolvedValue({})
    mocks.heroAchievementUpdateMany.mockResolvedValue({ count: 1 })
    mocks.itemFindMany.mockResolvedValue([])

    await expect(checkAchievements("hero-1", { type: "level" }))
      .rejects.toThrow("references missing reward items")
    expect(mocks.notificationCreate).not.toHaveBeenCalled()
  })


  it("tracks cumulative enemy kills by canonical ID across completed runs without counting the current run twice", async () => {
    mocks.achievementFindMany.mockResolvedValue([
      {
        id: "achievement-wolves",
        name: "Cazador de Lobos",
        condition: { type: "kill_lobo_hambre", count: 4 },
        rewards: { gold: 50 },
      },
      {
        id: "achievement-dragon",
        name: "Matadragones",
        condition: { type: "kill_enemy", enemyId: 11, count: 1 },
        rewards: { gold: 100 },
      },
    ])
    mocks.dungeonRunFindMany.mockResolvedValue([
      {
        postProcessing: { payload: {
          heroIds: ["hero-1"],
          result: {
            log: [
              { type: "death", targetEnemyId: 1 },
              { type: "death", targetEnemyId: 11 },
            ],
          } },
        },
      },
      {
        postProcessing: { payload: { result: { log: [{ type: "death", targetEnemyId: 1 }] } } },
      },
    ])

    await expect(checkAchievements("hero-1", {
      type: "enemy_kills",
      sourceRunId: "current-run",
      killsByEnemyId: { "1": 1, "11": 0 },
    })).resolves.toEqual(["Matadragones"])

    expect(mocks.dungeonRunFindMany).toHaveBeenCalledWith({
      where: {
        OR: [{ heroId: "hero-1" }, { participants: { some: { heroId: "hero-1" } } }],
        postProcessing: { is: { status: "completed", runId: { not: "current-run" } } },
      },
      select: { postProcessing: { select: { payload: true } } },
    })
    expect(mocks.heroAchievementUpsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { heroId_achievementId: { heroId: "hero-1", achievementId: "achievement-wolves" } },
      update: { progress: { kill_lobo_hambre: 3 } },
    }))
    expect(mocks.heroAchievementUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { heroId: "hero-1", achievementId: "achievement-dragon", completed: false },
    }))
  })

  it("uses completed solo and group dungeon runs for count-based achievements", async () => {
    mocks.achievementFindMany.mockResolvedValue([{
      id: "achievement-dungeons-3",
      name: "Explorador",
      condition: { type: "dungeon_complete", count: 3 },
      rewards: {},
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
  })
})
