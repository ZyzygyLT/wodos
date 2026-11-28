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

const groupParams = { params: Promise.resolve({ groupId: "group-1" }) }

function request(body: string, path = "/api/clan/groups"): NextRequest {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  }) as unknown as NextRequest
}

describe("clan group request validation and access", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1" },
    })
    ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
      id: "group-1",
      clanId: "clan-1",
      leaderId: "hero-1",
    })
  })

  const bodyCases = [
    { label: "malformed JSON", body: "{invalid json", error: "JSON inválido" },
    { label: "null", body: "null", error: "Solicitud inválida" },
    { label: "array", body: "[]", error: "Solicitud inválida" },
    { label: "string", body: '"invalid"', error: "Solicitud inválida" },
  ]

  const mutationRoutes = [
    {
      name: "kick",
      load: async () => (await import("@/app/api/clan/groups/[groupId]/kick/route")).POST,
      blocked: () => expect(mockDb.clanMember.findUnique).not.toHaveBeenCalled(),
    },
    {
      name: "transfer",
      load: async () => (await import("@/app/api/clan/groups/[groupId]/transfer/route")).POST,
      blocked: () => expect(mockDb.clanMember.findUnique).not.toHaveBeenCalled(),
    },
  ] as const

  for (const route of mutationRoutes) {
    describe(route.name, () => {
      for (const bodyCase of bodyCases) {
        it(`rejects ${bodyCase.label} without looking up or mutating the target`, async () => {
          const post = await route.load()
          const response = await post(request(bodyCase.body), groupParams)

          expect(response.status).toBe(400)
          expect(await response.json()).toEqual({ error: bodyCase.error })
          route.blocked()
          expect(mockDb.clanMember.update).not.toHaveBeenCalled()
          expect(mockDb.$transaction).not.toHaveBeenCalled()
        })
      }
    })
  }

  describe("invite", () => {
    const invalidBodies = [
      ...bodyCases,
      { label: "missing groupId", body: JSON.stringify({ heroId: "hero-2" }), error: "Faltan groupId o heroId" },
      { label: "non-string identifiers", body: JSON.stringify({ groupId: 1, heroId: true }), error: "Faltan groupId o heroId" },
    ]

    for (const bodyCase of invalidBodies) {
      it(`rejects ${bodyCase.label} without looking up a group`, async () => {
        const { POST } = await import("@/app/api/clan/groups/invite/route")
        const response = await POST(request(bodyCase.body, "/api/clan/groups/invite"))

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: bodyCase.error })
        expect(mockDb.clanGroup.findUnique).not.toHaveBeenCalled()
        expect(mockDb.groupInvite.upsert).not.toHaveBeenCalled()
      })
    }
  })

  describe("create clan group membership guard", () => {
    it("prevents a hero who already belongs to a group from creating another", async () => {
      ;(getActiveHeroByUserId as Mock).mockResolvedValue({
        id: "hero-1",
        clanMember: { clanId: "clan-1", groupId: "existing-group" },
      })
      const { POST } = await import("@/app/api/clan/groups/route")
      const response = await POST(request(JSON.stringify({ name: "Nuevo grupo" })))

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: "Ya estás en un grupo. Salí primero para crear otro." })
      expect(mockDb.clanGroup.count).not.toHaveBeenCalled()
      expect(mockDb.clanGroup.create).not.toHaveBeenCalled()
      expect(mockDb.clanMember.update).not.toHaveBeenCalled()
      expect(mockDb.$transaction).not.toHaveBeenCalled()
    })
  })

  describe("GET group detail access", () => {
    it("rejects users without clan membership before loading group details", async () => {
      ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1", clanMember: null })
      const { GET } = await import("@/app/api/clan/groups/[groupId]/route")
      const response = await GET(new Request("http://localhost") , groupParams)

      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: "No pertenecés a este clan" })
      expect(mockDb.clanGroup.findUnique).not.toHaveBeenCalled()
    })

    it("rejects members of another clan", async () => {
      ;(mockDb.clanGroup.findUnique as Mock).mockResolvedValue({
        id: "group-1",
        clanId: "other-clan",
        members: [{ heroId: "hero-2" }],
      })
      const { GET } = await import("@/app/api/clan/groups/[groupId]/route")
      const response = await GET(new Request("http://localhost"), groupParams)

      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: "No pertenecés a este clan" })
    })
  })
  describe("accept clan group invitation", () => {
    beforeEach(() => {
      ;(getActiveHeroByUserId as Mock).mockResolvedValue({
        id: "hero-1",
        clanMember: { clanId: "clan-1", groupId: null },
      })
      ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue({
        id: "invite-1",
        heroId: "hero-1",
        groupId: "group-1",
        status: "pending",
        group: { clanId: "clan-1" },
      })
      ;(mockDb.clanMember.count as Mock).mockResolvedValue(2)
    })

    it("rejects an invitation from another clan without changing membership", async () => {
      ;(mockDb.groupInvite.findUnique as Mock).mockResolvedValue({
        id: "invite-1",
        heroId: "hero-1",
        groupId: "foreign-group",
        status: "pending",
        group: { clanId: "other-clan" },
      })
      const { POST } = await import("@/app/api/clan/groups/invites/[id]/accept/route")
      const response = await POST(new Request("http://localhost") as never, { params: Promise.resolve({ id: "invite-1" }) })

      expect(response.status).toBe(403)
      expect(await response.json()).toEqual({ error: "La invitación no pertenece a tu clan" })
      expect(mockDb.clanMember.update).not.toHaveBeenCalled()
      expect(mockDb.groupInvite.update).not.toHaveBeenCalled()
      expect(mockDb.$transaction).not.toHaveBeenCalled()
    })

    it("rejects acceptance when the hero already belongs to a group", async () => {
      ;(getActiveHeroByUserId as Mock).mockResolvedValue({
        id: "hero-1",
        clanMember: { clanId: "clan-1", groupId: "existing-group" },
      })
      const { POST } = await import("@/app/api/clan/groups/invites/[id]/accept/route")
      const response = await POST(new Request("http://localhost") as never, { params: Promise.resolve({ id: "invite-1" }) })

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: "Ya estás en otro grupo. Salí primero." })
      expect(mockDb.groupInvite.findUnique).not.toHaveBeenCalled()
      expect(mockDb.clanMember.update).not.toHaveBeenCalled()
      expect(mockDb.$transaction).not.toHaveBeenCalled()
    })

    it("rejects acceptance for a hero without clan membership", async () => {
      ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: "hero-1", clanMember: null })
      const { POST } = await import("@/app/api/clan/groups/invites/[id]/accept/route")
      const response = await POST(new Request("http://localhost") as never, { params: Promise.resolve({ id: "invite-1" }) })

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: "No pertenecés a un clan" })
      expect(mockDb.groupInvite.findUnique).not.toHaveBeenCalled()
      expect(mockDb.clanMember.update).not.toHaveBeenCalled()
      expect(mockDb.$transaction).not.toHaveBeenCalled()
    })

    it("accepts a pending invitation from the hero's own clan", async () => {
      const { POST } = await import("@/app/api/clan/groups/invites/[id]/accept/route")
      const response = await POST(new Request("http://localhost") as never, { params: Promise.resolve({ id: "invite-1" }) })

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ ok: true })
      expect(mockDb.groupInvite.findUnique).toHaveBeenCalledWith({
        where: { id: "invite-1" },
        include: { group: true },
      })
      expect(mockDb.clanMember.update).toHaveBeenCalledWith({
        where: { heroId: "hero-1" },
        data: { groupId: "group-1", groupRole: "member" },
      })
      expect(mockDb.groupInvite.update).toHaveBeenCalledWith({
        where: { id: "invite-1" },
        data: { status: "accepted" },
      })
      expect(mockDb.$transaction).toHaveBeenCalledOnce()
    })
  })

})