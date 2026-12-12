import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

const groupParams = { params: Promise.resolve({ groupId: "group-1" }) }
const inviteParams = { params: Promise.resolve({ id: "invite-1" }) }

function request(body: string): Request {
  return new Request("http://localhost/api/clan/groups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  })
}

describe("clan group membership transaction boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1" })
    ;(mockDb.$queryRaw as Mock).mockResolvedValue([])
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "clan-1",
      groupId: null,
    })
    ;(mockDb.clanMember.count as Mock).mockResolvedValue(2)
    ;(mockDb.clanMember.updateMany as Mock).mockResolvedValue({ count: 1 })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      name: "Exploradores",
      leaderId: "hero-2",
    })
    ;(mockDb.clanGroup.create as Mock).mockResolvedValue({ id: "group-2" })
    ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue({
      id: "invite-1",
      heroId: "hero-1",
      groupId: "group-1",
      status: "pending",
      group: { clanId: "clan-1" },
    })
    ;(mockDb.groupInvite.updateMany as Mock).mockResolvedValue({ count: 1 })
  })

  it("serializes invitation acceptance and conditionally claims both records", async () => {
    const { POST } = await import("@/app/api/clan/groups/invites/[id]/accept/route")
    const response = await POST(new Request("http://localhost") as never, inviteParams)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupInvite.updateMany).toHaveBeenCalledWith({
      where: { id: "invite-1", heroId: "hero-1", status: "pending" },
      data: { status: "accepted" },
    })
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", clanId: "clan-1", groupId: null },
      data: { groupId: "group-1", groupRole: "member" },
    })
  })

  it("rejects a second group join after the membership row is re-read under lock", async () => {
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "clan-1",
      groupId: "another-group",
    })
    const { POST } = await import("@/app/api/clan/groups/[groupId]/join/route")
    const response = await POST(new Request("http://localhost") as never, groupParams)

    expect(response.status).toBe(409)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupInvite.updateMany).not.toHaveBeenCalled()
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
  })

  it("serializes the invitation-based join endpoint and enforces the same empty-slot condition", async () => {
    const { POST } = await import("@/app/api/clan/groups/[groupId]/join/route")
    const response = await POST(new Request("http://localhost") as never, groupParams)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupInvite.updateMany).toHaveBeenCalledWith({
      where: { id: "invite-1", heroId: "hero-1", status: "pending" },
      data: { status: "accepted" },
    })
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", clanId: "clan-1", groupId: null },
      data: { groupId: "group-1", groupRole: "member" },
    })
  })

  it("clears membership only if it still points to the group being left", async () => {
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "clan-1",
      groupId: "group-1",
    })
    const { POST } = await import("@/app/api/clan/groups/[groupId]/leave/route")
    const response = await POST(new Request("http://localhost"), groupParams)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1)
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", clanId: "clan-1", groupId: "group-1" },
      data: { groupId: null, groupRole: null },
    })
  })

  it("does not clear a newer group membership when a stale leave request arrives", async () => {
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "clan-1",
      groupId: "another-group",
    })
    const { POST } = await import("@/app/api/clan/groups/[groupId]/leave/route")
    const response = await POST(new Request("http://localhost"), groupParams)

    expect(response.status).toBe(409)
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
  })

  it("locks the clan and hero rows before checking the group limit and creating a group", async () => {
    ;(mockDb.clanGroup.count as Mock).mockResolvedValue(1)
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-2",
      members: [{ heroId: "hero-1" }],
    })
    const { POST } = await import("@/app/api/clan/groups/route")
    const response = await POST(request(JSON.stringify({ name: "Nuevos" })) as never)

    expect(response.status).toBe(201)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.clanGroup.count).toHaveBeenCalledWith({ where: { clanId: "clan-1" } })
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", clanId: "clan-1", groupId: null },
      data: { groupId: "group-2", groupRole: "leader" },
    })
  })

  it("prevents group creation if membership changed before the locked recheck", async () => {
    ;(mockDb.clanMember.findUnique as Mock)
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", groupId: null })
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", groupId: "existing-group" })
    const { POST } = await import("@/app/api/clan/groups/route")
    const response = await POST(request(JSON.stringify({ name: "Nuevos" })) as never)

    expect(response.status).toBe(400)
    expect(mockDb.clanGroup.create).not.toHaveBeenCalled()
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
  })

  it("serializes group kicks and conditionally clears only the target's current membership", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-2",
      clanMember: { clanId: "clan-1" },
    })
    ;(mockDb.clanMember.findUnique as Mock)
      .mockResolvedValueOnce({ heroId: "hero-2", clanId: "clan-1", groupId: "group-1", groupRole: "leader" })
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", groupId: "group-1" })
    const { POST } = await import("@/app/api/clan/groups/[groupId]/kick/route")
    const response = await POST(new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroId: "hero-1" }),
    }) as never, groupParams)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(3)
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", clanId: "clan-1", groupId: "group-1" },
      data: { groupId: null, groupRole: null },
    })
    expect(mockDb.clanMember.update).not.toHaveBeenCalled()
  })

  it("does not kick a hero who has already moved to another group", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-2",
      clanMember: { clanId: "clan-1" },
    })
    ;(mockDb.clanMember.findUnique as Mock)
      .mockResolvedValueOnce({ heroId: "hero-2", clanId: "clan-1", groupId: "group-1", groupRole: "leader" })
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", groupId: "another-group" })
    const { POST } = await import("@/app/api/clan/groups/[groupId]/kick/route")
    const response = await POST(new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroId: "hero-1" }),
    }) as never, groupParams)

    expect(response.status).toBe(404)
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
    expect(mockDb.clanMember.update).not.toHaveBeenCalled()
  })
  it("transfers group leadership atomically after locking and rechecking both members", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1" },
    })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-1",
    })
    ;(mockDb.clanMember.findUnique as Mock)
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", groupId: "group-1", groupRole: "leader" })
      .mockResolvedValueOnce({ heroId: "hero-2", clanId: "clan-1", groupId: "group-1", groupRole: "member" })
    ;(mockDb.clanMember.updateMany as Mock).mockResolvedValue({ count: 1 })
    ;(mockDb.clanGroup.updateMany as Mock).mockResolvedValue({ count: 1 })
    const { POST } = await import("@/app/api/clan/groups/[groupId]/transfer/route")
    const response = await POST(new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroId: "hero-2" }),
    }) as never, groupParams)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(3)
    expect(mockDb.clanMember.updateMany).toHaveBeenNthCalledWith(1, {
      where: { heroId: "hero-2", clanId: "clan-1", groupId: "group-1", groupRole: "member" },
      data: { groupRole: "leader" },
    })
    expect(mockDb.clanMember.updateMany).toHaveBeenNthCalledWith(2, {
      where: { heroId: "hero-1", clanId: "clan-1", groupId: "group-1", groupRole: "leader" },
      data: { groupRole: "member" },
    })
    expect(mockDb.clanGroup.updateMany).toHaveBeenCalledWith({
      where: { id: "group-1", clanId: "clan-1", leaderId: "hero-1" },
      data: { leaderId: "hero-2" },
    })
  })

  it("does not transfer leadership to a hero who has left the group", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1" },
    })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-1",
    })
    ;(mockDb.clanMember.findUnique as Mock)
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", groupId: "group-1", groupRole: "leader" })
      .mockResolvedValueOnce({ heroId: "hero-2", clanId: "clan-1", groupId: "another-group", groupRole: "member" })
    const { POST } = await import("@/app/api/clan/groups/[groupId]/transfer/route")
    const response = await POST(new Request("http://localhost", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ heroId: "hero-2" }),
    }) as never, groupParams)

    expect(response.status).toBe(404)
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
    expect(mockDb.clanGroup.updateMany).not.toHaveBeenCalled()
  })

  it("deletes a clan group atomically and detaches its related records", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-2",
      clanMember: { clanId: "clan-1" },
    })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-2",
    })
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-2",
      clanId: "clan-1",
      groupId: "group-1",
      groupRole: "leader",
    })
    ;(mockDb.clanGroup.deleteMany as Mock).mockResolvedValue({ count: 1 })
    const { DELETE } = await import("@/app/api/clan/groups/[groupId]/route")
    const response = await DELETE(new Request("http://localhost"), groupParams)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupInvite.deleteMany).toHaveBeenCalledWith({ where: { groupId: "group-1" } })
    expect(mockDb.groupMember.deleteMany).toHaveBeenCalledWith({ where: { groupId: "group-1" } })
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { clanId: "clan-1", groupId: "group-1" },
      data: { groupId: null, groupRole: null },
    })
    expect(mockDb.dungeonRun.updateMany).toHaveBeenCalledWith({
      where: { groupId: "group-1" },
      data: { groupId: null },
    })
    expect(mockDb.clanGroup.deleteMany).toHaveBeenCalledWith({
      where: { id: "group-1", clanId: "clan-1", leaderId: "hero-2" },
    })
  })

  it("does not delete a clan group when its leader membership is no longer current", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-2",
      clanMember: { clanId: "clan-1" },
    })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-2",
    })
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-2",
      clanId: "clan-1",
      groupId: null,
      groupRole: null,
    })
    const { DELETE } = await import("@/app/api/clan/groups/[groupId]/route")
    const response = await DELETE(new Request("http://localhost"), groupParams)

    expect(response.status).toBe(403)
    expect(mockDb.groupInvite.deleteMany).not.toHaveBeenCalled()
    expect(mockDb.groupMember.deleteMany).not.toHaveBeenCalled()
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
    expect(mockDb.dungeonRun.updateMany).not.toHaveBeenCalled()
    expect(mockDb.clanGroup.deleteMany).not.toHaveBeenCalled()
  })

})


