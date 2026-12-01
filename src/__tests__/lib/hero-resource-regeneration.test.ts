import { describe, expect, it } from "vitest"
import { calculateResourceRegeneration } from "@/lib/hero-resource-regeneration"

describe("calculateResourceRegeneration", () => {
  const lastRegenerationAt = new Date("2026-12-01T12:00:00.000Z")

  it("regenerates one HP and one MP for each complete idle minute", () => {
    expect(calculateResourceRegeneration({
      hpCurrent: 0,
      mpCurrent: 4,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt,
      now: new Date("2026-12-01T12:03:30.000Z"),
    })).toEqual({
      hpCurrent: 3,
      mpCurrent: 7,
      lastRegenerationAt: new Date("2026-12-01T12:03:00.000Z"),
    })
  })

  it("never exceeds effective resource maxima", () => {
    expect(calculateResourceRegeneration({
      hpCurrent: 99,
      mpCurrent: 39,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt,
      now: new Date("2026-12-01T12:10:00.000Z"),
    })).toEqual({
      hpCurrent: 100,
      mpCurrent: 40,
      lastRegenerationAt: new Date("2026-12-01T12:10:00.000Z"),
    })
  })

  it("does not regenerate when less than a full minute has elapsed", () => {
    expect(calculateResourceRegeneration({
      hpCurrent: 0,
      mpCurrent: 0,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt,
      now: new Date("2026-12-01T12:00:59.999Z"),
    })).toEqual({
      hpCurrent: 0,
      mpCurrent: 0,
      lastRegenerationAt,
    })
  })

  it("does not regenerate when the clock moves backwards", () => {
    expect(calculateResourceRegeneration({
      hpCurrent: 10,
      mpCurrent: 5,
      hpMax: 100,
      mpMax: 40,
      lastRegenerationAt,
      now: new Date("2026-12-01T11:59:00.000Z"),
    })).toEqual({
      hpCurrent: 10,
      mpCurrent: 5,
      lastRegenerationAt,
    })
  })
})
