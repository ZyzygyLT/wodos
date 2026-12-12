import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Mock } from "vitest"
import db from "@/lib/db"
import type { RunResult } from "@/lib/combat-engine/dungeon-runner"

const { runDungeonMock, persistRunResultMock, processPostProcessingMock, restoreSnapshotsMock, enrichLevelsMock, loadGroupParticipantsMock } = vi.hoisted(() => ({
  runDungeonMock: vi.fn(),
  persistRunResultMock: vi.fn(),
  processPostProcessingMock: vi.fn(),
  restoreSnapshotsMock: vi.fn(),
  enrichLevelsMock: vi.fn(),
  loadGroupParticipantsMock: vi.fn(),
}))

vi.mock("@/lib/combat-engine/dungeon-runner", () => ({ runDungeon: runDungeonMock }))
vi.mock("@/lib/dungeon-helpers", () => ({
  buildHeroData: vi.fn(),
  enrichDungeonLevels: enrichLevelsMock,
  loadGroupParticipants: loadGroupParticipantsMock,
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

  it("preserves group ownership context for a one-member group run", async () => {
    const groupRun = {
      ...makeRegisteredRun(new Date("2020-01-01T00:00:00.000Z")),
      groupId: "group-single-member",
    }
    ;(db.dungeonRun.findMany as Mock).mockResolvedValue([groupRun])

    await tick()

    expect(runDungeonMock).toHaveBeenCalledWith(
      [{ ...hero }],
      expect.anything(),
      expect.objectContaining({ groupBonus: false }),
    )
    expect(persistRunResultMock).toHaveBeenCalledWith(db, expect.objectContaining({
      runId: "run-scheduled-1",
      totalHeroes: 1,
      isGroup: true,
    }))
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

  it("releases every member reservation when a legacy group run has no participant snapshots and one member is downed", async () => {
    const legacyRun = {
      ...makeRegisteredRun(new Date("2020-01-01T00:00:00.000Z")),
      groupId: "group-legacy",
      participants: [],
    }
    ;(db.dungeonRun.findMany as Mock).mockResolvedValue([legacyRun])
    loadGroupParticipantsMock.mockResolvedValue({
      heroesData: [{ ...hero, hpCurrent: 0 }, { ...hero, id: "hero-2", name: "Group Member" }],
      heroIds: ["hero-1", "hero-2"],
    })
    ;(db.hero.findMany as Mock).mockResolvedValue([{ id: "hero-1" }])

    await tick()

    expect(db.hero.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ["hero-1", "hero-2"] }, hpCurrent: { lte: 0 } },
    }))
    expect(db.hero.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: { in: ["hero-1", "hero-2"] } }),
      data: expect.objectContaining({ dungeonRegisteredId: null }),
    }))
    expect(runDungeonMock).not.toHaveBeenCalled()
  })

  it("releases every legacy group reservation when participant recovery fails", async () => {
    const legacyRun = {
      ...makeRegisteredRun(new Date("2020-01-01T00:00:00.000Z")),
      groupId: "group-legacy",
      participants: [],
    }
    ;(db.dungeonRun.findMany as Mock).mockResolvedValue([legacyRun])
    loadGroupParticipantsMock.mockResolvedValue({ heroesData: [], heroIds: [] })
    ;(db.groupMember.findMany as Mock).mockResolvedValue([
      { heroId: "hero-1" },
      { heroId: "hero-2" },
    ])

    const outcome = await tick()

    expect(outcome).toEqual({ processed: 1, failed: 0 })
    expect(db.dungeonRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "run-scheduled-1", status: "registered" },
      data: expect.objectContaining({ status: "failed", result: null }),
    }))
    expect(db.hero.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: { in: ["hero-1", "hero-2"] } }),
      data: expect.objectContaining({ dungeonRegisteredId: null, lastResourceRegenerationAt: expect.any(Date) }),
    }))
    expect(runDungeonMock).not.toHaveBeenCalled()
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

  it("releases only its own execution claim when combat throws before settlement", async () => {
    const combatError = new Error("temporary combat failure")
    runDungeonMock.mockRejectedValue(combatError)

    await expect(tick()).rejects.toThrow("DUNGEON_CRON_PARTIAL_FAILURE")

    const calls = (db.dungeonRun.updateMany as Mock).mock.calls
    expect(calls).toHaveLength(2)
    const [claimArgs, releaseArgs] = calls
    const executionStartedAt = claimArgs[0].data.executionStartedAt

    expect(claimArgs[0]).toEqual(expect.objectContaining({
      where: { id: "run-scheduled-1", status: "registered" },
      data: { status: "running", executionStartedAt: expect.any(Date) },
    }))
    expect(releaseArgs[0]).toEqual(expect.objectContaining({
      where: { id: "run-scheduled-1", status: "running", executionStartedAt },
      data: { status: "registered", executionStartedAt: null },
    }))
    expect(persistRunResultMock).not.toHaveBeenCalled()
    expect(processPostProcessingMock).not.toHaveBeenCalled()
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
