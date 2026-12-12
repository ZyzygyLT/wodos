import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

describe("GET /api/groups/invites", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1" })
    ;(mockDb.groupInvite.findMany as Mock).mockResolvedValue([])
  })

  it("lists only pending invitations to independent groups", async () => {
    const { GET } = await import("@/app/api/groups/invites/route")
    const response = await GET()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([])
    expect(mockDb.groupInvite.findMany).toHaveBeenCalledWith({
      where: {
        heroId: "hero-1",
        status: "pending",
        group: { is: { clanId: null } },
      },
      include: {
        group: { select: { id: true, name: true, icon: true, leaderId: true, clan: { select: { name: true } } } },
      },
      orderBy: { createdAt: "desc" },
    })
  })
})
