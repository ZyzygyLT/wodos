import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockDb } from "@/__tests__/setup"

vi.unmock("@/lib/quests/progress")
vi.mock("@/lib/level-up", () => ({
  applyLevelUpInTransaction: vi.fn(async () => ({ leveledUp: false })),
  publishLevelUpEffects: vi.fn(),
}))
vi.mock("@/services/faction.service", () => ({
  adjustRepInTransaction: vi.fn(async () => null),
  publishFactionRepEffects: vi.fn(() => Promise.resolve()),
}))
vi.mock("@/lib/analytics/events", () => ({ trackQuestCompleted: vi.fn() }))
vi.mock("@/lib/logger", () => ({ default: { error: vi.fn() } }))

const { updateQuestProgress, completeQuestManually } = await import("@/lib/quests/progress")
const { sendNotificationPush } = await import("@/lib/notifications/emitter")

describe("quest completion notification durability", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.heroQuest.findMany.mockResolvedValue([{
      id: "hero-quest-1",
      status: "active",
      progress: { objective: 0 },
      quest: {
        id: "quest-1",
        name: "The Crypt",
        type: "main",
        objectives: [{ id: "objective", type: "dungeon_complete", required: 1 }],
        rewards: { ep: 10, gold: 5 },
        chainNext: null,
      },
    }])
    mockDb.heroQuest.findUnique.mockResolvedValue({
      id: "hero-quest-1",
      status: "active",
      progress: { objective: 0 },
      quest: {
        id: "quest-1",
        name: "The Crypt",
        type: "main",
        objectives: [{ id: "objective", type: "dungeon_complete", required: 1 }],
        rewards: { ep: 10, gold: 5 },
        chainNext: null,
      },
    })
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })
    mockDb.hero.update.mockResolvedValue({})
    mockDb.hero.findFirst.mockResolvedValue({ userId: "user-1" })
    mockDb.dungeonRunRewardGrant.create.mockResolvedValue({})
    mockDb.notification.create.mockResolvedValue({})
    mockDb.$queryRaw.mockResolvedValue([])
  })

  it("persists the in-app notification in the same transaction as quest rewards", async () => {
    await updateQuestProgress("hero-1", {
      type: "dungeon_complete",
      dungeonSlug: "crypt",
      sourceRunId: "run-quest-notice",
    })

    expect(mockDb.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        heroId: "hero-1",
        type: "quest_complete",
        title: "¡Quest completada!",
        body: "The Crypt — +10 EP, +5 oro",
        dedupeKey: expect.stringMatching(/^quest_complete:hero-quest-1:/),
      }),
    })
    expect(sendNotificationPush).toHaveBeenCalledWith(expect.objectContaining({
      heroId: "hero-1",
      title: "¡Quest completada!",
      body: "The Crypt — +10 EP, +5 oro",
    }))
  })
  it("increments a dungeon-complete objective once even when the run defeated multiple enemies", async () => {
    mockDb.heroQuest.findMany.mockResolvedValue([{
      id: "hero-quest-1",
      status: "active",
      progress: { objective: 0 },
      quest: {
        id: "quest-1",
        name: "The Crypt",
        type: "main",
        objectives: [{ id: "objective", type: "dungeon_complete", required: 10 }],
        rewards: { ep: 10, gold: 5 },
        chainNext: null,
      },
    }])
    mockDb.heroQuest.findUnique.mockResolvedValue({
      id: "hero-quest-1",
      status: "active",
      progress: { objective: 0 },
      quest: {
        id: "quest-1",
        name: "The Crypt",
        type: "main",
        objectives: [{ id: "objective", type: "dungeon_complete", required: 10 }],
        rewards: { ep: 10, gold: 5 },
        chainNext: null,
      },
    })

    await updateQuestProgress("hero-1", {
      type: "dungeon_complete",
      dungeonSlug: "crypt",
      kills: 7,
      sourceRunId: "run-seven-kills",
    })

    expect(mockDb.heroQuest.update).toHaveBeenCalledWith({
      where: { id: "hero-quest-1" },
      data: { progress: { objective: 1 } },
    })
    expect(mockDb.notification.create).not.toHaveBeenCalled()
  })

  it("persists a notification when a quest is completed manually", async () => {
    mockDb.heroQuest.findUnique
      .mockResolvedValueOnce({ id: "hero-quest-1" })
      .mockResolvedValueOnce({
        id: "hero-quest-1",
        status: "active",
        progress: { objective: 1 },
        quest: {
          id: "quest-1",
          name: "The Crypt",
          type: "main",
          objectives: [{ id: "objective", type: "dungeon_complete", required: 1 }],
          rewards: { ep: 10, gold: 5 },
          chainNext: null,
        },
      })

    await completeQuestManually("hero-1", "quest-1")

    expect(mockDb.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        heroId: "hero-1",
        type: "quest_complete",
        title: "¡Quest completada!",
        dedupeKey: expect.stringMatching(/^quest_complete:hero-quest-1:/),
      }),
    })
    expect(sendNotificationPush).toHaveBeenCalledWith(expect.objectContaining({
      heroId: "hero-1",
      title: "¡Quest completada!",
    }))
  })

  it("uses a distinct completion identity when a repeatable quest is completed twice in the same millisecond", async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-12-08T12:00:00.000Z"))
      await updateQuestProgress("hero-1", {
        type: "dungeon_complete",
        dungeonSlug: "crypt",
        sourceRunId: "run-repeat-1",
      })
      await updateQuestProgress("hero-1", {
        type: "dungeon_complete",
        dungeonSlug: "crypt",
        sourceRunId: "run-repeat-2",
      })

      const keys = mockDb.notification.create.mock.calls.map(
        ([input]) => input.data.dedupeKey as string,
      )
      expect(keys).toHaveLength(2)
      expect(keys[0]).not.toBe(keys[1])
      expect(keys.every(key => /^quest_complete:hero-quest-1:[0-9a-f-]{36}$/.test(key))).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

})
