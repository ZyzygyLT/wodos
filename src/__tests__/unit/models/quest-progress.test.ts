import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockDb = {
  heroQuest: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    upsert: vi.fn(),
  },
  hero: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  item: { findMany: vi.fn() },
  heroItem: { createMany: vi.fn() },
  quest: { findUnique: vi.fn() },
  notification: { create: vi.fn() },
  dungeonRunRewardGrant: { create: vi.fn() },
  faction: { findUnique: vi.fn() },
  factionRepGrant: { create: vi.fn() },
  heroFactionRep: { upsert: vi.fn(), update: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}

vi.mock('@/lib/db', () => ({ default: mockDb }))
vi.mock('@/lib/analytics/events', () => ({ trackQuestCompleted: vi.fn() }))
const mockLevelUpResult = { leveledUp: true, levelsGained: 1, newLevel: 2, newHpMax: 30, newMpMax: 12, pointsAwarded: 5 }
const mockApplyLevelUpInTransaction = vi.fn<
  (tx: unknown, heroId: string) => Promise<typeof mockLevelUpResult>
>().mockResolvedValue(mockLevelUpResult)
const mockPublishLevelUpEffects = vi.fn<
  (heroId: string, levelUp: typeof mockLevelUpResult, sourceRunId?: string) => void
>()
vi.mock('@/lib/level-up', () => ({
  applyLevelUpInTransaction: (...args: Parameters<typeof mockApplyLevelUpInTransaction>) =>
    mockApplyLevelUpInTransaction(...args),
  publishLevelUpEffects: (...args: Parameters<typeof mockPublishLevelUpEffects>) =>
    mockPublishLevelUpEffects(...args),
}))
vi.mock('@/lib/notifications/emitter', () => ({ sendNotificationPush: vi.fn().mockResolvedValue(undefined) }))
const mockAdjustRepInTransaction = vi.fn().mockResolvedValue(null)
const mockPublishFactionRepEffects = vi.fn().mockResolvedValue(undefined)
vi.mock('@/services/faction.service', () => ({
  adjustRepInTransaction: (...args: Parameters<typeof mockAdjustRepInTransaction>) => mockAdjustRepInTransaction(...args),
  publishFactionRepEffects: (...args: Parameters<typeof mockPublishFactionRepEffects>) => mockPublishFactionRepEffects(...args),
}))
vi.unmock('@/lib/quests/progress')

const { updateQuestProgress } = await import('@/lib/quests/progress')

function getUpdateData(): Record<string, any> {
  return mockDb.heroQuest.update.mock.calls[0][0]?.data ?? {}
}

beforeEach(() => {
  vi.clearAllMocks()
  mockDb.$queryRaw.mockResolvedValue(undefined)
  mockDb.$transaction.mockImplementation(async (callback: (tx: typeof mockDb) => unknown) => callback(mockDb))
  mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })
  mockDb.hero.findFirst.mockResolvedValue({ userId: 'user-1' })
  mockDb.hero.findUnique.mockResolvedValue({ level: 1 })
  mockDb.item.findMany.mockResolvedValue([{ id: 42, slug: 'pocion-vida' }])
  mockDb.heroItem.createMany.mockResolvedValue({ count: 1 })
  mockDb.quest.findUnique.mockResolvedValue(null)
})

