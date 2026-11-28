import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

describe("POST /api/groups/invites/[id]/reject", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1" })
    ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue({
      id: "invite-1",
      heroId: "hero-1",
      status: "pending",
    })
    ;(mockDb.groupInvite.updateMany as Mock).mockResolvedValue({ count: 1 })
  })

  it("rejects a pending invitation with a conditional update", async () => {
    const { POST } = await import("@/app/api/groups/invites/[id]/reject/route")
    const response = await POST({} as never, { params: Promise.resolve({ id: "invite-1" }) })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })
    expect(mockDb.groupInvite.updateMany).toHaveBeenCalledWith({
      where: { id: "invite-1", heroId: "hero-1", status: "pending" },
      data: { status: "rejected" },
    })
  })

  it("returns a conflict if acceptance or another rejection wins the race", async () => {
    ;(mockDb.groupInvite.updateMany as Mock).mockResolvedValue({ count: 0 })

    const { POST } = await import("@/app/api/groups/invites/[id]/reject/route")
    const response = await POST({} as never, { params: Promise.resolve({ id: "invite-1" }) })

    expect(response.status).toBe(409)
    expect(mockDb.groupInvite.updateMany).toHaveBeenCalledWith({
      where: { id: "invite-1", heroId: "hero-1", status: "pending" },
      data: { status: "rejected" },
    })
  })

  it("does not reject an invitation owned by another hero", async () => {
    ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue({
      id: "invite-1",
      heroId: "other-hero",
      status: "pending",
    })

    const { POST } = await import("@/app/api/groups/invites/[id]/reject/route")
    const response = await POST({} as never, { params: Promise.resolve({ id: "invite-1" }) })

    expect(response.status).toBe(403)
    expect(mockDb.groupInvite.updateMany).not.toHaveBeenCalled()
  })
})
