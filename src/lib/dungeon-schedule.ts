/** The six fixed UTC departure slots shared by every scheduled dungeon. */
export const DUNGEON_SCHEDULE_TIMES = ["02:00", "06:00", "10:00", "14:00", "18:00", "22:00"]

/**
 * Returns the next UTC departure slot after the supplied instant.
 * The calendar is deliberately independent of the server's local timezone.
 */
export function getNextScheduledTime(times: string[], now = new Date()): Date | null {
  if (times.length === 0) return null

  const today = now.toISOString().slice(0, 10)
  const orderedTimes = [...times].sort((a, b) => a.localeCompare(b))

  for (const time of orderedTimes) {
    const candidate = new Date(`${today}T${time}:00Z`)
    if (Number.isFinite(candidate.getTime()) && candidate > now) return candidate
  }

  const tomorrow = new Date(now)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  const tomorrowDate = tomorrow.toISOString().slice(0, 10)

  for (const time of orderedTimes) {
    const candidate = new Date(`${tomorrowDate}T${time}:00Z`)
    if (Number.isFinite(candidate.getTime())) return candidate
  }

  return null
}

/**
 * Returns whether at least one daily scheduled slot has occurred since the
 * registration became eligible. The fixed four-hour cadence is not modified
 * runs when the cron worker is unavailable for more than 24 hours.
 *
 * Schedule times are stored and evaluated as UTC clock times, matching the
 * dungeon schedule representation used by the cron.
 */
export function hasScheduledTimePassed(
  scheduledTimes: string[],
  since: Date,
  now = new Date(),
): boolean {
  if (scheduledTimes.length === 0) return false

  if (since >= now) return false

  const today = now.toISOString().slice(0, 10)
  for (const time of scheduledTimes) {
    const scheduledAt = new Date(`${today}T${time}:00Z`)
    if (!Number.isFinite(scheduledAt.getTime())) continue

    // If today's slot is still in the future, the latest occurrence is yesterday.
    if (scheduledAt > now) {
      scheduledAt.setUTCDate(scheduledAt.getUTCDate() - 1)
    }

    if (scheduledAt > since && scheduledAt <= now) return true
  }

  return false
}
