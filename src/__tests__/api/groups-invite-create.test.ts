import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

describe("POST /api/groups/[id]/invite", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1" })
    ;(mockDb.$queryRaw as Mock).mockResolvedValue([{ id: "group-1" }])
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      name: "Exploradores",
      leaderId: "hero-1",
      clanId: null,
      groupMembers: [],
      _count: { groupMembers: 1 },
    })
    ;(mockDb.groupMember.findUnique as Mock).mockResolvedValue({
      id: "leader-membership", groupId: "group-1", heroId: "hero-1", role: "leader",
    })
    ;(mockDb.hero.findFirst as Mock).mockResolvedValue({ id: "hero-2" })
    ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue(null)
    ;(mockDb.groupInvite.upsert as Mock).mockResolvedValue({ id: "invite-1" })
    ;(mockDb.notification.create as Mock).mockResolvedValue({ id: "notification-1" })
  })

  const request = (body: unknown) => ({ json: vi.fn().mockResolvedValue(body) }) as never
  const params = { params: Promise.resolve({ id: "group-1" }) }

  it("returns 400 for malformed JSON without looking up a target", async () => {
    const { POST } = await import("@/app/api/groups/[id]/invite/route")
    const req = { json: vi.fn().mockRejectedValue(new SyntaxError("invalid JSON")) } as never
    const response = await POST(req, params)

    expect(response.status).toBe(400)
    expect(mockDb.hero.findFirst).not.toHaveBeenCalled()
    expect(mockDb.groupInvite.upsert).not.toHaveBeenCalled()
  })

  it("rejects missing or whitespace-only target names", async () => {
    const { POST } = await import("@/app/api/groups/[id]/invite/route")
    const response = await POST(request({ targetName: "   " }), params)

    expect(response.status).toBe(400)
    expect(mockDb.hero.findFirst).not.toHaveBeenCalled()
  })

  it("locks and rechecks the group leader before creating an invitation", async () => {
    const { POST } = await import("@/app/api/groups/[id]/invite/route")
    const response = await POST(request({ targetName: "  Hero Two  " }), params)

    expect(response.status).toBe(201)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupMember.findUnique).toHaveBeenCalledWith({
      where: { groupId_heroId: { groupId: "group-1", heroId: "hero-1" } },
    })
    expect(mockDb.hero.findFirst).toHaveBeenCalledWith({
      where: { name: { equals: "Hero Two", mode: "insensitive" } },
    })
    expect(mockDb.groupInvite.upsert).toHaveBeenCalledWith({
      where: { groupId_heroId: { groupId: "group-1", heroId: "hero-2" } },
      update: { status: "pending" },
      create: { groupId: "group-1", heroId: "hero-2", status: "pending" },
    })
  })

  it("rejects a former leader after acquiring the group lock", async () => {
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1", name: "Exploradores", leaderId: "new-leader", clanId: null,
      groupMembers: [], _count: { groupMembers: 1 },
    })
    const { POST } = await import("@/app/api/groups/[id]/invite/route")
    const response = await POST(request({ targetName: "Hero Two" }), params)

    expect(response.status).toBe(403)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupInvite.upsert).not.toHaveBeenCalled()
    expect(mockDb.notification.create).not.toHaveBeenCalled()
  })
})
