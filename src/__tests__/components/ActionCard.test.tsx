// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import type { DetailedAction } from "@/lib/combat-engine/dungeon-runner"
import { ActionCard } from "@/components/combat/ActionCard"

describe("ActionCard tactical fallback explanation", () => {

  it("describes an enemy area attack as targeting the heroes", () => {
    const action = {
      initiative: 9,
      actionNumber: 1,
      totalActions: 2,
      actorId: "enemy-1",
      actorName: "Dragón Joven",
      skillId: 11,
      skillName: "Aliento de Dragón",
      damageBreakdown: [{ type: "fire", value: 18 }],
      targetResults: [{
        targetId: "hero-1",
        targetName: "Guerrero",
        resultType: "success",
        damageBreakdown: [{ type: "fire", value: 18 }],
      }],
    } as unknown as DetailedAction

    render(<ActionCard a={action} isEnemy />)

    expect(screen.getByText(/contra todos los héroes/)).toBeTruthy()
    expect(screen.queryByText(/contra todos los enemigos/)).toBeNull()
  })

  it("keeps hero area attacks targeting enemies", () => {
    const action = {
      initiative: 14,
      actionNumber: 1,
      totalActions: 2,
      actorId: "hero-1",
      actorName: "Maga",
      skillId: 5,
      skillName: "Explosión Arcana",
      damageBreakdown: [{ type: "magic", value: 22 }],
      targetResults: [{
        targetId: "enemy-1",
        targetName: "Oso Menor",
        resultType: "success",
        damageBreakdown: [{ type: "magic", value: 22 }],
      }],
    } as unknown as DetailedAction

    render(<ActionCard a={action} />)

    expect(screen.getByText(/contra todos los enemigos/)).toBeTruthy()
  })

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
