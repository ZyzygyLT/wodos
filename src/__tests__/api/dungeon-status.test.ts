import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { auth } from '@/auth'
import { getActiveHeroByUserId } from '@/lib/hero-utils'
import { mockDb } from '../setup'

vi.mock('@/lib/hero-utils', async () => {
  const actual = await vi.importActual<typeof import('@/lib/hero-utils')>('@/lib/hero-utils')
  return { ...actual, getActiveHeroByUserId: vi.fn() }
})

describe('GET /api/dungeon/status', () => {
  afterEach(() => vi.useRealTimers())

  beforeEach(() => {
    vi.clearAllMocks()
    ;(auth as Mock).mockResolvedValue({ user: { id: 'user-1' } })
    ;(getActiveHeroByUserId as Mock).mockResolvedValue({ id: 'hero-1' })
  })

  it('returns idle when the hero has no expedition history', async () => {
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue(null)
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'idle' })
  })

  it('finds a shared expedition when the active hero is a non-leader participant', async () => {
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue({
      id: 'run-group',
      heroId: 'hero-leader',
      status: 'registered',
      registeredAt: new Date('2026-11-27T10:30:00.000Z'),
      dungeon: { id: 4, name: 'Crypt', isInstant: false },
    })
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(mockDb.dungeonRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        OR: [
          { heroId: 'hero-1' },
          { participants: { some: { heroId: 'hero-1' } } },
        ],
      },
      orderBy: { createdAt: 'desc' },
      include: expect.objectContaining({
        dungeon: true,
        participants: { select: { heroId: true } },
        postProcessing: { select: { payload: true } },
      }),
    }))
    expect(data).toEqual(expect.objectContaining({
      status: 'registered',
      runId: 'run-group',
      dungeon: 'Crypt',
    }))
  })

  it('returns the departure slot assigned after the registration time', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-27T13:00:00.000Z'))
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue({
      id: 'run-registered',
      status: 'registered',
      registeredAt: new Date('2026-11-27T10:30:00.000Z'),
      dungeon: { id: 4, name: 'Crypt', scheduledTimes: ['02:00', '06:00', '10:00', '14:00', '18:00', '22:00'] },
    })
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    const data = await response.json()
    expect(response.status).toBe(200)
    expect(data).toEqual(expect.objectContaining({
      status: 'registered',
      runId: 'run-registered',
      dungeon: 'Crypt',
      nextRunAt: '2026-11-27T14:00:00.000Z',
    }))
  })

  it('does not move a due registered expedition to the following slot', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-27T14:05:00.000Z'))
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue({
      id: 'run-due',
      status: 'registered',
      registeredAt: new Date('2026-11-27T10:30:00.000Z'),
      dungeon: { id: 4, name: 'Crypt', scheduledTimes: ['02:00', '06:00', '10:00', '14:00', '18:00', '22:00'] },
    })
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    const data = await response.json()
    expect(response.status).toBe(200)
    expect(data.nextRunAt).toBe('2026-11-27T14:00:00.000Z')
  })

  it('returns the run identifier while the expedition is being resolved', async () => {
    const completesAt = new Date('2026-11-27T01:00:00.000Z')
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue({
      id: 'run-running',
      status: 'running',
      completesAt,
      dungeon: { id: 4, name: 'Crypt', scheduledTimes: [] },
    })
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    const data = await response.json()
    expect(response.status).toBe(200)
    expect(data).toEqual({
      status: 'running', runId: 'run-running', dungeon: 'Crypt',
      completesAt: completesAt.toISOString(),
    })
  })

  it('labels a failed run without a combat result as an execution failure', async () => {
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue({
      id: 'run-failed',
      status: 'failed',
      result: null,
      groupId: null,
      heroId: 'hero-1',
      participants: [],
      postProcessing: null,
      dungeon: { id: 4, name: 'Crypt' },
    })
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    const data = await response.json()
    expect(response.status).toBe(200)
    expect(data).toEqual(expect.objectContaining({
      status: 'failed',
      runId: 'run-failed',
      result: 'execution_failed',
    }))
  })

  it('returns only the active participant reward share and their loot for a group run', async () => {
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue({
      id: 'run-group-done',
      heroId: 'hero-leader',
      groupId: 'group-1',
      status: 'done',
      result: 'victory',
      levelsCleared: 3,
      epGained: 240,
      goldGained: 90,
      fameGained: 11,
      loot: [
        { itemId: 9, qty: 1, heroId: 'hero-1' },
        { itemId: 10, qty: 2, heroId: 'hero-2' },
      ],
      participants: [{ heroId: 'hero-1' }, { heroId: 'hero-2' }],
      postProcessing: { payload: { result: {
        epGained: 240, goldGained: 90, fameGained: 11,
        heroesFinalState: [{ id: 'hero-1' }, { id: 'hero-2' }],
      } } },
      dungeon: { id: 4, name: 'Crypt' },
    })
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data).toEqual({
      status: 'done',
      runId: 'run-group-done',
      result: 'victory',
      dungeon: 'Crypt',
      levelsCleared: 3,
      epGained: 120,
      goldGained: 45,
      fameGained: 6,
      rewardsAvailable: true,
      loot: [{ itemId: 9, qty: 1, heroId: 'hero-1' }],
    })
  })

  it('does not expose a legacy group total when individual settlement data is unavailable', async () => {
    ;(mockDb.dungeonRun.findFirst as Mock).mockResolvedValue({
      id: 'legacy-group-run',
      heroId: 'hero-leader',
      groupId: 'group-1',
      status: 'done',
      result: 'victory',
      levelsCleared: 2,
      epGained: 100,
      goldGained: 50,
      fameGained: 10,
      loot: [{ itemId: 9, qty: 1, heroId: 'hero-1' }],
      participants: [{ heroId: 'hero-1' }, { heroId: 'hero-2' }],
      postProcessing: null,
      dungeon: { id: 4, name: 'Crypt' },
    })
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    const data = await response.json()

    expect(data).toEqual(expect.objectContaining({
      epGained: null,
      goldGained: null,
      fameGained: null,
      rewardsAvailable: false,
      loot: [{ itemId: 9, qty: 1, heroId: 'hero-1' }],
    }))
  })

  it('returns 401 when unauthenticated', async () => {
    ;(auth as Mock).mockResolvedValue(null)
    const { GET } = await import('@/app/api/dungeon/status/route')
    const response = await GET()
    expect(response.status).toBe(401)
  })
})