describe("clan leave group integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1", role: "member", groupId: "group-1" },
    })
    ;(mockDb.$queryRaw as Mock).mockResolvedValue([])
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "clan-1",
      role: "member",
      groupId: "group-1",
      groupRole: "leader",
    })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-1",
    })
    ;(mockDb.clanMember.deleteMany as Mock).mockResolvedValue({ count: 1 })
    ;(mockDb.clanGroup.deleteMany as Mock).mockResolvedValue({ count: 1 })
  })

  it("deletes a member-led group atomically when its leader leaves the clan", async () => {
    const { POST } = await import("@/app/api/clan/leave/route")
    const response = await POST()

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.groupInvite.deleteMany).toHaveBeenCalledWith({ where: { groupId: "group-1" } })
    expect(mockDb.groupMember.deleteMany).toHaveBeenCalledWith({ where: { groupId: "group-1" } })
    expect(mockDb.clanMember.deleteMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", clanId: "clan-1", groupId: "group-1" },
    })
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { clanId: "clan-1", groupId: "group-1" },
      data: { groupId: null, groupRole: null },
    })
    expect(mockDb.dungeonRun.updateMany).toHaveBeenCalledWith({
      where: { groupId: "group-1" },
      data: { groupId: null },
    })
    expect(mockDb.clanGroup.deleteMany).toHaveBeenCalledWith({
      where: { id: "group-1", clanId: "clan-1", leaderId: "hero-1" },
    })
    expect(mockDb.clanMember.delete).not.toHaveBeenCalled()
  })

  it("removes a regular member without deleting the group", async () => {
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1", role: "member", groupId: "group-1" },
    })
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "clan-1",
      role: "member",
      groupId: "group-1",
      groupRole: "member",
    })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-2",
    })
    const { POST } = await import("@/app/api/clan/leave/route")
    const response = await POST()

    expect(response.status).toBe(200)
    expect(mockDb.groupMember.deleteMany).toHaveBeenCalledWith({
      where: { groupId: "group-1", heroId: "hero-1" },
    })
    expect(mockDb.clanGroup.deleteMany).not.toHaveBeenCalled()
    expect(mockDb.clanMember.deleteMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", clanId: "clan-1", groupId: "group-1" },
    })
    expect(mockDb.groupInvite.deleteMany).toHaveBeenCalledWith({
      where: { heroId: "hero-1", group: { clanId: "clan-1" } },
    })
  })

  it("rejects a stale clan leave after the hero's group membership changes", async () => {
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "clan-1",
      role: "member",
      groupId: "group-2",
      groupRole: "member",
    })
    const { POST } = await import("@/app/api/clan/leave/route")
    const response = await POST()

    expect(response.status).toBe(409)
    expect(mockDb.clanMember.deleteMany).not.toHaveBeenCalled()
    expect(mockDb.clanGroup.deleteMany).not.toHaveBeenCalled()
  })
})


