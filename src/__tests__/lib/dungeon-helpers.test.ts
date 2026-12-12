import { beforeEach, describe, expect, it, vi } from 'vitest'

const { findEnemies, findSkills } = vi.hoisted(() => ({
  findEnemies: vi.fn(),
  findSkills: vi.fn(),
}))

vi.mock('@/lib/db', () => ({
  default: {
    enemy: { findMany: findEnemies },
    skill: { findMany: findSkills },
  },
}))

import { enrichDungeonLevels } from '@/lib/dungeon-helpers'

describe('enrichDungeonLevels', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps an enemy default attack separate from its first learned skill', async () => {
    findEnemies.mockResolvedValue([{
      id: 7,
      name: 'Fire Wraith',
      icon: '👻',
      hp: 100,
      mp: 20,
      atk: 10,
      def: 5,
      dx: 6,
      ag: 4,
      pe: 5,
      level: 3,
      baseLevel: 3,
      position: 'front',
      skillIds: [101],
      damageType: 'physical',
      ai: { type: 'weakest' },
      faction: null,
    }])
    findSkills.mockResolvedValue([{
      id: 101,
      name: 'Fireball',
      icon: '🔥',
      type: 'active',
      effect: 'attack',
      multiplier: 1.5,
      manaCost: 0,
      cooldownRounds: 2,
      formula: { damageType: 'fire', diceCount: 1, diceSides: 6, diceDivisor: 2 },
      attackCategory: 'magic',
      defenseCategory: null,
    }])

    const dungeon = await enrichDungeonLevels({
      id: 1,
      name: 'Test Dungeon',
      levels: [{ number: 1, enemies: [{ id: 7, pos: 'center' }] }],
      epReward: 0,
      goldReward: 0,
      fameReward: 0,
      lootTable: [],
    })

    const enemy = dungeon.levels[0]?.enemies[0]
    expect(enemy).toMatchObject({
      position: 'center',
      skillName: 'Fire Wraith',
      skillIcon: '👻',
      damageType: 'physical',
    })
    expect(enemy?.skills?.[0]).toMatchObject({
      name: 'Fireball',
      icon: '🔥',
      damageType: 'fire',
    })
  })
})
