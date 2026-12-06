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

describe("PUT /api/hero/inventory", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1" })
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue(null)
  })

  it("locks the hero and rejects equipment changes during an active expedition", async () => {
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue({ id: "run-1" })

    const { PUT } = await import("@/app/api/hero/inventory/route")
    const response = await PUT(new NextRequest("http://localhost/api/hero/inventory", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroItemId: "item-1", equipped: true }),
    }))
    const data = await response.json()

    expect(response.status).toBe(409)
    expect(data.error).toContain("expedición activa")
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1)
    expect(mockDb.dungeonRun.findFirst).toHaveBeenCalledWith({
      where: {
        status: { in: ["registered", "running"] },
        OR: [
          { heroId: "hero-1" },
          { participants: { some: { heroId: "hero-1" } } },
        ],
      },
      select: { id: true },
    })
    expect(mockDb.heroItem.findFirst).not.toHaveBeenCalled()
    expect(mockDb.heroItem.update).not.toHaveBeenCalled()
  })

  it("does not grant backpack capacity again when the same backpack is equipped twice", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1", level: 1, inventoryMaxSize: 35, classId: 1, raceId: 1,
      attrs: {}, skills: [], class: { name: "Warrior" }, race: { name: "Human" },
    })
    ;(mockDb.heroItem.findFirst as Mock)
      .mockResolvedValueOnce({ id: "item-1" })
      .mockResolvedValueOnce({
        id: "item-1", heroId: "hero-1", equipped: true, slot: "backpack",
        item: { category: "armor", slot: "backpack", levelReq: 1, classReq: [], raceReq: [], attrReq: null, skillReq: [] },
      })

    const { PUT } = await import("@/app/api/hero/inventory/route")
    const response = await PUT(new NextRequest("http://localhost/api/hero/inventory", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroItemId: "item-1", equipped: true }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(mockDb.hero.update).not.toHaveBeenCalled()
    expect(mockDb.heroItem.update).not.toHaveBeenCalled()
  })

  it("preserves the existing capacity bonus when replacing an equipped backpack", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1", level: 1, inventoryMaxSize: 35, classId: 1, raceId: 1,
      attrs: {}, skills: [], class: { name: "Warrior" }, race: { name: "Human" },
    })
    ;(mockDb.heroItem.findFirst as Mock)
      .mockResolvedValueOnce({ id: "item-2" })
      .mockResolvedValueOnce({
        id: "item-2", heroId: "hero-1", equipped: false, slot: null,
        item: { category: "armor", slot: "backpack", levelReq: 1, classReq: [], raceReq: [], attrReq: null, skillReq: [] },
      })
      .mockResolvedValueOnce({ id: "item-1" })
    ;(mockDb.heroItem.findMany as Mock).mockResolvedValue([])

    const { PUT } = await import("@/app/api/hero/inventory/route")
    const response = await PUT(new NextRequest("http://localhost/api/hero/inventory", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroItemId: "item-2", equipped: true }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(mockDb.hero.update).not.toHaveBeenCalled()
    expect(mockDb.heroItem.update).toHaveBeenCalledWith({
      where: { id: "item-2" },
      data: { equipped: true, slot: "backpack" },
    })
  })

})
