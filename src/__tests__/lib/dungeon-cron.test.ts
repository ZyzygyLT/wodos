import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import db from "@/lib/db"
import type { RunResult } from "@/lib/combat-engine/dungeon-runner"

const { runDungeonMock, persistRunResultMock, processPostProcessingMock, restoreSnapshotsMock, enrichLevelsMock } = vi.hoisted(() => ({
  runDungeonMock: vi.fn(),
  persistRunResultMock: vi.fn(),
  processPostProcessingMock: vi.fn(),
  restoreSnapshotsMock: vi.fn(),
  enrichLevelsMock: vi.fn(),
}))

vi.mock("@/lib/combat-engine/dungeon-runner", () => ({ runDungeon: runDungeonMock }))
vi.mock("@/lib/dungeon-helpers", () => ({
  buildHeroData: vi.fn(),
  enrichDungeonLevels: enrichLevelsMock,
  loadGroupParticipants: vi.fn(),
  hasHeroRunDungeonToday: vi.fn(async () => false),
  hasGroupRunDungeonToday: vi.fn(async () => false),
  restoreDungeonParticipantSnapshots: restoreSnapshotsMock,
  reconcileDungeonParticipantConsumables: vi.fn(async () => undefined),
}))
vi.mock("@/services/dungeon-execution.service", () => ({
  persistRunResult: persistRunResultMock,
  processDungeonRunPostProcessing: processPostProcessingMock,
  processPendingDungeonRunPostProcessing: vi.fn(async () => ({ attempted: 0, completed: 0 })),
}))
vi.mock("@/lib/dungeon-run-recovery", () => ({
  recoverStaleDungeonRuns: vi.fn(async () => undefined),
}))
vi.mock("@/lib/arena/tournament-cron", () => ({
  tickTournament: vi.fn(async () => undefined),
}))

vi.unmock("@/lib/dungeon-cron")

import { tick } from "@/lib/dungeon-cron"

const hero = {
  id: "hero-1",
  name: "Test Hero",
  hpCurrent: 100,
  hpMax: 100,
  mpCurrent: 20,
  mpMax: 20,
} as const

const result = {
  victory: true,
  totalRounds: 2,
  levelsCleared: 1,
  epGained: 100,
  goldGained: 50,
  fameGained: 10,
  loot: [],
  log: [],
  heroesFinalState: [{ id: hero.id, hp: 80, mp: 15 }],
  consumedConsumables: [],
  levelReports: [],
} as unknown as RunResult

function makeRegisteredRun(registeredAt: Date) {
  return {
    id: "run-scheduled-1",
    heroId: hero.id,
    dungeonId: 7,
    groupId: null,
    profileId: "profile-1",
    registeredAt,
    dungeon: { id: 7, name: "Crypt", slug: "crypt", levels: [] },
    participants: [{ heroId: hero.id, snapshot: { id: hero.id } }],
  }
}

describe("scheduled dungeon cron integration", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(db.dungeonRun.findMany as Mock).mockResolvedValue([
      makeRegisteredRun(new Date("2020-01-01T00:00:00.000Z")),
    ])
    ;(db.dungeonRun.updateMany as Mock).mockResolvedValue({ count: 1 })
    ;(db.clanMember.findUnique as Mock).mockResolvedValue(null)
    restoreSnapshotsMock.mockReturnValue([{ ...hero }])
    enrichLevelsMock.mockImplementation(async dungeon => dungeon)
    runDungeonMock.mockResolvedValue(result)
    persistRunResultMock.mockResolvedValue({ levelUps: [] })
    processPostProcessingMock.mockResolvedValue(true)
  })

  it("runs, settles, and post-processes a registered expedition after its four-hour slot", async () => {
    const outcome = await tick()
    expect(outcome).toEqual({ processed: 1, failed: 0 })
    expect(runDungeonMock).toHaveBeenCalledTimes(1)
    expect(db.dungeonRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "run-scheduled-1", status: "registered" },
      data: expect.objectContaining({ status: "running", executionStartedAt: expect.any(Date) }),
    }))
    expect(persistRunResultMock).toHaveBeenCalledWith(db, expect.objectContaining({
      runId: "run-scheduled-1", result, totalHeroes: 1,
      dungeon: { id: 7, name: "Crypt", slug: "crypt" },
    }))
    expect(processPostProcessingMock).toHaveBeenCalledWith("run-scheduled-1")
  })

  it("leaves a registered expedition untouched before its scheduled slot", async () => {
    ;(db.dungeonRun.findMany as Mock).mockResolvedValue([
      makeRegisteredRun(new Date("2099-01-01T00:00:00.000Z")),
    ])
    const outcome = await tick()
    expect(outcome).toEqual({ processed: 1, failed: 0 })
    expect(runDungeonMock).not.toHaveBeenCalled()
    expect(db.dungeonRun.updateMany).not.toHaveBeenCalled()
    expect(persistRunResultMock).not.toHaveBeenCalled()
    expect(processPostProcessingMock).not.toHaveBeenCalled()
  })

  it("marks an unrecoverable participant snapshot as a technical failure, not a defeat", async () => {
    restoreSnapshotsMock.mockReturnValue(null)
    const outcome = await tick()
    expect(outcome).toEqual({ processed: 1, failed: 0 })
    expect(db.dungeonRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "run-scheduled-1", status: "registered" },
      data: expect.objectContaining({ status: "failed", result: null }),
    }))
    expect(db.hero.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ dungeonRegisteredId: null, lastResourceRegenerationAt: expect.any(Date) }),
    }))
  })

  it("marks a downed participant registration as having no combat result", async () => {
    restoreSnapshotsMock.mockReturnValue([{ ...hero, hpCurrent: 0 }])
    const outcome = await tick()
    expect(outcome).toEqual({ processed: 1, failed: 0 })
    expect(db.dungeonRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "run-scheduled-1", status: "registered" },
      data: expect.objectContaining({ status: "failed", result: null }),
    }))
    expect(db.hero.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ dungeonRegisteredId: null, lastResourceRegenerationAt: expect.any(Date) }),
    }))
  })

  it("does not execute or settle a run when another worker already claimed it", async () => {
    ;(db.dungeonRun.updateMany as Mock).mockResolvedValue({ count: 0 })
    const outcome = await tick()
    expect(outcome).toEqual({ processed: 1, failed: 0 })
    expect(db.dungeonRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "run-scheduled-1", status: "registered" },
      data: expect.objectContaining({ status: "running", executionStartedAt: expect.any(Date) }),
    }))
    expect(runDungeonMock).not.toHaveBeenCalled()
    expect(persistRunResultMock).not.toHaveBeenCalled()
    expect(processPostProcessingMock).not.toHaveBeenCalled()
  })
})
