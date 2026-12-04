// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import type { RunResult } from "@/lib/combat-engine/dungeon-runner"
import { CombatPlayback } from "@/components/combat/CombatPlayback"

vi.mock("@/components/combat/RoundView", () => ({
  RoundView: ({ tacticWarnings }: { tacticWarnings?: Array<{ message: string }> }) => (
    <div>
      <div>Ronda de prueba</div>
      {tacticWarnings?.map((warning, index) => <p key={index}>{warning.message}</p>)}
    </div>
  ),
}))

beforeEach(() => cleanup())

describe("CombatPlayback", () => {
  it("lets the player open the report when no replayable rounds exist", () => {
    const onFinish = vi.fn()
    const result = {
      victory: true,
      totalRounds: 0,
      epGained: 12,
      goldGained: 7,
      fameGained: 3,
      levelReports: [],
    } as unknown as RunResult

    render(
      <CombatPlayback
        result={result}
        dungeonName="Cueva de prueba"
        onFinish={onFinish}
      />
    )

    expect(screen.getByText("¡Victoria!")).toBeTruthy()
    expect(screen.getByText(/No hay fases ni rondas detalladas disponibles para reproducir/)).toBeTruthy()
    expect(screen.getByText("⭐ +12 EP")).toBeTruthy()
    expect(screen.getByText("🏅 +3 fama")).toBeTruthy()
    fireEvent.click(screen.getByText(/Ver reporte completo/))
    expect(onFinish).toHaveBeenCalledOnce()
  })
  it("shows skipped tactical actions in the matching replay round", () => {
    const message = "Aventurera no puede usar Curación: no hay objetivo herido ni ataque básico disponible. No consume recursos."
    const result = {
      victory: false,
      totalRounds: 1,
      epGained: 0,
      goldGained: 0,
      fameGained: 0,
      levelReports: [{
        levelNumber: 1,
        rounds: [{ roundNumber: 1 }],
        tacticWarnings: [{
          type: "tactic_eval",
          round: 1,
          level: 1,
          phase: "combat",
          message,
          timestamp: 1,
        }],
      }],
    } as unknown as RunResult

    render(
      <CombatPlayback
        result={result}
        dungeonName="Cueva de prueba"
        onFinish={vi.fn()}
      />
    )

    expect(screen.getByText(message)).toBeTruthy()
  })

  it("restarts automatic playback when the player chooses repeat", () => {
    const result = {
      victory: true,
      totalRounds: 1,
      epGained: 0,
      goldGained: 0,
      levelReports: [{
        levelNumber: 1,
        rounds: [{ roundNumber: 1 }],
      }],
    } as unknown as RunResult

    render(
      <CombatPlayback
        result={result}
        dungeonName="Cueva de prueba"
        onFinish={vi.fn()}
      />
    )

    fireEvent.click(screen.getByText("⏸ Pausa"))
    fireEvent.click(screen.getByText("🔄 Repetir"))

    expect(screen.getByText("⏸ Pausa")).toBeTruthy()
    expect(screen.queryByText("🔄 Repetir")).toBeNull()
  })

  it("stops playback and shows the result immediately when the player skips to the end", () => {
    const result = {
      victory: true,
      totalRounds: 2,
      epGained: 15,
      goldGained: 5,
      fameGained: 1,
      levelReports: [{
        levelNumber: 1,
        rounds: [{ roundNumber: 1 }, { roundNumber: 2 }],
      }],
    } as unknown as RunResult

    render(
      <CombatPlayback
        result={result}
        dungeonName="Cueva de prueba"
        onFinish={vi.fn()}
      />
    )

    fireEvent.click(screen.getByText("Fin ⏭"))

    expect(screen.getByText("¡Victoria!")).toBeTruthy()
    expect(screen.getByText("🔄 Repetir")).toBeTruthy()
    expect((screen.getByRole("button", { name: "✓ Finalizado" }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("stops playback and shows the result immediately when advancing to the final round", () => {
    const result = {
      victory: true,
      totalRounds: 2,
      epGained: 15,
      goldGained: 5,
      fameGained: 1,
      levelReports: [{
        levelNumber: 1,
        rounds: [{ roundNumber: 1 }, { roundNumber: 2 }],
      }],
    } as unknown as RunResult

    render(
      <CombatPlayback
        result={result}
        dungeonName="Cueva de prueba"
        onFinish={vi.fn()}
      />
    )

    fireEvent.click(screen.getByText("Siguiente ▶"))

    expect(screen.getByText("¡Victoria!")).toBeTruthy()
    expect(screen.getByText("🔄 Repetir")).toBeTruthy()
    expect((screen.getByRole("button", { name: "✓ Finalizado" }) as HTMLButtonElement).disabled).toBe(true)
  })
})
