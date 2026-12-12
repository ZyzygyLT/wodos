import { describe, expect, it } from "vitest"
import { getQuestObjectiveLabel } from "@/lib/quests/presentation"

describe("getQuestObjectiveLabel", () => {
  it("describes kill targets and their dungeon", () => {
    expect(getQuestObjectiveLabel({
      type: "total_kills",
      required: 10,
      dungeonSlug: "bosque-oscuro",
    })).toBe("Derrota 10 criaturas en el Bosque Oscuro.")
  })

  it("describes a dungeon completion objective", () => {
    expect(getQuestObjectiveLabel({
      type: "dungeon_complete",
      required: 1,
      dungeonSlug: "cuevas-olvidadas",
    })).toBe("Completa las Cuevas Olvidadas.")
  })

  it("describes objectives without a dungeon target", () => {
    expect(getQuestObjectiveLabel({
      type: "dungeon_any",
      required: 3,
    })).toBe("Completa 3 mazmorras.")
  })

  it("preserves an explicitly authored objective text", () => {
    expect(getQuestObjectiveLabel({
      type: "total_kills",
      required: 10,
      text: "Derrota a los lobos que acechan el camino.",
    })).toBe("Derrota a los lobos que acechan el camino.")
  })

  it("provides a readable fallback for unknown objective types", () => {
    expect(getQuestObjectiveLabel({ type: "collect_relics" }))
      .toBe("Completa el objetivo: collect relics.")
  })
})
