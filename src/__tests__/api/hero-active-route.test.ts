import { beforeEach, describe, expect, it, vi } from "vitest"

const { authMock, setActiveHeroMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  setActiveHeroMock: vi.fn(),
}))

vi.mock("@/auth", () => ({ auth: authMock }))
vi.mock("@/lib/hero-utils", () => ({ setActiveHeroForUser: setActiveHeroMock }))

import { POST } from "@/app/api/hero/[id]/active/route"

describe("POST /api/hero/[id]/active", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.mockResolvedValue({ user: { id: "user-1" } })
    setActiveHeroMock.mockResolvedValue(true)
  })

  it("requires an authenticated user", async () => {
    authMock.mockResolvedValue(null)
    const response = await POST(new Request("http://localhost/api/hero/hero-2/active"), {
      params: Promise.resolve({ id: "hero-2" }),
    })
    expect(response.status).toBe(401)
    expect(setActiveHeroMock).not.toHaveBeenCalled()
  })

  it("changes to a hero owned by the authenticated user", async () => {
    const response = await POST(new Request("http://localhost/api/hero/hero-2/active", { method: "POST" }), {
      params: Promise.resolve({ id: "hero-2" }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, currentHeroId: "hero-2" })
    expect(setActiveHeroMock).toHaveBeenCalledWith("user-1", "hero-2")
  })

  it("rejects a hero that is not owned by the authenticated user", async () => {
    setActiveHeroMock.mockResolvedValue(false)
    const response = await POST(new Request("http://localhost/api/hero/foreign/active", { method: "POST" }), {
      params: Promise.resolve({ id: "foreign" }),
    })
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: "Héroe no encontrado" })
  })
})
