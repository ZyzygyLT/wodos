import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import type { NextRequest } from "next/server"
import { auth } from "@/auth"
import { getActiveHeroByUserId } from "@/lib/hero-utils"
import { mockDb } from "../setup"

vi.mock("@/lib/hero-utils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

const groupParams = { params: Promise.resolve({ id: "group-1" }) }

function request(body: string): NextRequest {
  return new Request("http://localhost/api/groups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  }) as unknown as NextRequest
}

describe("group mutation request bodies", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1" })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({ id: "group-1", clanId: null, leaderId: "hero-1" })
  })

  it("prevents a hero who already belongs to an independent group from creating another", async () => {
    ;(mockDb.groupMember.findFirst as Mock).mockResolvedValue({ id: "membership-1" })
    const { POST } = await import("@/app/api/groups/route")
    const response = await POST(request(JSON.stringify({ name: "Nuevo grupo" })))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Ya pertenecés a un grupo. Salí primero para crear otro." })
    expect(mockDb.groupMember.findFirst).toHaveBeenCalledWith({ where: { heroId: "hero-1" }, select: { id: true } })
    expect(mockDb.clanGroup.count).not.toHaveBeenCalled()
    expect(mockDb.clanGroup.create).not.toHaveBeenCalled()
    expect(mockDb.groupMember.create).not.toHaveBeenCalled()
    expect(mockDb.$transaction).not.toHaveBeenCalled()
  })

  it("rechecks independent-group membership under a hero lock before creating", async () => {
    ;(mockDb.groupMember.findFirst as Mock)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "membership-from-concurrent-join" })
    const { POST } = await import("@/app/api/groups/route")
    const response = await POST(request(JSON.stringify({ name: "Nuevo grupo" })))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Ya pertenecés a un grupo. Salí primero para crear otro." })
    expect(mockDb.$queryRaw).toHaveBeenCalledOnce()
    expect(mockDb.groupMember.findFirst).toHaveBeenCalledTimes(2)
    expect(mockDb.clanGroup.create).not.toHaveBeenCalled()
    expect(mockDb.groupMember.create).not.toHaveBeenCalled()
  })

  it("prevents independent-group invitations from targeting clan groups", async () => {
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-1",
      groupMembers: [],
      _count: { groupMembers: 1 },
    })
    const { POST } = await import("@/app/api/groups/[id]/invite/route")
    const response = await POST(request(JSON.stringify({ targetName: "Otro héroe" })), groupParams)

    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: "Grupo independiente no encontrado" })
    expect(mockDb.hero.findFirst).not.toHaveBeenCalled()
    expect(mockDb.groupInvite.upsert).not.toHaveBeenCalled()
  })

  const routes = [
    {
      name: "create",
      load: async () => (await import("@/app/api/groups/route")).POST,
      params: undefined,
      blocked: () => {
        expect(mockDb.clanGroup.count).not.toHaveBeenCalled()
        expect(mockDb.clanGroup.create).not.toHaveBeenCalled()
      },
    },
    {
      name: "kick",
      load: async () => (await import("@/app/api/groups/[id]/kick/route")).POST,
      params: groupParams,
      blocked: () => expect(mockDb.groupMember.findUnique).not.toHaveBeenCalled(),
    },
    {
      name: "transfer",
      load: async () => (await import("@/app/api/groups/[id]/transfer/route")).POST,
      params: groupParams,
      blocked: () => expect(mockDb.groupMember.findUnique).not.toHaveBeenCalled(),
    },
  ] as const

  for (const route of routes) {
    describe(route.name, () => {
      it("returns 400 for malformed JSON without performing the mutation", async () => {
        const post = await route.load()
        const response = await post(request("{invalid json"), route.params as never)

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: "JSON inválido" })
        route.blocked()
      })

      it.each(["null", "[]", '"invalid"'])( "rejects non-object JSON body %s", async body => {
        const post = await route.load()
        const response = await post(request(body), route.params as never)

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: "Solicitud inválida" })
        route.blocked()
      })
    })
  }
})
