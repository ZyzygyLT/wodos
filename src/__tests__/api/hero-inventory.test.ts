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
})
