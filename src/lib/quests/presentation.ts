type QuestObjective = {
  type?: string
  required?: number
  dungeonSlug?: string
  text?: string
}

const DUNGEON_LABELS: Record<string, string> = {
  "bosque-oscuro": "el Bosque Oscuro",
  "cuevas-olvidadas": "las Cuevas Olvidadas",
  "ruinas-ancestrales": "las Ruinas Ancestrales",
  "torre-mago": "la Torre del Mago",
  "montana-dragon": "la Montaña del Dragón",
}

function getDungeonLabel(slug: string): string {
  return DUNGEON_LABELS[slug] ?? `la mazmorra ${slug.replace(/-/g, " ").replace(/\b\p{L}/gu, letter => letter.toUpperCase())}`
}

export function getQuestObjectiveLabel(objective: QuestObjective): string {
  if (objective.text?.trim()) return objective.text.trim()

  const required = Math.max(1, objective.required ?? 1)
  const dungeon = objective.dungeonSlug ? getDungeonLabel(objective.dungeonSlug) : null

  switch (objective.type) {
    case "total_kills":
    case "kill_enemies":
      return dungeon
        ? `Derrota ${required} ${required === 1 ? "criatura" : "criaturas"} en ${dungeon}.`
        : `Derrota ${required} ${required === 1 ? "enemigo" : "enemigos"}.`
    case "dungeon_complete":
      return dungeon
        ? `Completa ${dungeon}.`
        : `Completa ${required} ${required === 1 ? "mazmorra" : "mazmorras"}.`
    case "dungeon_any":
      return `Completa ${required} ${required === 1 ? "mazmorra" : "mazmorras"}.`
    case "kill_boss":
      return `Derrota ${required === 1 ? "al jefe" : `${required} jefes`}${dungeon ? ` en ${dungeon}` : ""}.`
    default:
      return `Completa el objetivo: ${objective.type?.replace(/_/g, " ") || "misión"}.`
  }
}
