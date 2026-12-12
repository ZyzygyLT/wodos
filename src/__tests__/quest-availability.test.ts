import { describe, expect, it } from "vitest"
import { getQuestAvailability } from "@/lib/quests/availability"

const dailyQuest = { isRepeatable: true, resetHours: 24 }
const completedAt = new Date("2026-12-01T12:00:00.000Z")

describe("getQuestAvailability", () => {
  it("allows a quest that has never been accepted", () => {
    expect(getQuestAvailability(dailyQuest, null, completedAt).available).toBe(true)
  })

  it("keeps an active quest unavailable", () => {
    expect(getQuestAvailability(
      dailyQuest,
      { status: "active", completedAt: null },
      completedAt,
    ).available).toBe(false)
  })

  it("does not repeat a completed non-repeatable quest", () => {
    expect(getQuestAvailability(
      { isRepeatable: false, resetHours: 24 },
      { status: "completed", completedAt },
      new Date("2026-12-05T12:00:00.000Z"),
    ).available).toBe(false)
  })

  it("keeps a daily quest unavailable during its 24-hour cooldown", () => {
    const result = getQuestAvailability(
      dailyQuest,
      { status: "completed", completedAt },
      new Date("2026-12-02T11:59:59.999Z"),
    )
    expect(result.available).toBe(false)
    expect(result.availableAt).toEqual(new Date("2026-12-02T12:00:00.000Z"))
  })

  it("makes a daily quest available when its cooldown expires", () => {
    expect(getQuestAvailability(
      dailyQuest,
      { status: "completed", completedAt },
      new Date("2026-12-02T12:00:00.000Z"),
    ).available).toBe(true)
  })

  it("does not permanently lock legacy repeatable quests without a completion timestamp", () => {
    expect(getQuestAvailability(
      dailyQuest,
      { status: "completed", completedAt: null },
      completedAt,
    ).available).toBe(true)
  })
})
