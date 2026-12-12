export type RepeatableQuestConfig = {
  isRepeatable: boolean
  resetHours: number | null
}

export type HeroQuestCompletion = {
  status: string
  completedAt: Date | null
}

export type QuestAvailability = {
  available: boolean
  availableAt: Date | null
}

/**
 * A completed repeatable quest becomes available again after resetHours.
 * Missing completion timestamps are treated as expired legacy cooldowns so
 * old records cannot permanently lock a repeatable quest.
 */
export function getQuestAvailability(
  quest: RepeatableQuestConfig,
  heroQuest: HeroQuestCompletion | null | undefined,
  now: Date = new Date(),
): QuestAvailability {
  if (!heroQuest) return { available: true, availableAt: null }
  if (heroQuest.status !== "completed") return { available: false, availableAt: null }
  if (!quest.isRepeatable) return { available: false, availableAt: null }

  if (!heroQuest.completedAt || !quest.resetHours || quest.resetHours <= 0) {
    return { available: true, availableAt: null }
  }

  const availableAt = new Date(heroQuest.completedAt.getTime() + quest.resetHours * 60 * 60 * 1000)
  return { available: availableAt.getTime() <= now.getTime(), availableAt }
}
