// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { ExpeditionHeader } from "@/components/report/ExpeditionHeader"

const baseProps = {
  dungeonName: "Cripta",
  levelsCleared: 0,
  totalRounds: 0,
  epGained: 0,
  goldGained: 0,
  fameGained: 0,
}

describe("ExpeditionHeader result states", () => {
  it("uses the warning color for an execution failure instead of the defeat color", () => {
    render(<ExpeditionHeader {...baseProps} result="execution_failed" />)

    const label = screen.getByText("Ejecución fallida")
    expect(label.className).toContain("text-amber-400")
    expect(label.className).not.toContain("text-red-400")
  })

  it("uses the warning color while the result is pending", () => {
    render(<ExpeditionHeader {...baseProps} result={null} />)

    const label = screen.getByText("Resultado pendiente")
    expect(label.className).toContain("text-amber-400")
    expect(label.className).not.toContain("text-red-400")
  })
})