describe('updateQuestProgress', () => {
  const baseQuest = {
    id: 'q-1',
    slug: 'test-quest',
    name: 'Test Quest',
    type: 'main',
    chainNext: null,
    objectives: [
      { id: 'o1', type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas', required: 1 },
      { id: 'o2', type: 'total_kills', required: 50 },
    ],
    rewards: { ep: 100, gold: 50, fame: 10, items: ['pocion-vida'] },
  }

  const baseHq = (overrides?: { progress?: Record<string, number>; objectives?: any[] }) => ({
    id: 'hq-1',
    heroId: 'hero-1',
    questId: 'q-1',
    status: 'active',
    progress: overrides?.progress ?? { o1: 0, o2: 0 },
    quest: { ...baseQuest, objectives: overrides?.objectives ?? baseQuest.objectives } as any,
  })

  it('advances dungeon_complete progress when slug matches', async () => {
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq()])
    mockDb.heroQuest.findUnique.mockResolvedValue(baseHq())
    await updateQuestProgress('hero-1', { type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas' })

    expect(mockDb.heroQuest.update).toHaveBeenCalled()
    const data = getUpdateData()
    expect(data.progress.o1).toBe(1)
    expect(data.progress.o2).toBe(0)
  })

  it('does NOT advance progress when slug does not match', async () => {
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq()])
    mockDb.heroQuest.findUnique.mockResolvedValue(baseHq())
    await updateQuestProgress('hero-1', { type: 'dungeon_complete', dungeonSlug: 'ruinas-abandonadas' })

    expect(mockDb.heroQuest.update).not.toHaveBeenCalled()
  })

  it('advances kills progress with correct increment', async () => {
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq()])
    mockDb.heroQuest.findUnique.mockResolvedValue(baseHq())
    await updateQuestProgress('hero-1', { type: 'total_kills', kills: 10 })

    expect(mockDb.heroQuest.update).toHaveBeenCalled()
    const data = getUpdateData()
    expect(data.progress.o2).toBe(10)
  })

  it('does not advance dungeon-scoped kill objectives in another dungeon', async () => {
    const objectives = [{ id: 'forest-kills', type: 'total_kills', dungeonSlug: 'bosque-oscuro', required: 3 }]
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq({ objectives })])
    mockDb.heroQuest.findUnique.mockResolvedValue(baseHq({ objectives }))

    await updateQuestProgress('hero-1', { type: 'total_kills', dungeonSlug: 'cuevas-olvidadas', kills: 3 })

    expect(mockDb.heroQuest.update).not.toHaveBeenCalled()
  })

  it('advances dungeon-scoped kill objectives in their matching dungeon', async () => {
    const objectives = [{ id: 'forest-kills', type: 'total_kills', dungeonSlug: 'bosque-oscuro', required: 3 }]
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq({ objectives })])
    mockDb.heroQuest.findUnique.mockResolvedValue(baseHq({ objectives }))

    await updateQuestProgress('hero-1', { type: 'total_kills', dungeonSlug: 'bosque-oscuro', kills: 2 })

    expect(getUpdateData().progress['forest-kills']).toBe(2)
  })

  it('grants item rewards atomically when an event completes a quest', async () => {
    const objectives = [{ id: 'forest-kills', type: 'total_kills', dungeonSlug: 'bosque-oscuro', required: 3 }]
    const heroQuest = baseHq({ objectives })
    mockDb.heroQuest.findMany.mockResolvedValue([heroQuest])
    mockDb.heroQuest.findUnique.mockResolvedValue(heroQuest)
    mockDb.hero.update.mockResolvedValue({})
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })

    await updateQuestProgress('hero-1', {
      type: 'total_kills', dungeonSlug: 'bosque-oscuro', kills: 3, sourceRunId: 'run-first-step',
    })

    expect(mockDb.item.findMany).toHaveBeenCalledWith({
      where: { slug: { in: ['pocion-vida'] } },
      select: { id: true, slug: true },
    })
    expect(mockDb.heroItem.createMany).toHaveBeenCalledWith({
      data: [{ heroId: 'hero-1', itemId: 42 }],
    })
    expect(mockDb.heroQuest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'hq-1', status: 'active' },
      data: expect.objectContaining({ status: 'completed' }),
    }))
    expect(mockDb.dungeonRunRewardGrant.create).toHaveBeenCalledWith({
      data: { runId: 'run-first-step', heroId: 'hero-1', kind: 'quest_progress:hq-1:total_kills' },
    })
  })

  it('does not grant quest rewards again when the same run event is retried', async () => {
    const objectives = [{ id: 'forest-kills', type: 'total_kills', dungeonSlug: 'bosque-oscuro', required: 3 }]
    const heroQuest = baseHq({ objectives })
    mockDb.heroQuest.findMany.mockResolvedValue([heroQuest])
    mockDb.heroQuest.findUnique.mockResolvedValue(heroQuest)
    mockDb.hero.update.mockResolvedValue({})
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })
    mockDb.dungeonRunRewardGrant.create
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({ code: 'P2002' })

    const event = {
      type: 'total_kills' as const,
      dungeonSlug: 'bosque-oscuro',
      kills: 3,
      sourceRunId: 'run-first-step',
    }

    await updateQuestProgress('hero-1', event)
    await updateQuestProgress('hero-1', event)

    expect(mockDb.dungeonRunRewardGrant.create).toHaveBeenCalledTimes(2)
    expect(mockDb.heroQuest.updateMany).toHaveBeenCalledTimes(1)
    expect(mockDb.hero.update).toHaveBeenCalledTimes(1)
    expect(mockDb.heroItem.createMany).toHaveBeenCalledTimes(1)
    expect(mockDb.heroItem.createMany).toHaveBeenCalledWith({
      data: [{ heroId: 'hero-1', itemId: 42 }],
    })
  })

  it('completes quest via transaction when all objectives are done', async () => {
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq({
      objectives: [{ id: 'o1', type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas', required: 1 }],
    })])
    mockDb.hero.findFirst.mockResolvedValue({ userId: 'user-1' })
    mockDb.heroQuest.findUnique.mockResolvedValue(baseHq({
      objectives: [{ id: 'o1', type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas', required: 1 }],
    }))
    mockDb.heroQuest.update.mockImplementation(async (args: any) => args)
    mockDb.hero.update.mockImplementation(async (args: any) => args)

    await updateQuestProgress('hero-1', { type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas' })

    expect(mockDb.$transaction).toHaveBeenCalled()
    expect(mockApplyLevelUpInTransaction).toHaveBeenCalledWith(mockDb, 'hero-1')
    expect(mockPublishLevelUpEffects).toHaveBeenCalledWith('hero-1', mockLevelUpResult, undefined)
    expect(mockAdjustRepInTransaction).toHaveBeenNthCalledWith(
      1, mockDb, 'hero-1', 1, 10, { sourceType: 'quest_completion', sourceId: expect.stringMatching(/^hq-1:[0-9a-f-]{36}$/) },
    )
    expect(mockAdjustRepInTransaction).toHaveBeenNthCalledWith(
      2, mockDb, 'hero-1', 5, 5, { sourceType: 'quest_completion', sourceId: expect.stringMatching(/^hq-1:[0-9a-f-]{36}$/) },
    )
    expect(mockDb.heroQuest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'hq-1', status: 'active' },
        data: expect.objectContaining({ status: 'completed' }),
      })
    )
    expect(mockDb.heroItem.createMany).toHaveBeenCalledWith({
      data: [{ heroId: 'hero-1', itemId: 42 }],
    })
  })

  it('applies faction reputation and starts the next quest in the reward transaction', async () => {
    const completedQuest = {
      ...baseQuest,
      chainNext: 'follow-up-quest',
      objectives: [{ id: 'o1', type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas', required: 1 }],
    }
    const nextQuest = {
      id: 'q-2',
      objectives: [{ id: 'next-objective', type: 'total_kills', required: 5 }],
    }
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq({ objectives: completedQuest.objectives })])
    mockDb.heroQuest.findUnique.mockResolvedValue({ ...baseHq({ progress: { o1: 1, o2: 50 } }), quest: completedQuest })
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })
    mockDb.heroQuest.update.mockResolvedValue({})
    mockDb.hero.update.mockResolvedValue({})
    mockDb.quest.findUnique.mockResolvedValue(nextQuest)

    await updateQuestProgress('hero-1', { type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas' })

    expect(mockAdjustRepInTransaction).toHaveBeenNthCalledWith(
      1, mockDb, 'hero-1', 1, 10, { sourceType: 'quest_completion', sourceId: expect.stringMatching(/^hq-1:[0-9a-f-]{36}$/) },
    )
    expect(mockAdjustRepInTransaction).toHaveBeenNthCalledWith(
      2, mockDb, 'hero-1', 5, 5, { sourceType: 'quest_completion', sourceId: expect.stringMatching(/^hq-1:[0-9a-f-]{36}$/) },
    )
    expect(mockDb.quest.findUnique).toHaveBeenCalledWith({ where: { slug: 'follow-up-quest' } })
    expect(mockDb.heroQuest.upsert).toHaveBeenCalledWith({
      where: { heroId_questId: { heroId: 'hero-1', questId: 'q-2' } },
      update: {},
      create: { heroId: 'hero-1', questId: 'q-2', progress: { 'next-objective': 0 } },
    })
  })

  it('does not auto-activate a chained quest before its level requirement', async () => {
    const completedQuest = {
      ...baseQuest,
      chainNext: 'follow-up-quest',
      objectives: [{ id: 'o1', type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas', required: 1 }],
    }
    const nextQuest = {
      id: 'q-2',
      levelReq: 2,
      objectives: [{ id: 'next-objective', type: 'total_kills', required: 5 }],
    }
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq({ objectives: completedQuest.objectives })])
    mockDb.heroQuest.findUnique.mockResolvedValue({ ...baseHq({ progress: { o1: 0 } }), quest: completedQuest })
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })
    mockDb.heroQuest.update.mockResolvedValue({})
    mockDb.hero.update.mockResolvedValue({})
    mockDb.quest.findUnique.mockResolvedValue(nextQuest)
    mockDb.hero.findUnique.mockResolvedValue({ level: 1 })

    await updateQuestProgress('hero-1', { type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas' })

    expect(mockDb.hero.findUnique).toHaveBeenCalledWith({
      where: { id: 'hero-1' },
      select: { level: true },
    })
    expect(mockDb.heroQuest.upsert).not.toHaveBeenCalled()
  })

  it('auto-activates a chained quest once its level requirement is met', async () => {
    const completedQuest = {
      ...baseQuest,
      chainNext: 'follow-up-quest',
      objectives: [{ id: 'o1', type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas', required: 1 }],
    }
    const nextQuest = {
      id: 'q-2',
      levelReq: 2,
      objectives: [{ id: 'next-objective', type: 'total_kills', required: 5 }],
    }
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq({ objectives: completedQuest.objectives })])
    mockDb.heroQuest.findUnique.mockResolvedValue({ ...baseHq({ progress: { o1: 0 } }), quest: completedQuest })
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })
    mockDb.heroQuest.update.mockResolvedValue({})
    mockDb.hero.update.mockResolvedValue({})
    mockDb.quest.findUnique.mockResolvedValue(nextQuest)
    mockDb.hero.findUnique.mockResolvedValue({ level: 2 })

    await updateQuestProgress('hero-1', { type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas' })

    expect(mockDb.heroQuest.upsert).toHaveBeenCalledWith({
      where: { heroId_questId: { heroId: 'hero-1', questId: 'q-2' } },
      update: {},
      create: { heroId: 'hero-1', questId: 'q-2', progress: { 'next-objective': 0 } },
    })
  })

  it('grants faction reputation again for a later repeatable quest cycle', async () => {
    const repeatableQuest = {
      ...baseQuest,
      type: 'daily',
      objectives: [{ id: 'daily-kills', type: 'total_kills', required: 1 }],
    }
    const heroQuest = {
      ...baseHq({ objectives: repeatableQuest.objectives }),
      quest: repeatableQuest,
    }
    mockDb.heroQuest.findMany.mockResolvedValue([heroQuest])
    mockDb.heroQuest.findUnique.mockResolvedValue(heroQuest)
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })
    mockDb.hero.update.mockResolvedValue({})

    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-01T12:00:00.000Z'))
      await updateQuestProgress('hero-1', {
        type: 'total_kills', kills: 1, sourceRunId: 'daily-run-1',
      })
      vi.setSystemTime(new Date('2026-12-02T12:00:00.000Z'))
      await updateQuestProgress('hero-1', {
        type: 'total_kills', kills: 1, sourceRunId: 'daily-run-2',
      })
    } finally {
      vi.useRealTimers()
    }

    const sourceIds = mockAdjustRepInTransaction.mock.calls.map(call => call[4].sourceId)
    expect(sourceIds).toHaveLength(2)
    expect(sourceIds[0]).toMatch(/^hq-1:[0-9a-f-]{36}$/)
    expect(sourceIds[1]).toMatch(/^hq-1:[0-9a-f-]{36}$/)
    expect(sourceIds[0]).not.toBe(sourceIds[1])
  })

  it('does not grant automatic quest rewards when another completion already claimed the quest', async () => {
    const objectives = [{ id: 'forest-kills', type: 'total_kills', required: 1 }]
    const heroQuest = baseHq({ objectives })
    mockDb.heroQuest.findMany.mockResolvedValue([heroQuest])
    mockDb.heroQuest.findUnique.mockResolvedValue(heroQuest)
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 0 })

    await updateQuestProgress('hero-1', { type: 'total_kills', kills: 1, sourceRunId: 'run-racing-completion' })

    expect(mockDb.heroQuest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'hq-1', status: 'active' },
    }))
    expect(mockDb.hero.update).not.toHaveBeenCalled()
    expect(mockDb.heroItem.createMany).not.toHaveBeenCalled()
    expect(mockDb.notification.create).not.toHaveBeenCalled()
    expect(mockAdjustRepInTransaction).not.toHaveBeenCalled()
  })

  it('clamps progress to required value', async () => {
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq({
      progress: { o1: 0, o2: 45 },
      objectives: [
        { id: 'o1', type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas', required: 1 },
        { id: 'o2', type: 'total_kills', required: 50 },
      ],
    })])
    mockDb.heroQuest.findUnique.mockResolvedValue(baseHq({
      progress: { o1: 0, o2: 45 },
      objectives: [
        { id: 'o1', type: 'dungeon_complete', dungeonSlug: 'cueva-aranyas', required: 1 },
        { id: 'o2', type: 'total_kills', required: 50 },
      ],
    }))
    await updateQuestProgress('hero-1', { type: 'total_kills', kills: 10 })

    const data = getUpdateData()
    expect(data.progress.o2).toBe(50)
  })

  it('does not advance EP objectives when an expedition grants zero EP', async () => {
    const quest = {
      ...baseQuest,
      objectives: [{ id: 'ep', type: 'ep_total', required: 100 }],
    }
    const heroQuest = baseHq({ progress: { ep: 25 }, objectives: quest.objectives })
    mockDb.heroQuest.findMany.mockResolvedValue([{ ...heroQuest, quest }])
    mockDb.heroQuest.findUnique.mockResolvedValue({ ...heroQuest, quest })

    await updateQuestProgress('hero-1', { type: 'ep_total', value: 0, sourceRunId: 'run-zero-ep' })

    expect(mockDb.heroQuest.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'hq-1' },
      data: { progress: { ep: 25 } },
    }))
  })

  it('ignores non-matching event types', async () => {
    mockDb.heroQuest.findMany.mockResolvedValue([baseHq()])
    await updateQuestProgress('hero-1', { type: 'level', value: 5 })

    expect(mockDb.heroQuest.update).not.toHaveBeenCalled()
  })

  it('rejects a manual completion claim if another request already claimed it', async () => {
    mockDb.heroQuest.findUnique
      .mockResolvedValueOnce({ id: 'hq-1' })
      .mockResolvedValueOnce({
        ...baseHq({ progress: { o1: 1, o2: 50 } }),
        quest: baseQuest,
      })
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 0 })

    const { completeQuestManually } = await import('@/lib/quests/progress')
    const result = await completeQuestManually('hero-1', 'q-1')

    expect(result).toEqual({ error: 'already_completed' })
    expect(mockDb.hero.update).not.toHaveBeenCalled()
    expect(mockDb.heroItem.createMany).not.toHaveBeenCalled()
    expect(mockDb.notification.create).not.toHaveBeenCalled()
    expect(mockAdjustRepInTransaction).not.toHaveBeenCalled()
  })

  it('completes a manually claimed quest with rewards, reputation, and chain activation atomically', async () => {
    const completedQuest = { ...baseQuest, chainNext: 'follow-up-quest' }
    const nextQuest = {
      id: 'q-2',
      objectives: [{ id: 'next-objective', type: 'total_kills', required: 5 }],
    }
    mockDb.heroQuest.findUnique.mockResolvedValue({ ...baseHq({ progress: { o1: 1, o2: 50 } }), quest: completedQuest })
    mockDb.heroQuest.updateMany.mockResolvedValue({ count: 1 })
    mockDb.hero.update.mockResolvedValue({})
    mockDb.quest.findUnique.mockResolvedValue(nextQuest)

    const { completeQuestManually } = await import('@/lib/quests/progress')
    const result = await completeQuestManually('hero-1', 'q-1')

    expect(result).not.toHaveProperty('error')
    expect(mockDb.$transaction).toHaveBeenCalled()
    expect(mockDb.heroQuest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'hq-1', status: 'active' },
      data: expect.objectContaining({ status: 'completed' }),
    }))
    expect(mockDb.hero.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'hero-1' },
      data: expect.objectContaining({
        epTotal: { increment: 100 },
        gold: { increment: 50 },
        fame: { increment: 10 },
      }),
    }))
    expect(mockDb.heroItem.createMany).toHaveBeenCalledWith({
      data: [{ heroId: 'hero-1', itemId: 42 }],
    })
    expect(mockApplyLevelUpInTransaction).toHaveBeenCalledWith(mockDb, 'hero-1')
    expect(mockAdjustRepInTransaction).toHaveBeenCalledWith(
      mockDb, 'hero-1', 1, 10, { sourceType: 'quest_completion', sourceId: expect.stringMatching(/^hq-1:[0-9a-f-]{36}$/) },
    )
    expect(mockDb.heroQuest.upsert).toHaveBeenCalledWith({
      where: { heroId_questId: { heroId: 'hero-1', questId: 'q-2' } },
      update: {},
      create: { heroId: 'hero-1', questId: 'q-2', progress: { 'next-objective': 0 } },
    })
    expect(mockPublishLevelUpEffects).toHaveBeenCalledWith('hero-1', mockLevelUpResult, undefined)
  })

})
