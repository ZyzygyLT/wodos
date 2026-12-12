import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

const params = { params: Promise.resolve({ id: "group-1" }) }

describe("independent group membership serialization", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1" })
    ;(mockDb.$queryRaw as Mock).mockResolvedValue([{ id: "group-1" }])
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1", clanId: null, leaderId: "hero-1",
    })
    ;(mockDb.groupMember.findUnique as Mock).mockResolvedValue({
      id: "membership-1", groupId: "group-1", heroId: "hero-1", role: "member",
    })
  })

  it("locks the group and leaving hero before rechecking and deleting membership", async () => {
    const { POST } = await import("@/app/api/groups/[id]/leave/route")
    const response = await POST(new Request("http://localhost") as never, params)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupMember.findUnique).toHaveBeenCalledWith({
      where: { groupId_heroId: { groupId: "group-1", heroId: "hero-1" } },
    })
    expect(mockDb.groupMember.delete).toHaveBeenCalledWith({ where: { id: "membership-1" } })
  })

  it("rechecks the leaving hero's current role after acquiring the lock", async () => {
    ;(mockDb.groupMember.findUnique as Mock).mockResolvedValue({
      id: "membership-1", groupId: "group-1", heroId: "hero-1", role: "leader",
    })
    const { POST } = await import("@/app/api/groups/[id]/leave/route")
    const response = await POST(new Request("http://localhost") as never, params)

    expect(response.status).toBe(400)
    expect(mockDb.groupMember.delete).not.toHaveBeenCalled()
  })

  it("locks the group and target hero before rechecking and deleting a kicked member", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "leader-1" })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1", clanId: null, leaderId: "leader-1",
    })
    ;(mockDb.groupMember.findUnique as Mock).mockResolvedValue({
      id: "membership-2", groupId: "group-1", heroId: "hero-2", role: "member",
    })
    const { POST } = await import("@/app/api/groups/[id]/kick/route")
    const response = await POST(new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroId: "hero-2" }),
    }) as never, params)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupMember.findUnique).toHaveBeenCalledWith({
      where: { groupId_heroId: { groupId: "group-1", heroId: "hero-2" } },
    })
    expect(mockDb.groupMember.delete).toHaveBeenCalledWith({ where: { id: "membership-2" } })
  })

  it("rechecks leadership under the group lock before kicking", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "former-leader" })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1", clanId: null, leaderId: "new-leader",
    })
    const { POST } = await import("@/app/api/groups/[id]/kick/route")
    const response = await POST(new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroId: "hero-2" }),
    }) as never, params)

    expect(response.status).toBe(403)
    expect(mockDb.groupMember.delete).not.toHaveBeenCalled()
  })

  it("serializes independent-group leadership transfer and rechecks both memberships", async () => {
    ;(mockDb.groupMember.findUnique as Mock)
      .mockResolvedValueOnce({ id: "leader-membership", groupId: "group-1", heroId: "hero-1", role: "leader" })
      .mockResolvedValueOnce({ id: "target-membership", groupId: "group-1", heroId: "hero-2", role: "member" })
    ;(mockDb.groupMember.updateMany as Mock).mockResolvedValue({ count: 1 })
    ;(mockDb.clanGroup.updateMany as Mock).mockResolvedValue({ count: 1 })

    const { POST } = await import("@/app/api/groups/[id]/transfer/route")
    const response = await POST(new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroId: "hero-2" }),
    }) as never, params)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(3)
    expect(mockDb.groupMember.updateMany).toHaveBeenNthCalledWith(1, {
      where: { groupId: "group-1", heroId: "hero-2", role: "member" },
      data: { role: "leader" },
    })
    expect(mockDb.groupMember.updateMany).toHaveBeenNthCalledWith(2, {
      where: { groupId: "group-1", heroId: "hero-1", role: "leader" },
      data: { role: "member" },
    })
    expect(mockDb.clanGroup.updateMany).toHaveBeenCalledWith({
      where: { id: "group-1", clanId: null, leaderId: "hero-1" },
      data: { leaderId: "hero-2" },
    })
  })

  it("rejects a former independent-group leader after acquiring the group lock", async () => {
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1", clanId: null, leaderId: "new-leader",
    })
    const { POST } = await import("@/app/api/groups/[id]/transfer/route")
    const response = await POST(new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroId: "hero-2" }),
    }) as never, params)

    expect(response.status).toBe(403)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(3)
    expect(mockDb.groupMember.updateMany).not.toHaveBeenCalled()
    expect(mockDb.clanGroup.updateMany).not.toHaveBeenCalled()
  })

  it("locks the group and leader before rechecking and deleting an independent group", async () => {
    ;(mockDb.groupMember.findUnique as Mock).mockResolvedValue({
      id: "leader-membership", groupId: "group-1", heroId: "hero-1", role: "leader",
    })
    ;(mockDb.clanGroup.deleteMany as Mock).mockResolvedValue({ count: 1 })

    const { DELETE } = await import("@/app/api/groups/[id]/route")
    const response = await DELETE(new Request("http://localhost", { method: "DELETE" }) as never, params)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupMember.findUnique).toHaveBeenCalledWith({
      where: { groupId_heroId: { groupId: "group-1", heroId: "hero-1" } },
    })
    expect(mockDb.clanGroup.deleteMany).toHaveBeenCalledWith({
      where: { id: "group-1", clanId: null, leaderId: "hero-1" },
    })
  })

  it("rejects a former leader under lock without deleting the independent group", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "former-leader" })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1", clanId: null, leaderId: "new-leader",
    })

    const { DELETE } = await import("@/app/api/groups/[id]/route")
    const response = await DELETE(new Request("http://localhost", { method: "DELETE" }) as never, params)

    expect(response.status).toBe(403)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.clanGroup.deleteMany).not.toHaveBeenCalled()
  })
})
