import { describe, expect, it, vi } from "vitest"
import type { HeroData, RunResult } from "@/lib/combat-engine/dungeon-runner"
import { mockDb } from "@/__tests__/setup"
import { persistRunResult, processDungeonRunPostProcessing, processPostRun } from "@/services/dungeon-execution.service"

vi.mock("@/lib/craft/material-drops", () => ({ grantMaterialDrops: vi.fn(async () => true) }))
vi.mock("@/services/event.service", () => ({ trackHeroEventProgress: vi.fn(async () => {}) }))
vi.mock("@/services/faction.service", () => ({ adjustRep: vi.fn(async () => ({ rep: 1 })) }))
vi.mock("@/lib/quests/progress", () => ({ updateQuestProgress: vi.fn(async () => {}) }))
vi.mock("@/lib/achievements/checker", () => ({ checkAchievements: vi.fn(async () => {}) }))
vi.mock("@/lib/notifications/emitter", () => ({ notify: vi.fn(async () => {}) }))
vi.mock("@/lib/analytics/events", () => ({ trackDungeonCompleted: vi.fn() }))

describe("dungeon post-processing outbox", () => {
  it("creates the post-run task using the settlement transaction", async () => {
    const create = vi.fn(async () => ({}))
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => [{ id: "event-settlement-1" }, { id: "event-settlement-2" }]) },
      dungeonRun: { updateMany: vi.fn(async () => ({ count: 1 })) },
      hero: {
        update: vi.fn(async () => ({})),
        findFirst: vi.fn(async () => ({
          id: "hero-1", epTotal: 0, level: 1, hpMax: 100, mpMax: 20,
          attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
        })),
      },
      dungeonRunPostProcessing: { create },
    }
    const result = {
      victory: true,
      log: [],
      levelReports: [],
      levelsCleared: 1,
      epGained: 0,
      goldGained: 0,
      fameGained: 0,
      loot: [],
      heroesFinalState: [{ id: "hero-1", hp: 10, mp: 2 }],
      consumedConsumables: [],
    } as unknown as RunResult

    await persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-outbox",
      result,
      heroesData: [{ id: "hero-1" } as HeroData],
      totalHeroes: 1,
      isGroup: false,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      clanMemberRec: null,
    })

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        runId: "run-outbox",
        payload: expect.objectContaining({
          heroIds: ["hero-1"],
          rewardShares: [{ heroId: "hero-1", epGained: 0, goldGained: 0, fameGained: 0 }],
          weeklyEventIds: ["event-settlement-1", "event-settlement-2"],
          clanEventId: "event-settlement-1",
          dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
        }),
      }),
    }))
  })

  it("claims and completes a pending task exactly once", async () => {
    const payload = {
      result: {
        victory: true, log: [], epGained: 0, goldGained: 0, fameGained: 0,
        levelsCleared: 1, loot: [], heroesFinalState: [{ id: "hero-1", hp: 10, mp: 2 }],
      },
      heroIds: ["hero-1"],
      rewardShares: [{ heroId: "hero-1", epGained: 0, goldGained: 0, fameGained: 0 }],
      totalHeroes: 1,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      clanMemberRec: null,
      levelUps: [],
    }
    mockDb.dungeonRunPostProcessing.updateMany.mockResolvedValue({ count: 1 })
    mockDb.dungeonRunPostProcessing.findUnique.mockResolvedValue({
      runId: "run-outbox", payload, attempts: 1,
    })
    mockDb.weeklyEvent.findFirst.mockResolvedValue(null)

    await expect(processDungeonRunPostProcessing("run-outbox")).resolves.toBe(true)

    expect(mockDb.dungeonRunPostProcessing.updateMany).toHaveBeenCalledTimes(2)
    const claimedAt = mockDb.dungeonRunPostProcessing.updateMany.mock.calls[0][0].data.startedAt
    expect(mockDb.dungeonRunPostProcessing.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { runId: "run-outbox", status: "processing", startedAt: claimedAt },
      data: expect.objectContaining({ status: "completed" }),
    }))
  })

  it("only marks a failed task when the worker still owns its lease", async () => {
    mockDb.dungeonRunPostProcessing.updateMany.mockClear()
    mockDb.dungeonRunPostProcessing.findUnique.mockClear()
    mockDb.dungeonRunPostProcessing.updateMany.mockResolvedValue({ count: 1 })
    mockDb.dungeonRunPostProcessing.findUnique.mockResolvedValue({
      runId: "run-stale-worker", payload: {}, attempts: 2,
    })

    await expect(processDungeonRunPostProcessing("run-stale-worker")).rejects.toThrow()

    expect(mockDb.dungeonRunPostProcessing.updateMany).toHaveBeenCalledTimes(2)
    const claimedAt = mockDb.dungeonRunPostProcessing.updateMany.mock.calls[0][0].data.startedAt
    expect(mockDb.dungeonRunPostProcessing.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { runId: "run-stale-worker", status: "processing", startedAt: claimedAt },
      data: expect.objectContaining({ status: "failed" }),
    }))
  })

  it("reuses settlement event IDs for personal and clan progress on retries", async () => {
    const { trackHeroEventProgress } = await import("@/services/event.service")
    vi.mocked(trackHeroEventProgress).mockClear()
    mockDb.weeklyEvent.findFirst.mockClear()
    mockDb.clanEventParticipation.upsert.mockClear()

    await processPostRun({
      result: {
        victory: false,
        log: [{ type: "death", targetId: "enemy-1", message: "Enemy defeated" }],
        epGained: 0,
        goldGained: 0,
        fameGained: 0,
        levelsCleared: 0,
        loot: [],
        heroesFinalState: [{ id: "hero-1", hp: 80, mp: 10 }],
      } as unknown as RunResult,
      heroesData: [{ id: "hero-1" } as HeroData],
      weeklyEventIds: ["settlement-event"],
      clanEventId: "settlement-event",
      totalHeroes: 1,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      runId: "run-settlement-event",
      levelUps: [],
      clanMemberRec: { clanId: "clan-1", clan: { upgrades: [] } },
    })

    expect(trackHeroEventProgress).toHaveBeenCalledWith(
      "hero-1", "invasion", 1, "run-settlement-event", ["settlement-event"],
    )
    expect(mockDb.weeklyEvent.findFirst).not.toHaveBeenCalled()
    expect(mockDb.clanEventParticipation.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { clanId_eventId: { clanId: "clan-1", eventId: "settlement-event" } },
    }))
  })

  it("counts defeated enemies but never fallen heroes as dungeon kills", async () => {
    const { updateQuestProgress } = await import("@/lib/quests/progress")
    const { checkAchievements } = await import("@/lib/achievements/checker")
    vi.mocked(updateQuestProgress).mockClear()
    vi.mocked(checkAchievements).mockClear()

    await processPostRun({
      result: {
        victory: false,
        log: [
          { type: "death", targetId: "hero-1", message: "Hero fallen" },
          { type: "death", targetId: "enemy-1", targetEnemyId: 1, message: "Enemy defeated" },
        ],
        epGained: 0,
        goldGained: 0,
        fameGained: 0,
        levelsCleared: 0,
        loot: [],
        heroesFinalState: [{ id: "hero-1", hp: 0, mp: 0 }],
      } as unknown as RunResult,
      heroesData: [{ id: "hero-1" } as HeroData],
      totalHeroes: 1,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      runId: "run-kill-count",
      levelUps: [],
      clanMemberRec: null,
    })

    expect(updateQuestProgress).toHaveBeenCalledWith("hero-1", expect.objectContaining({
      type: "total_kills",
      kills: 1,
      sourceRunId: "run-kill-count",
    }))
    expect(checkAchievements).toHaveBeenCalledWith("hero-1", {
      type: "enemy_kills",
      sourceRunId: "run-kill-count",
      killsByEnemyId: { "1": 1 },
    })
  })

  it("continues independent optional effects and other heroes when one post-run integration fails", async () => {
    const { grantMaterialDrops } = await import("@/lib/craft/material-drops")
    const { updateQuestProgress } = await import("@/lib/quests/progress")
    const { checkAchievements } = await import("@/lib/achievements/checker")
    const { adjustRep } = await import("@/services/faction.service")
    const { trackHeroEventProgress } = await import("@/services/event.service")
    const { notify } = await import("@/lib/notifications/emitter")

    vi.mocked(grantMaterialDrops).mockClear()
    vi.mocked(grantMaterialDrops).mockRejectedValueOnce(new Error("material store unavailable"))
    vi.mocked(updateQuestProgress).mockClear()
    vi.mocked(checkAchievements).mockClear()
    vi.mocked(adjustRep).mockClear()
    vi.mocked(trackHeroEventProgress).mockClear()
    vi.mocked(notify).mockClear()

    const result = {
      victory: true,
      log: [],
      epGained: 20,
      goldGained: 10,
      fameGained: 2,
      levelsCleared: 1,
      loot: [],
      heroesFinalState: [
        { id: "hero-1", hp: 80, mp: 10 },
        { id: "hero-2", hp: 70, mp: 8 },
      ],
    } as unknown as RunResult

    await expect(processPostRun({
      result,
      heroesData: [{ id: "hero-1" }, { id: "hero-2" }] as HeroData[],
      totalHeroes: 2,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      runId: "run-isolated-effects",
      levelUps: [],
      clanMemberRec: null,
    })).rejects.toThrow("DUNGEON_POST_PROCESSING_PARTIAL_FAILURE")

    expect(grantMaterialDrops).toHaveBeenCalledTimes(2)
    expect(updateQuestProgress).toHaveBeenCalledWith("hero-1", expect.objectContaining({ type: "dungeon_complete" }))
    expect(updateQuestProgress).toHaveBeenCalledWith("hero-2", expect.objectContaining({ type: "dungeon_complete" }))
    expect(checkAchievements).toHaveBeenCalledTimes(2)
    expect(trackHeroEventProgress).toHaveBeenCalledTimes(2)
    expect(adjustRep).toHaveBeenCalledTimes(4)
    expect(notify).toHaveBeenCalledTimes(2)
  })

  it("reuses a stable PostHog event identity when a dungeon task is retried", async () => {
    const { trackDungeonCompleted } = await import("@/lib/analytics/events")
    vi.mocked(trackDungeonCompleted).mockClear()
    const timestamp = "2026-12-08T04:00:00.000Z"
    const runId = "11111111-1111-4111-8111-111111111111"

    await processPostRun({
      result: {
        victory: true,
        log: [],
        epGained: 10,
        goldGained: 5,
        fameGained: 1,
        levelsCleared: 1,
        loot: [],
        heroesFinalState: [{ id: "hero-1", hp: 80, mp: 10 }],
      } as unknown as RunResult,
      heroesData: [{ id: "hero-1" } as HeroData],
      totalHeroes: 1,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      runId,
      analyticsTimestamp: timestamp,
      levelUps: [],
      clanMemberRec: null,
    })
    // A second execution models a retry after another optional effect failed.
    await processPostRun({
      result: {
        victory: true,
        log: [],
        epGained: 10,
        goldGained: 5,
        fameGained: 1,
        levelsCleared: 1,
        loot: [],
        heroesFinalState: [{ id: "hero-1", hp: 80, mp: 10 }],
      } as unknown as RunResult,
      heroesData: [{ id: "hero-1" } as HeroData],
      totalHeroes: 1,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      runId,
      analyticsTimestamp: timestamp,
      levelUps: [],
      clanMemberRec: null,
    })

    expect(trackDungeonCompleted).toHaveBeenCalledTimes(2)
    expect(trackDungeonCompleted).toHaveBeenNthCalledWith(
      1,
      "hero-1",
      expect.objectContaining({ runId, dungeonName: "Test Dungeon" }),
      { uuid: runId, timestamp: new Date(timestamp) },
    )
    expect(trackDungeonCompleted).toHaveBeenNthCalledWith(
      2,
      "hero-1",
      expect.objectContaining({ runId, dungeonName: "Test Dungeon" }),
      { uuid: runId, timestamp: new Date(timestamp) },
    )
  })

  it("uses persisted individual reward shares instead of recalculating them", async () => {
    const { updateQuestProgress } = await import("@/lib/quests/progress")
    vi.mocked(updateQuestProgress).mockClear()

    await processPostRun({
      result: {
        victory: true,
        log: [],
        epGained: 20,
        goldGained: 10,
        fameGained: 2,
        levelsCleared: 1,
        loot: [],
        heroesFinalState: [
          { id: "hero-1", hp: 80, mp: 10 },
          { id: "hero-2", hp: 70, mp: 8 },
        ],
      } as unknown as RunResult,
      heroesData: [{ id: "hero-1" }, { id: "hero-2" }] as HeroData[],
      rewardShares: [
        { heroId: "hero-1", epGained: 3, goldGained: 2, fameGained: 1 },
        { heroId: "hero-2", epGained: 17, goldGained: 8, fameGained: 1 },
      ],
      totalHeroes: 2,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      runId: "run-persisted-shares",
      levelUps: [],
      clanMemberRec: null,
    })

    expect(updateQuestProgress).toHaveBeenCalledWith("hero-1", expect.objectContaining({
      type: "ep_total", value: 3, sourceRunId: "run-persisted-shares",
    }))
    expect(updateQuestProgress).toHaveBeenCalledWith("hero-2", expect.objectContaining({
      type: "ep_total", value: 17, sourceRunId: "run-persisted-shares",
    }))
  })
  it("rejects persisted reward shares whose totals do not match the settlement", async () => {
    const { updateQuestProgress } = await import("@/lib/quests/progress")
    vi.mocked(updateQuestProgress).mockClear()

    await expect(processPostRun({
      result: {
        victory: true,
        log: [],
        epGained: 20,
        goldGained: 10,
        fameGained: 2,
        levelsCleared: 1,
        loot: [],
        heroesFinalState: [
          { id: "hero-1", hp: 80, mp: 10 },
          { id: "hero-2", hp: 70, mp: 8 },
        ],
      } as unknown as RunResult,
      heroesData: [{ id: "hero-1" }, { id: "hero-2" }] as HeroData[],
      rewardShares: [
        { heroId: "hero-1", epGained: 3, goldGained: 2, fameGained: 1 },
        { heroId: "hero-2", epGained: 16, goldGained: 8, fameGained: 1 },
      ],
      totalHeroes: 2,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      runId: "run-invalid-share-total",
      levelUps: [],
      clanMemberRec: null,
    })).rejects.toThrow("DUNGEON_REWARD_SHARES_INVALID")

    expect(updateQuestProgress).not.toHaveBeenCalled()
  })

  it("rejects duplicate participant IDs before processing durable rewards", async () => {
    await expect(processPostRun({
      result: {
        victory: true,
        log: [],
        epGained: 20,
        goldGained: 10,
        fameGained: 2,
        levelsCleared: 1,
        loot: [],
        heroesFinalState: [
          { id: "hero-1", hp: 80, mp: 10 },
          { id: "hero-1", hp: 70, mp: 8 },
        ],
      } as unknown as RunResult,
      heroesData: [{ id: "hero-1" }] as HeroData[],
      totalHeroes: 2,
      dungeon: { id: 1, name: "Test Dungeon", slug: "test-dungeon" },
      runId: "run-duplicate-participants",
      levelUps: [],
      clanMemberRec: null,
    })).rejects.toThrow("DUNGEON_PARTICIPANT_ROSTER_INVALID")
  })

})