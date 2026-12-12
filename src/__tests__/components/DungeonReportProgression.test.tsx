// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

const { push } = vi.hoisted(() => ({ push: vi.fn() }))

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "run-1" }),
  useRouter: () => ({ push }),
}))

vi.mock("@/components/combat", () => ({
  LevelAccordion: () => null,
  StatsTable: () => null,
}))

vi.mock("@/components/report", () => ({
  ExpeditionHeader: () => null,
}))

import DungeonReport from "../../../app/(game)/dungeon/report/[id]/page"

const soloReport = (overrides: Record<string, unknown> = {}) => {
  const report = {
    id: "run-1",
    dungeonName: "Bosque Oscuro",
    status: "done",
    result: "victory",
    levelsCleared: 1,
    epGained: 20,
    goldGained: 50,
    fameGained: 2,
    loot: [],
    hasOwnedLoot: false,
    recentLog: [],
    fullReport: [],
    levelReports: [],
    groupRun: false,
    totalHeroes: 1,
    participants: [{ heroId: "hero-1", name: "Héroe" }],
    participantRewards: [],
    levelUps: [],
    finalResources: [],
    ...overrides,
  }
  return {
    ...report,
    viewerProgression: Object.prototype.hasOwnProperty.call(overrides, "viewerProgression") ? overrides.viewerProgression : {
      heroId: "hero-1",
      name: "Héroe",
      epGained: report.epGained as number | null,
      levelUps: report.levelUps as Array<{ heroId: string; name: string; levelsGained: number; newLevel: number | null; pointsAwarded: number; effectiveHpMax: number | null; effectiveMpMax: number | null }>,
    },
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  push.mockReset()
})

describe("DungeonReport progression", () => {
  it("offers attribute improvement after a solo run that grants EP without a level-up", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => soloReport(),
    }))

    render(<DungeonReport />)

    const improveButton = await screen.findByRole("button", { name: "Mejorar atributos →" })
    expect(screen.getByText(/Ganaste 20 EP/)).toBeTruthy()
    fireEvent.click(improveButton)
    expect(push).toHaveBeenCalledWith("/hero/attrs")
  })

  it("does not show an attribute prompt when the solo run grants no EP and no level-up", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => soloReport({ epGained: 0 }),
    }))

    render(<DungeonReport />)

    expect(await screen.findByRole("button", { name: "Volver al mapa de expediciones →" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Mejorar atributos →" })).toBeNull()
  })

  it("offers attribute improvement for the active hero's individual group reward", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => soloReport({
        groupRun: true,
        epGained: 80,
        viewerProgression: { heroId: "hero-1", name: "Héroe", epGained: 20, levelUps: [] },
      }),
    }))

    render(<DungeonReport />)

    expect(await screen.findByText(/Ganaste 20 EP/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Mejorar atributos →" })).toBeTruthy()
  })

  it("does not show another group member's level-up as the active hero's progression", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => soloReport({
        groupRun: true,
        epGained: 80,
        levelUps: [{ heroId: "other-hero", name: "Otro", levelsGained: 1, newLevel: 2, pointsAwarded: 5, effectiveHpMax: 80, effectiveMpMax: 20 }],
        viewerProgression: { heroId: "hero-1", name: "Héroe", epGained: 20, levelUps: [] },
      }),
    }))

    render(<DungeonReport />)

    expect(await screen.findByRole("button", { name: "Mejorar atributos →" })).toBeTruthy()
    expect(screen.queryByText(/Otro: nivel/)).toBeNull()
    expect(screen.queryByRole("button", { name: "Distribuir puntos de atributo →" })).toBeNull()
  })

  it("does not offer progression actions when the active hero did not participate", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => soloReport({
        groupRun: true,
        epGained: 80,
        levelUps: [{ heroId: "other-hero", name: "Otro", levelsGained: 1, newLevel: 2, pointsAwarded: 5, effectiveHpMax: 80, effectiveMpMax: 20 }],
        viewerProgression: null,
      }),
    }))

    render(<DungeonReport />)

    expect(await screen.findByRole("button", { name: "Volver al mapa de expediciones →" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Distribuir puntos de atributo →" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Mejorar atributos →" })).toBeNull()
  })

  it("shows the actual number of levels gained in the progression summary", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => soloReport({
        epGained: 320,
        levelUps: [{
          heroId: "hero-1",
          name: "Héroe",
          levelsGained: 2,
          newLevel: 4,
          pointsAwarded: 10,
          effectiveHpMax: 100,
          effectiveMpMax: 50,
        }],
      }),
    }))

    render(<DungeonReport />)

    expect(await screen.findByText("+10 puntos de atributo · 2 niveles")).toBeTruthy()
    expect(screen.queryByText(/\{levelUp\.levelsGained\}/)).toBeNull()
  })

})
