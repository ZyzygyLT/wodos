import { beforeEach, describe, expect, it, vi } from "vitest"

const { mockDb } = vi.hoisted(() => ({
  mockDb: {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    hero: { findUnique: vi.fn(), update: vi.fn() },
    adventure: { findUnique: vi.fn() },
    heroAdventure: { findMany: vi.fn(), create: vi.fn() },
    dungeonRun: { findFirst: vi.fn() },
  },
}))

vi.mock("@/lib/db", () => ({ default: mockDb }))

import { startAdventure } from "@/services/adventure.service"

describe("startAdventure expedition reservation guard", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.$transaction.mockImplementation(async callback => callback(mockDb))
    mockDb.$queryRaw.mockResolvedValue([])
    mockDb.hero.findUnique.mockResolvedValue({
      id: "hero-member",
      level: 1,
      adventureEnergy: 5,
      adventureEnergyMax: 5,
      lastEnergyRechargeAt: new Date(),
      gold: 100,
      hpCurrent: 30,
    })
    mockDb.adventure.findUnique.mockResolvedValue({
      id: 3,
      isActive: true,
      levelReq: 1,
      maxLevel: 10,
      energyCost: 1,
      steps: [{ type: "narrative", name: "Entrada", description: "Una puerta." }],
    })
    mockDb.heroAdventure.findMany.mockResolvedValue([])
  })

  it("blocks a group member from starting an adventure while their scheduled dungeon is registered", async () => {
    mockDb.dungeonRun.findFirst.mockResolvedValue({ id: "pending-group-run" })

    await expect(startAdventure("hero-member", 3)).rejects.toThrow(
      "No podés iniciar una aventura mientras participás en una expedición pendiente o en curso",
    )

    expect(mockDb.dungeonRun.findFirst).toHaveBeenCalledWith({
      where: {
        status: { in: ["registered", "running"] },
        OR: [
          { heroId: "hero-member" },
          { participants: { some: { heroId: "hero-member" } } },
        ],
      },
      select: { id: true },
    })
    expect(mockDb.heroAdventure.create).not.toHaveBeenCalled()
  })
})