describe("clan kick group integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1", role: "officer" },
    })
    ;(mockDb.$queryRaw as Mock).mockResolvedValue([])
    ;(mockDb.clanMember.findUnique as Mock)
      .mockResolvedValueOnce({
        heroId: "hero-2",
        clanId: "clan-1",
        role: "member",
        groupId: "group-1",
        groupRole: "leader",
        hero: { name: "Objetivo" },
      })
      .mockResolvedValueOnce({
        heroId: "hero-1",
        clanId: "clan-1",
        role: "officer",
        groupId: null,
      })
      .mockResolvedValueOnce({
        heroId: "hero-2",
        clanId: "clan-1",
        role: "member",
        groupId: "group-1",
        groupRole: "leader",
        hero: { name: "Objetivo" },
      })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-2",
    })
    ;(mockDb.clanMember.deleteMany as Mock).mockResolvedValue({ count: 1 })
    ;(mockDb.clanGroup.deleteMany as Mock).mockResolvedValue({ count: 1 })
  })

  it("deletes the target's group atomically when an officer kicks its leader", async () => {
    const { POST } = await import("@/app/api/clan/kick/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2" })) as never)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(3)
    expect(mockDb.clanMember.deleteMany).toHaveBeenCalledWith({
      where: { heroId: "hero-2", clanId: "clan-1", groupId: "group-1" },
    })
    expect(mockDb.groupInvite.deleteMany).toHaveBeenCalledWith({ where: { groupId: "group-1" } })
    expect(mockDb.groupMember.deleteMany).toHaveBeenCalledWith({ where: { groupId: "group-1" } })
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { clanId: "clan-1", groupId: "group-1" },
      data: { groupId: null, groupRole: null },
    })
    expect(mockDb.dungeonRun.updateMany).toHaveBeenCalledWith({
      where: { groupId: "group-1" },
      data: { groupId: null },
    })
    expect(mockDb.clanGroup.deleteMany).toHaveBeenCalledWith({
      where: { id: "group-1", clanId: "clan-1", leaderId: "hero-2" },
    })
  })

  it("removes a regular kicked member from their group without deleting it", async () => {
    ;(mockDb.clanMember.findUnique as Mock)
      .mockReset()
      .mockResolvedValueOnce({
        heroId: "hero-2",
        clanId: "clan-1",
        role: "member",
        groupId: "group-1",
        groupRole: "member",
        hero: { name: "Objetivo" },
      })
      .mockResolvedValueOnce({
        heroId: "hero-1",
        clanId: "clan-1",
        role: "officer",
        groupId: null,
      })
      .mockResolvedValueOnce({
        heroId: "hero-2",
        clanId: "clan-1",
        role: "member",
        groupId: "group-1",
        groupRole: "member",
        hero: { name: "Objetivo" },
      })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-3",
    })
    const { POST } = await import("@/app/api/clan/kick/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2" })) as never)

    expect(response.status).toBe(200)
    expect(mockDb.groupMember.deleteMany).toHaveBeenCalledWith({
      where: { groupId: "group-1", heroId: "hero-2" },
    })
    expect(mockDb.clanGroup.deleteMany).not.toHaveBeenCalled()
    expect(mockDb.clanMember.deleteMany).toHaveBeenCalledWith({
      where: { heroId: "hero-2", clanId: "clan-1", groupId: "group-1" },
    })
    expect(mockDb.groupInvite.deleteMany).toHaveBeenCalledWith({
      where: { heroId: "hero-2", group: { clanId: "clan-1" } },
    })
  })

  it("rejects a stale kick if the target moved groups after the initial lookup", async () => {
    ;(mockDb.clanMember.findUnique as Mock)
      .mockReset()
      .mockResolvedValueOnce({
        heroId: "hero-2",
        clanId: "clan-1",
        role: "member",
        groupId: "group-1",
        groupRole: "member",
        hero: { name: "Objetivo" },
      })
      .mockResolvedValueOnce({
        heroId: "hero-1",
        clanId: "clan-1",
        role: "officer",
        groupId: null,
      })
      .mockResolvedValueOnce({
        heroId: "hero-2",
        clanId: "clan-1",
        role: "member",
        groupId: "group-2",
        groupRole: "member",
        hero: { name: "Objetivo" },
      })
    const { POST } = await import("@/app/api/clan/kick/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2" })) as never)

    expect(response.status).toBe(409)
    expect(mockDb.clanMember.deleteMany).not.toHaveBeenCalled()
    expect(mockDb.clanGroup.deleteMany).not.toHaveBeenCalled()
  })
})


