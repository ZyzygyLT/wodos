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

function request(body: string): NextRequest {
  return new Request("http://localhost/api/clan/groups", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  }) as unknown as NextRequest
}

describe("POST /api/clan/groups request body", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: "user-1" } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({
      id: "hero-1",
      clanMember: { clanId: "clan-1" },
    })
  })

  it("returns 400 for malformed JSON without counting or creating groups", async () => {
    const { POST } = await import("@/app/api/clan/groups/route")
    const response = await POST(request("{invalid json"))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "JSON inválido" })
    expect(mockDb.clanGroup.count).not.toHaveBeenCalled()
    expect(mockDb.$transaction).not.toHaveBeenCalled()
  })

  it.each(["null", "[]", '"invalid"'])("rejects non-object JSON body %s", async body => {
    const { POST } = await import("@/app/api/clan/groups/route")
    const response = await POST(request(body))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Solicitud inválida" })
    expect(mockDb.clanGroup.count).not.toHaveBeenCalled()
    expect(mockDb.$transaction).not.toHaveBeenCalled()
  })

  it("trims the group name before validating it", async () => {
    const { POST } = await import("@/app/api/clan/groups/route")
    const response = await POST(request(JSON.stringify({ name: "   " })))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Nombre del grupo (min 2 caracteres)" })
    expect(mockDb.clanGroup.count).not.toHaveBeenCalled()
    expect(mockDb.$transaction).not.toHaveBeenCalled()
  })
})
