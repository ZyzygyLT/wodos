// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import AchievementsPage from "../../../app/(game)/achievements/page"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("AchievementsPage", () => {
  it("shows partial progress and every configured reward", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      json: async () => ({
        achievements: [{
          id: "achievement-wolves",
          name: "Cazador de Lobos",
          description: "Derrota 50 lobos.",
          category: "combat",
          icon: "🐺",
          condition: { type: "kill_lobo_hambre", count: 50 },
          progress: { kill_lobo_hambre: 17 },
          rewards: { gold: 500, fame: 4, ep: 100, items: ["anillo-poder"] },
          completed: false,
        }],
      }),
    }))

    render(<AchievementsPage />)

    expect(await screen.findByText("17 / 50")).toBeTruthy()
    expect(screen.getByRole("progressbar", { name: "Progreso de Cazador de Lobos" }).getAttribute("aria-valuenow")).toBe("17")
    const rewards = screen.getByText("+").parentElement?.parentElement
    expect(rewards?.textContent).toContain("+500 oro")
    expect(rewards?.textContent).toContain("+4 fama")
    expect(rewards?.textContent).toContain("+100 EP")
    expect(rewards?.textContent).toContain("1 objeto(s)")
  })

  it("uses the level threshold for level-based achievements", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      json: async () => ({
        achievements: [{
          id: "achievement-level",
          name: "Leyenda",
          description: "Alcanza el nivel 20.",
          category: "general",
          icon: "👑",
          condition: { type: "level_reach", level: 20 },
          progress: { level_reach: 12 },
          rewards: {},
          completed: false,
        }],
      }),
    }))

    render(<AchievementsPage />)

    expect(await screen.findByText("12 / 20")).toBeTruthy()
    expect(screen.getByRole("progressbar", { name: "Progreso de Leyenda" }).getAttribute("aria-valuemax")).toBe("20")
  })
})
