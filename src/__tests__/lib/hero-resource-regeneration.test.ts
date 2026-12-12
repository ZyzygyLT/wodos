import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockDb } from "../setup"
import { calculateResourceRegeneration, regenerateHeroResources } from "@/lib/hero-resource-regeneration"

describe("calculateResourceRegeneration", () => {
  const lastRegenerationAt = new Date("2026-12-01T12:00:00.000Z")

  it("regenerates one HP and one MP for each complete idle minute", () => {
    expect(calculateResourceRegeneration({
      hpCurrent: 0,
      mpCurrent: 4,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt,
      now: new Date("2026-12-01T12:03:30.000Z"),
    })).toEqual({
      hpCurrent: 3,
      mpCurrent: 7,
      lastRegenerationAt: new Date("2026-12-01T12:03:00.000Z"),
    })
  })

  it("never exceeds effective resource maxima", () => {
    expect(calculateResourceRegeneration({
      hpCurrent: 99,
      mpCurrent: 39,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt,
      now: new Date("2026-12-01T12:10:00.000Z"),
    })).toEqual({
      hpCurrent: 100,
      mpCurrent: 40,
      lastRegenerationAt: new Date("2026-12-01T12:10:00.000Z"),
    })
  })

  it("does not regenerate when less than a full minute has elapsed", () => {
    expect(calculateResourceRegeneration({
      hpCurrent: 0,
      mpCurrent: 0,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt,
      now: new Date("2026-12-01T12:00:59.999Z"),
    })).toEqual({
      hpCurrent: 0,
      mpCurrent: 0,
      lastRegenerationAt,
    })
  })

  it("does not regenerate when the clock moves backwards", () => {
    expect(calculateResourceRegeneration({
      hpCurrent: 10,
      mpCurrent: 5,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt,
      now: new Date("2026-12-01T11:59:00.000Z"),
    })).toEqual({
      hpCurrent: 10,
      mpCurrent: 5,
      lastRegenerationAt,
    })
  })

  it("does not move the regeneration timestamp backwards when resources are full", () => {
    const laterTimestamp = new Date("2026-12-01T12:30:00.000Z")
    expect(calculateResourceRegeneration({
      hpCurrent: 100,
      mpCurrent: 40,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt: laterTimestamp,
      now: new Date("2026-12-01T12:10:00.000Z"),
    })).toEqual({
      hpCurrent: 100,
      mpCurrent: 40,
      lastRegenerationAt: laterTimestamp,
    })
  })
})

describe("regenerateHeroResources activity guards", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.hero.findUnique.mockResolvedValue({
      id: "hero-1",
      dungeonRegisteredId: null,
      hpCurrent: 17,
      mpCurrent: 6,
      lastResourceRegenerationAt: new Date("2026-12-01T12:00:00.000Z"),
    } as never)
    mockDb.dungeonRun.findFirst.mockResolvedValue(null as never)
    mockDb.heroAdventure.findFirst.mockResolvedValue(null as never)
  })

  it("does not regenerate a hero participating in a registered or running dungeon", async () => {
    mockDb.dungeonRun.findFirst.mockResolvedValue({ id: "run-1" } as never)

    await expect(regenerateHeroResources("hero-1", new Date("2026-12-01T12:30:00.000Z")))
      .resolves.toEqual({ hpCurrent: 17, mpCurrent: 6 })

    expect(mockDb.dungeonRun.findFirst).toHaveBeenCalledWith({
      where: {
        OR: [
          { heroId: "hero-1" },
          { participants: { some: { heroId: "hero-1" } } },
        ],
        status: { in: ["registered", "running"] },
      },
      select: { id: true },
    })
    expect(mockDb.hero.update).not.toHaveBeenCalled()
  })

  it("does not regenerate a hero while an adventure is active", async () => {
    mockDb.heroAdventure.findFirst.mockResolvedValue({ id: "adventure-1" } as never)

    await expect(regenerateHeroResources("hero-1", new Date("2026-12-01T12:30:00.000Z")))
      .resolves.toEqual({ hpCurrent: 17, mpCurrent: 6 })

    expect(mockDb.heroAdventure.findFirst).toHaveBeenCalledWith({
      where: { heroId: "hero-1", status: "active" },
      select: { id: true },
    })
    expect(mockDb.hero.update).not.toHaveBeenCalled()
  })
})
