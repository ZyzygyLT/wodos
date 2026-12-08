import { beforeEach, describe, expect, it, vi } from "vitest"
import db from "@/lib/db"
import { sendNotificationPush } from "@/lib/notifications/emitter"
import { adjustRepInTransaction, publishFactionRepEffects, type FactionRepUpdateResult } from "@/services/faction.service"

type MockMethod = ReturnType<typeof vi.fn>
const mockDb = db as unknown as {
  faction: { findUnique: MockMethod }
  heroFactionRep: { upsert: MockMethod; update: MockMethod }
  factionRepGrant: { create: MockMethod }
  notification: { create: MockMethod }
}
Object.assign(mockDb, {
  faction: { findUnique: vi.fn() },
  heroFactionRep: { upsert: vi.fn(), update: vi.fn() },
  factionRepGrant: { create: vi.fn() },
})

describe("faction title notification durability", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockDb.faction.findUnique
      .mockResolvedValueOnce({ id: 1 })
      .mockResolvedValueOnce({ name: "Guardia" })
    mockDb.heroFactionRep.upsert.mockResolvedValue({ heroId: "hero-1", factionId: 1, rep: 20, title: null })
    mockDb.heroFactionRep.update.mockResolvedValue({})
    mockDb.factionRepGrant.create.mockResolvedValue({})
    mockDb.notification.create.mockResolvedValue({})
  })

  it("persists the title notice in the reputation transaction", async () => {
    const result = await adjustRepInTransaction(
      mockDb as never, "hero-1", 1, 20,
      { sourceType: "dungeon_run", sourceId: "run-1" },
    )

    expect(result?.newTitle).toBe("Simpatizante")
    expect(mockDb.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        heroId: "hero-1",
        type: "faction",
        title: "¡Nuevo título de facción!",
        body: 'Ahora sos "Simpatizante" en la facción Guardia.',
        dedupeKey: "faction_title:hero-1:1:Simpatizante",
      }),
    })
    expect(mockDb.notification.create.mock.invocationCallOrder[0])
      .toBeGreaterThan(mockDb.heroFactionRep.update.mock.invocationCallOrder[0])
  })

  it("sends push without creating a second in-app notification", async () => {
    await publishFactionRepEffects("hero-1", 1, {
      rep: { heroId: "hero-1", factionId: 1, rep: 20, title: "Simpatizante" } as unknown as FactionRepUpdateResult["rep"],
      newTitle: "Simpatizante",
      factionName: "Guardia",
    })

    expect(sendNotificationPush).toHaveBeenCalledWith(expect.objectContaining({
      heroId: "hero-1",
      title: "¡Nuevo título de facción!",
    }))
    expect(mockDb.notification.create).not.toHaveBeenCalled()
  })
})
