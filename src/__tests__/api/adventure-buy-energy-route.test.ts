import { beforeEach, describe, expect, it, vi } from "vitest"
import { requireHero } from "@/lib/auth-helpers"
import * as adventureService from "@/services/adventure.service"
import { POST } from "@/app/api/adventures/buy-energy/route"

vi.mock("@/lib/auth-helpers", () => ({
  requireHero: vi.fn(),
}))

vi.mock("@/services/adventure.service", () => ({
  buyEnergy: vi.fn(),
}))

function createRequest(body: string) {
  return new Request("http://localhost/api/adventures/buy-energy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  })
}

describe("POST /api/adventures/buy-energy", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireHero).mockResolvedValue({ heroId: "hero-1" } as never)
  })

  it("returns 400 for malformed JSON without buying energy", async () => {
    const response = await POST(createRequest("{invalid json") as Parameters<typeof POST>[0])

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "JSON inválido" })
    expect(adventureService.buyEnergy).not.toHaveBeenCalled()
  })

  it.each(["null", "[]", '"invalid"'])("rejects non-object JSON body %s", async body => {
    const response = await POST(createRequest(body) as Parameters<typeof POST>[0])

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: "Solicitud inválida" })
    expect(adventureService.buyEnergy).not.toHaveBeenCalled()
  })
})
