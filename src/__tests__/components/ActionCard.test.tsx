// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import type { DetailedAction } from "@/lib/combat-engine/dungeon-runner"
import { ActionCard } from "@/components/combat/ActionCard"

describe("ActionCard tactical fallback explanation", () => {
  it("explains when a healing skill falls back because no ally needs healing", () => {
    const action = {
      initiative: 12,
      actionNumber: 1,
      totalActions: 2,
      actorId: "hero-1",
      actorName: "Aventurera",
      skillId: 1,
      skillName: "Ataque básico",
      skillFallback: "no_target",
      selectedSkillName: "Curación",
    } as DetailedAction

    render(<ActionCard a={action} />)

    expect(screen.getByText(/Sin objetivo válido: "Curación"/)).toBeTruthy()
    expect(screen.queryByText(/Buff ya activo/)).toBeNull()
  })
})