describe("clan leadership transfer transaction", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1", role: "leader" },
    })
    ;(mockDb.$queryRaw as Mock).mockResolvedValue([])
    ;(mockDb.clanMember.findUnique as Mock)
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", role: "leader", groupId: "group-1", groupRole: "leader" })
      .mockResolvedValueOnce({ heroId: "hero-2", clanId: "clan-1", role: "officer" })
    ;(mockDb.clanMember.updateMany as Mock).mockResolvedValue({ count: 1 })
  })

  it("locks both memberships and conditionally transfers only clan leadership", async () => {
    const { POST } = await import("@/app/api/clan/transfer/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2" })) as never)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.clanMember.updateMany).toHaveBeenNthCalledWith(1, {
      where: { heroId: "hero-1", clanId: "clan-1", role: "leader" },
      data: { role: "member" },
    })
    expect(mockDb.clanMember.updateMany).toHaveBeenNthCalledWith(2, {
      where: { heroId: "hero-2", clanId: "clan-1", role: "officer" },
      data: { role: "leader" },
    })
    expect(mockDb.clanMember.update).not.toHaveBeenCalled()
  })

  it("rejects a transfer when the actor has already lost clan leadership", async () => {
    ;(mockDb.clanMember.findUnique as Mock)
      .mockReset()
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", role: "member" })
    const { POST } = await import("@/app/api/clan/transfer/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2" })) as never)

    expect(response.status).toBe(403)
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
  })

  it("rejects a target who has left the clan before the locked recheck", async () => {
    ;(mockDb.clanMember.findUnique as Mock)
      .mockReset()
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", role: "leader" })
      .mockResolvedValueOnce({ heroId: "hero-2", clanId: "clan-2", role: "member" })
    const { POST } = await import("@/app/api/clan/transfer/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2" })) as never)

    expect(response.status).toBe(404)
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
  })
})


