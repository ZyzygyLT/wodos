import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { mockDb } from '../setup'
import { recoverStaleDungeonRuns } from '@/lib/dungeon-run-recovery'

describe('recoverStaleDungeonRuns', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('finalizes stale runs without inventing a combat defeat and releases every historical participant reservation', async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: 'run-stale',
      heroId: 'hero-leader',
      participants: [{ heroId: 'hero-member' }],
    }])
    ;(mockDb.dungeonRun.updateMany as Mock).mockResolvedValue({ count: 1 })

    await recoverStaleDungeonRuns()

    expect(mockDb.dungeonRun.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        status: 'running',
        OR: [
          { executionStartedAt: { lt: expect.any(Date) } },
          { executionStartedAt: null, startedAt: { lt: expect.any(Date) } },
        ],
      }),
      include: { participants: { select: { heroId: true } } },
    })
    expect(mockDb.dungeonRun.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'run-stale',
        status: 'running',
      }),
      data: expect.objectContaining({ status: 'failed', result: null }),
    })
    expect(mockDb.hero.findMany).toHaveBeenCalledWith({
      where: { dungeonRegisteredId: 'run-stale' },
      select: { id: true },
    })
    expect(mockDb.hero.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['hero-leader', 'hero-member'] },
        OR: [{ dungeonRegisteredId: 'run-stale' }, { dungeonRegisteredId: null }],
      },
      data: { dungeonRegisteredId: null, lastResourceRegenerationAt: expect.any(Date) },
    })
  })

  it('releases every member reservation for a stale legacy group run without participant snapshots', async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: 'run-stale-legacy',
      heroId: 'hero-leader',
      groupId: 'group-legacy',
      participants: [],
    }])
    ;(mockDb.groupMember.findMany as Mock).mockResolvedValue([
      { heroId: 'hero-leader' },
      { heroId: 'hero-member-one' },
      { heroId: 'hero-member-two' },
    ])
    ;(mockDb.dungeonRun.updateMany as Mock).mockResolvedValue({ count: 1 })

    await recoverStaleDungeonRuns()

    expect(mockDb.groupMember.findMany).toHaveBeenCalledWith({
      where: { groupId: 'group-legacy' },
      select: { heroId: true },
    })
    expect(mockDb.hero.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['hero-leader', 'hero-member-one', 'hero-member-two'] },
        OR: [{ dungeonRegisteredId: 'run-stale-legacy' }, { dungeonRegisteredId: null }],
      },
      data: { dungeonRegisteredId: null, lastResourceRegenerationAt: expect.any(Date) },
    })
  })

  it('releases a departed group member whose reservation still points to the stale run', async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: 'run-stale-departed',
      heroId: 'hero-leader',
      groupId: 'group-current',
      participants: [],
    }])
    ;(mockDb.groupMember.findMany as Mock).mockResolvedValue([
      { heroId: 'hero-leader' },
      { heroId: 'hero-current-member' },
    ])
    ;(mockDb.hero.findMany as Mock).mockResolvedValue([
      { id: 'hero-former-member' },
    ])
    ;(mockDb.dungeonRun.updateMany as Mock).mockResolvedValue({ count: 1 })

    await recoverStaleDungeonRuns()

    expect(mockDb.hero.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['hero-leader', 'hero-current-member', 'hero-former-member'] },
        OR: [{ dungeonRegisteredId: 'run-stale-departed' }, { dungeonRegisteredId: null }],
      },
      data: { dungeonRegisteredId: null, lastResourceRegenerationAt: expect.any(Date) },
    })
  })

  it('does not clear reservations if another worker already finalized the run', async () => {
    ;(mockDb.dungeonRun.findMany as Mock).mockResolvedValue([{
      id: 'run-raced',
      heroId: 'hero-one',
      participants: [{ heroId: 'hero-two' }],
    }])
    ;(mockDb.dungeonRun.updateMany as Mock).mockResolvedValue({ count: 0 })

    await recoverStaleDungeonRuns()

    expect(mockDb.hero.findMany).not.toHaveBeenCalled()
    expect(mockDb.hero.updateMany).not.toHaveBeenCalled()
  })
})
