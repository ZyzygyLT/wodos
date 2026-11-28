import { beforeEach, describe, expect, it, vi } from "vitest"
import { requireHero } from "@/lib/auth-helpers"
import { startAdventure } from "@/services/adventure.service"

vi.mock("@/lib/auth-helpers", () => ({
  requireHero: vi.fn(),
}))

vi.mock("@/services/adventure.service", () => ({
  listAdventures: vi.fn(),
  startAdventure: vi.fn(),
}))

describe("POST /api/adventures", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireHero).mockResolvedValue({ heroId: "hero-1" } as never)
  })

  it("returns 400 for malformed JSON without starting an adventure", async () => {
    const { POST } = await import("@/app/api/adventures/route")
    const request = new Request("http://localhost/api/adventures", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{invalid json",
    })

    const response = await POST(request as Parameters<typeof POST>[0])

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "JSON inválido" })
    expect(startAdventure).not.toHaveBeenCalled()
  })

  it("returns 400 when the JSON body is not an object", async () => {
    const { POST } = await import("@/app/api/adventures/route")
    const request = new Request("http://localhost/api/adventures", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "null",
    })

    const response = await POST(request as Parameters<typeof POST>[0])

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Solicitud inválida" })
    expect(startAdventure).not.toHaveBeenCalled()
  })
})
