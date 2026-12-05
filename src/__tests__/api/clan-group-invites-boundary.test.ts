import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

describe("clan group invitation boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1" },
    })
    ;(mockDb.groupInvite.findMany as Mock).mockResolvedValue([])
    ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue({
      id: "invite-1",
      heroId: "hero-1",
      status: "pending",
      group: { clanId: "clan-1" },
    })
    ;(mockDb.groupInvite.updateMany as Mock).mockResolvedValue({ count: 1 })
  })

  it("lists only invitations belonging to the hero's clan", async () => {
    const { GET } = await import("@/app/api/clan/groups/invites/route")
    const response = await GET()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([])
    expect(getActiveHeroByUserId).toHaveBeenCalledWith("user-1", { include: { clanMember: true } })
    expect(mockDb.groupInvite.findMany).toHaveBeenCalledWith({
      where: {
        heroId: "hero-1",
        status: "pending",
        group: { is: { clanId: "clan-1" } },
      },
      include: {
        group: {
          include: {
            clan: { select: { name: true } },
            members: { include: { hero: { select: { name: true } } }, take: 5 },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    })
  })

  it("returns no clan invitations for a hero without clan membership", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1", clanMember: null })
    const { GET } = await import("@/app/api/clan/groups/invites/route")
    const response = await GET()

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([])
    expect(mockDb.groupInvite.findMany).not.toHaveBeenCalled()
  })

  it("rejects an invitation belonging to the hero's own clan", async () => {
    const { POST } = await import("@/app/api/clan/groups/invites/[id]/reject/route")
    const response = await POST({} as never, { params: Promise.resolve({ id: "invite-1" }) })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(mockDb.groupInvite.updateMany).toHaveBeenCalledWith({
      where: { id: "invite-1", heroId: "hero-1", status: "pending" },
      data: { status: "rejected" },
    })
  })

  it("does not let the clan endpoint reject an independent-group invitation", async () => {
    ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue({
      id: "invite-1",
      heroId: "hero-1",
      status: "pending",
      group: { clanId: null },
    })
    const { POST } = await import("@/app/api/clan/groups/invites/[id]/reject/route")
    const response = await POST({} as never, { params: Promise.resolve({ id: "invite-1" }) })

    expect(response.status).toBe(403)
    expect(mockDb.groupInvite.updateMany).not.toHaveBeenCalled()
  })

  it("does not let a clan member reject an invitation from another clan", async () => {
    ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue({
      id: "invite-1",
      heroId: "hero-1",
      status: "pending",
      group: { clanId: "other-clan" },
    })
    const { POST } = await import("@/app/api/clan/groups/invites/[id]/reject/route")
    const response = await POST({} as never, { params: Promise.resolve({ id: "invite-1" }) })

    expect(response.status).toBe(403)
    expect(mockDb.groupInvite.updateMany).not.toHaveBeenCalled()
  })

  it("returns a conflict if another action processes the clan invitation first", async () => {
    ;(mockDb.groupInvite.updateMany as Mock).mockResolvedValue({ count: 0 })
    const { POST } = await import("@/app/api/clan/groups/invites/[id]/reject/route")
    const response = await POST({} as never, { params: Promise.resolve({ id: "invite-1" }) })

    expect(response.status).toBe(409)
  })
})