describe("clan role change transaction", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1", role: "leader" },
    })
    ;(mockDb.$queryRaw as Mock).mockResolvedValue([])
    ;(mockDb.clanMember.findUnique as Mock)
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", role: "leader" })
      .mockResolvedValueOnce({ heroId: "hero-2", clanId: "clan-1", role: "member" })
    ;(mockDb.clanMember.updateMany as Mock).mockResolvedValue({ count: 1 })
  })

  it("locks both memberships in stable order and conditionally updates the target role", async () => {
    const { POST } = await import("@/app/api/clan/role/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2", role: "officer" })) as never)

    expect(response.status).toBe(200)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(2)
    expect(mockDb.clanMember.findUnique).toHaveBeenNthCalledWith(1, { where: { heroId: "hero-1" } })
    expect(mockDb.clanMember.findUnique).toHaveBeenNthCalledWith(2, { where: { heroId: "hero-2" } })
    expect(mockDb.clanMember.updateMany).toHaveBeenCalledWith({
      where: { heroId: "hero-2", clanId: "clan-1", role: "member" },
      data: { role: "officer" },
    })
    expect(mockDb.clanMember.update).not.toHaveBeenCalled()
  })

  it("rejects the role change when the actor lost clan leadership before the locked recheck", async () => {
    ;(mockDb.clanMember.findUnique as Mock)
      .mockReset()
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", role: "member" })
    const { POST } = await import("@/app/api/clan/role/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2", role: "officer" })) as never)

    expect(response.status).toBe(403)
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
  })

  it("rejects a target who left the clan before the locked recheck", async () => {
    ;(mockDb.clanMember.findUnique as Mock)
      .mockReset()
      .mockResolvedValueOnce({ heroId: "hero-1", clanId: "clan-1", role: "leader" })
      .mockResolvedValueOnce({ heroId: "hero-2", clanId: "clan-2", role: "member" })
    const { POST } = await import("@/app/api/clan/role/route")
    const response = await POST(request(JSON.stringify({ heroId: "hero-2", role: "officer" })) as never)

    expect(response.status).toBe(404)
    expect(mockDb.clanMember.updateMany).not.toHaveBeenCalled()
  })
})


