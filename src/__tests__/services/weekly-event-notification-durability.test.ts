import { beforeEach, describe, expect, it, vi } from "vitest"
import db from "@/lib/db"
import { sendNotificationPush } from "@/lib/notifications/emitter"
import { trackHeroEventProgress } from "@/services/event.service"

type MockMethod = ReturnType<typeof vi.fn>
const mockDb = db as unknown as {
  weeklyEvent: { findMany: MockMethod }
  dungeonRunRewardGrant: { create: MockMethod }
  heroEventParticipation: { upsert: MockMethod; findUnique: MockMethod; updateMany: MockMethod }
  $queryRaw: MockMethod
  notification: { create: MockMethod }
}

describe("weekly event completion notification durability", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.weeklyEvent.findMany.mockResolvedValue([{
      id: "event-1",
      name: "Cacería semanal",
      type: "boss_hunt",
    }])
    mockDb.dungeonRunRewardGrant.create.mockResolvedValue({})
    mockDb.heroEventParticipation.upsert.mockResolvedValue({
      heroId: "hero-1",
      eventId: "event-1",
      progress: 0,
      target: 3,
      completed: false,
    })
    mockDb.heroEventParticipation.findUnique.mockResolvedValue({
      heroId: "hero-1",
      eventId: "event-1",
      progress: 0,
      target: 3,
      completed: false,
    })
    mockDb.heroEventParticipation.updateMany.mockResolvedValue({ count: 1 })
    mockDb.notification.create.mockResolvedValue({})
  })

  it("persists the completion notice with the event progress transaction", async () => {
    await trackHeroEventProgress("hero-1", "boss", 3, "run-event-1")

    expect(mockDb.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        heroId: "hero-1",
        type: "event",
        title: "¡Evento completado!",
        body: 'Completaste "Cacería semanal". Reclamá tu recompensa.',
        dedupeKey: "weekly_event_complete:event-1:hero-1",
      }),
    })
    expect(sendNotificationPush).toHaveBeenCalledWith(expect.objectContaining({
      heroId: "hero-1",
      title: "¡Evento completado!",
    }))
    expect(mockDb.heroEventParticipation.updateMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", eventId: "event-1", completed: false },
      data: { progress: 3, completed: true },
    })
    expect(mockDb.notification.create.mock.invocationCallOrder[0])
      .toBeGreaterThan(mockDb.heroEventParticipation.updateMany.mock.invocationCallOrder[0])
  })

  it("uses only event IDs captured when the expedition was settled", async () => {
    await trackHeroEventProgress("hero-1", "boss", 1, "run-event-1", ["event-1", "event-old"])

    expect(mockDb.weeklyEvent.findMany).toHaveBeenCalledWith({
      where: {
        type: { in: ["boss", "boss_hunt", "kill_boss"] },
        id: { in: ["event-1", "event-old"] },
      },
    })
  })

  it("does not look up current events when the settlement snapshot is empty", async () => {
    await trackHeroEventProgress("hero-1", "boss", 1, "run-event-1", [])

    expect(mockDb.weeklyEvent.findMany).not.toHaveBeenCalled()
    expect(mockDb.heroEventParticipation.upsert).not.toHaveBeenCalled()
  })

  it("does not recreate a notice when the source run was already applied", async () => {
    mockDb.dungeonRunRewardGrant.create.mockRejectedValueOnce({ code: "P2002" })

    await trackHeroEventProgress("hero-1", "boss", 3, "run-event-1")

    expect(mockDb.heroEventParticipation.upsert).not.toHaveBeenCalled()
    expect(mockDb.notification.create).not.toHaveBeenCalled()
    expect(sendNotificationPush).not.toHaveBeenCalled()
  })

  it("does not send push when durable notice persistence fails", async () => {
    mockDb.notification.create.mockRejectedValueOnce(new Error("notification write failed"))

    await expect(trackHeroEventProgress("hero-1", "boss", 3, "run-event-1"))
      .rejects.toThrow("notification write failed")

    expect(sendNotificationPush).not.toHaveBeenCalled()
  })
  it("does not increase progress or send another notice after completion", async () => {
    mockDb.heroEventParticipation.findUnique.mockResolvedValue({
      heroId: "hero-1",
      eventId: "event-1",
      progress: 3,
      target: 3,
      completed: true,
    })

    await trackHeroEventProgress("hero-1", "boss", 2, "run-after-completion")

    expect(mockDb.heroEventParticipation.updateMany).not.toHaveBeenCalled()
    expect(mockDb.notification.create).not.toHaveBeenCalled()
    expect(sendNotificationPush).not.toHaveBeenCalled()
  })
})
