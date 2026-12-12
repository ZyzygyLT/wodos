import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

describe("POST /api/clan/upgrade", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: {
        role: "leader",
        clan: { id: "clan-1", gold: 5000, upgrades: [] },
      },
    })
  })

  it("does not charge clan gold for shared storage before that feature exists", async () => {
    const { POST } = await import("@/app/api/clan/upgrade/route")
    const response = await POST(new Request("http://localhost/api/clan/upgrade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ upgradeId: "storage" }),
    }) as never)

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: "El almacén compartido todavía no está disponible.",
    })
    expect(mockDb.$transaction).not.toHaveBeenCalled()
    expect(mockDb.clan.update).not.toHaveBeenCalled()
    expect(mockDb.clanUpgrade.create).not.toHaveBeenCalled()
  })
})