describe("clan join capacity transaction", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1", name: "Aventurero" })
    ;(mockDb.$queryRaw as Mock).mockResolvedValue([])
    ;(mockDb.clan.findUnique as Mock).mockResolvedValue({ id: "clan-1", level: 1 })
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue(null)
    ;(mockDb.clanMember.count as Mock).mockResolvedValue(19)
    ;(mockDb.clanMember.create as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "clan-1",
      role: "member",
    })
    ;(mockDb.clanMember.findMany as Mock).mockResolvedValue([])
  })

  it("locks the clan before counting members and creating the new membership", async () => {
    const { POST } = await import("@/app/api/clan/join/route")
    const response = await POST(request(JSON.stringify({ clanId: "clan-1" })) as never)

    expect(response.status).toBe(201)
    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1)
    expect(mockDb.clanMember.count).toHaveBeenCalledWith({ where: { clanId: "clan-1" } })
    expect(mockDb.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mockDb.clanMember.count.mock.invocationCallOrder[0],
    )
    expect(mockDb.clanMember.create).toHaveBeenCalledWith({
      data: { heroId: "hero-1", clanId: "clan-1", role: "member" },
    })
  })

  it("rejects a join when the locked clan has reached its member limit", async () => {
    ;(mockDb.clanMember.count as Mock).mockResolvedValue(20)
    const { POST } = await import("@/app/api/clan/join/route")
    const response = await POST(request(JSON.stringify({ clanId: "clan-1" })) as never)

    expect(response.status).toBe(400)
    expect(mockDb.clanMember.create).not.toHaveBeenCalled()
  })

  it("rejects a hero who already belongs to a clan when checked inside the transaction", async () => {
    ;(mockDb.clanMember.findUnique as Mock).mockResolvedValue({
      heroId: "hero-1",
      clanId: "another-clan",
    })
    const { POST } = await import("@/app/api/clan/join/route")
    const response = await POST(request(JSON.stringify({ clanId: "clan-1" })) as never)

    expect(response.status).toBe(400)
    expect(mockDb.clanMember.create).not.toHaveBeenCalled()
  })
})
