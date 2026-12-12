import { beforeEach, describe, expect, it, vi } from "vitest"
import { requireHero } from "@/lib/auth-helpers"
import * as adventureService from "@/services/adventure.service"
import { POST as stepPost } from "@/app/api/adventures/step/route"
import { POST as choosePost } from "@/app/api/adventures/choose/route"
import { POST as claimPost } from "@/app/api/adventures/claim/route"
import { POST as abandonPost } from "@/app/api/adventures/abandon/route"

vi.mock("@/lib/auth-helpers", () => ({
  requireHero: vi.fn(),
}))

vi.mock("@/services/adventure.service", () => ({
  executeStep: vi.fn(),
  makeChoice: vi.fn(),
  claimRewards: vi.fn(),
  abandonAdventure: vi.fn(),
}))

const routes = [
  { name: "step", post: stepPost, serviceMethod: adventureService.executeStep },
  { name: "choose", post: choosePost, serviceMethod: adventureService.makeChoice },
  { name: "claim", post: claimPost, serviceMethod: adventureService.claimRewards },
  { name: "abandon", post: abandonPost, serviceMethod: adventureService.abandonAdventure },
] as const

function createRequest(body: string) {
  return new Request("http://localhost/api/adventures/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  })
}

describe("adventure action routes", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireHero).mockResolvedValue({ heroId: "hero-1" } as never)
  })

  for (const route of routes) {
    describe(`POST /api/adventures/${route.name}`, () => {
      it("returns 400 for malformed JSON without calling the service", async () => {
        const response = await route.post(createRequest("{invalid json") as Parameters<typeof stepPost>[0])

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: "JSON inválido" })
        expect(route.serviceMethod).not.toHaveBeenCalled()
      })

      it("returns 400 when the JSON body is not an object", async () => {
        const response = await route.post(createRequest("null") as Parameters<typeof stepPost>[0])

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: "Solicitud inválida" })
        expect(route.serviceMethod).not.toHaveBeenCalled()
      })

      it("rejects array bodies without calling the service", async () => {
        const response = await route.post(createRequest("[]") as Parameters<typeof stepPost>[0])

        expect(response.status).toBe(400)
        expect(await response.json()).toEqual({ error: "Solicitud inválida" })
        expect(route.serviceMethod).not.toHaveBeenCalled()
      })
    })
  }
})
