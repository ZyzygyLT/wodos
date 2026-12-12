import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { NextRequest } from "next/server"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

vi.mock("@/services/event.service", () => ({
  trackHeroEventProgress: vi.fn(() => Promise.resolve()),
}))

vi.mock("@/services/faction.service", () => ({
  adjustRep: vi.fn(() => Promise.resolve()),
}))

describe("POST /api/craft", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      gold: 100,
      materials: [{ materialId: 7, quantity: 3 }],
      items: [],
    })
    ;(mockDb.item.findUnique as Mock).mockResolvedValue({
      id: 12,
      name: "Espada de prueba",
      isCraftable: true,
      recipe: { materials: [{ materialId: 7, quantity: 2 }], goldCost: 25 },
    })
    ;(mockDb.hero.findUnique as Mock).mockResolvedValue({ id: "hero-1", gold: 100 })
    ;(mockDb.heroMaterial.updateMany as Mock).mockResolvedValue({ count: 1 })
    ;(mockDb.hero.updateMany as Mock).mockResolvedValue({ count: 1 })
    ;(mockDb.heroItem.create as Mock).mockResolvedValue({ id: "crafted-1" })
  })

  async function craft() {
    const { POST } = await import("@/app/api/craft/route")
    return POST(new NextRequest("http://localhost/api/craft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId: 12 }),
    }))
  }

  it("revalidates material quantities atomically before charging gold or creating the item", async () => {
    ;(mockDb.heroMaterial.updateMany as Mock).mockResolvedValue({ count: 0 })

    const response = await craft()

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Materiales insuficientes" })
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1)
    expect(mockDb.heroMaterial.updateMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", materialId: 7, quantity: { gte: 2 } },
      data: { quantity: { decrement: 2 } },
    })
    expect(mockDb.hero.updateMany).not.toHaveBeenCalled()
    expect(mockDb.heroItem.create).not.toHaveBeenCalled()
  })

  it("rechecks the current gold balance inside the transaction", async () => {
    ;(mockDb.hero.findUnique as Mock).mockResolvedValue({ id: "hero-1", gold: 0 })

    const response = await craft()

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Oro insuficiente. Necesitás 25💰" })
    expect(mockDb.heroMaterial.updateMany).not.toHaveBeenCalled()
    expect(mockDb.hero.updateMany).not.toHaveBeenCalled()
    expect(mockDb.heroItem.create).not.toHaveBeenCalled()
  })

  it("debits resources and creates the crafted item when the guarded updates succeed", async () => {
    const response = await craft()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, name: "Espada de prueba" })
    expect(mockDb.hero.updateMany).toHaveBeenCalledWith({
      where: { id: "hero-1", gold: { gte: 25 } },
      data: { gold: { decrement: 25 } },
    })
    expect(mockDb.heroItem.create).toHaveBeenCalledWith({
      data: { heroId: "hero-1", itemId: 12, equipped: false },
    })
  })
})
