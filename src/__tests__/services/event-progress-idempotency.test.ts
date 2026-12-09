import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockDb } from '../setup'
import { trackHeroEventProgress } from '@/services/event.service'

describe('dungeon event progress idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.weeklyEvent.findMany.mockResolvedValue([{ id: 'event-1', name: 'Dungeon challenge', type: 'dungeon_challenge' }])
    mockDb.heroEventParticipation.upsert.mockResolvedValue({ progress: 0, target: 5, completed: false })
    mockDb.heroEventParticipation.findUnique.mockResolvedValue({ progress: 0, target: 5, completed: false })
    mockDb.heroEventParticipation.updateMany.mockResolvedValue({ count: 1 })
  })

  it('does not increment personal event progress twice for the same run', async () => {
    mockDb.dungeonRunRewardGrant.create
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({ code: 'P2002' })

    await trackHeroEventProgress('hero-1', 'dungeon', 1, 'run-1')
    await trackHeroEventProgress('hero-1', 'dungeon', 1, 'run-1')

    expect(mockDb.weeklyEvent.findMany).toHaveBeenCalledWith({
      where: {
        type: { in: ['dungeon', 'dungeon_challenge'] },
        isActive: true,
        startsAt: expect.objectContaining({ lte: expect.any(Date) }),
        endsAt: expect.objectContaining({ gte: expect.any(Date) }),
      },
    })
    expect(mockDb.dungeonRunRewardGrant.create).toHaveBeenCalledTimes(2)
    expect(mockDb.dungeonRunRewardGrant.create).toHaveBeenCalledWith({
      data: { runId: 'run-1', heroId: 'hero-1', kind: 'event_progress:event-1:dungeon' },
    })
    expect(mockDb.heroEventParticipation.upsert).toHaveBeenCalledTimes(1)
  })
  it('increments legacy kill-enemies event progress by the actual kill count', async () => {
    mockDb.weeklyEvent.findMany.mockResolvedValue([{ id: 'event-kills', name: 'Enemy hunt', type: 'kill_enemies' }])
    mockDb.heroEventParticipation.upsert.mockResolvedValue({ progress: 3, target: 5, completed: false })

    await trackHeroEventProgress('hero-1', 'invasion', 3, 'run-kills')

    expect(mockDb.heroEventParticipation.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { heroId_eventId: { heroId: 'hero-1', eventId: 'event-kills' } },
      update: {},
      create: expect.objectContaining({ heroId: 'hero-1', eventId: 'event-kills', progress: 0 }),
    }))
    expect(mockDb.heroEventParticipation.updateMany).toHaveBeenCalledWith({
      where: { heroId: 'hero-1', eventId: 'event-kills', completed: false },
      data: { progress: 3 },
    })
  })

  it('does not accumulate progress after the personal event is completed', async () => {
    mockDb.heroEventParticipation.findUnique.mockResolvedValue({
      progress: 5,
      target: 5,
      completed: true,
    })

    await trackHeroEventProgress('hero-1', 'dungeon', 4, 'run-after-completion')

    expect(mockDb.heroEventParticipation.updateMany).not.toHaveBeenCalled()
  })
})
