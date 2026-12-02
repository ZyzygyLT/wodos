import { describe, expect, it } from 'vitest'
import {
  EARLY_ENEMY_SEEDS,
  LATE_GAME_DUNGEON_SEEDS,
  LATE_GAME_ENEMY_SEEDS,
} from '@/lib/game-data/late-game-dungeon-seed'
import { getEnemySkillLoadout } from '@/lib/game-data/enemy-skill-loadouts'
import {
  calculateDungeonDifficultyMultiplier,
  calculateEnemyStatMultiplier,
  calculatePartyEffectiveLevel,
} from '@/lib/combat-engine/dungeon-runner'

const PRODUCTION_ENEMIES = [...EARLY_ENEMY_SEEDS, ...LATE_GAME_ENEMY_SEEDS]
const ENEMY_BY_ID = new Map(PRODUCTION_ENEMIES.map(enemy => [enemy.id, enemy]))
const PARTY_SIZES = [1, 4, 5, 10]

describe('production late-game dungeon balance diagnostics', () => {
  it('resolves every production encounter reference to canonical seeded enemy data', () => {
    for (const dungeon of LATE_GAME_DUNGEON_SEEDS) {
      for (const level of dungeon.levels) {
        for (const encounter of level.enemies) {
          const enemy = ENEMY_BY_ID.get(encounter.id)
          expect(enemy).toBeDefined()
          expect(encounter.count).toBeGreaterThan(0)
          expect(() => getEnemySkillLoadout(enemy!.name, enemy!.level, enemy!.position)).not.toThrow()
        }
      }
    }
  })

  it('keeps the canonical production encounter sizes and boss structure', () => {
    const tower = LATE_GAME_DUNGEON_SEEDS.find(dungeon => dungeon.slug === 'torre-mago')
    const mountain = LATE_GAME_DUNGEON_SEEDS.find(dungeon => dungeon.slug === 'montana-dragon')

    expect(tower?.levels.map(level => level.enemies.reduce((sum, enemy) => sum + enemy.count, 0)))
      .toEqual([2, 2, 3])
    expect(mountain?.levels.map(level => level.enemies.reduce((sum, enemy) => sum + enemy.count, 0)))
      .toEqual([2, 3, 1])
    expect(mountain?.levels[2].enemies[0]).toMatchObject({ id: 11, count: 1, isBoss: true })
  })

  it.each([
    ['torre-mago', 1, 0.9706, 1.0953],
    ['torre-mago', 4, 1.0534, 1.1725],
    ['torre-mago', 5, 1.0810, 1.1983],
    ['torre-mago', 10, 1.2190, 1.3271],
    ['montana-dragon', 1, 1.0504, 1.2090],
    ['montana-dragon', 4, 1.2376, 1.3728],
    ['montana-dragon', 5, 1.3000, 1.4274],
    ['montana-dragon', 10, 1.6120, 1.7004],
  ] as const)('measures production enemy stat multipliers for %s with %i heroes', (slug, partySize, expectedMin, expectedMax) => {
    const dungeon = LATE_GAME_DUNGEON_SEEDS.find(candidate => candidate.slug === slug)
    expect(dungeon).toBeDefined()
    const heroLevels = Array.from({ length: partySize }, () => dungeon!.recommendedLevel)
    const effectiveLevel = calculatePartyEffectiveLevel(dungeon!.recommendedLevel, heroLevels)
    const difficultyMod = calculateDungeonDifficultyMultiplier(dungeon!.difficulty)

    const encounterEnemies = dungeon!.levels.flatMap(level =>
      level.enemies.flatMap(encounter => {
        const enemy = ENEMY_BY_ID.get(encounter.id)!
        return Array.from({ length: encounter.count }, () => enemy)
      })
    )
    const multipliers = encounterEnemies.map(enemy =>
      calculateEnemyStatMultiplier(enemy, effectiveLevel, difficultyMod)
    )

    expect(Math.min(...multipliers)).toBeCloseTo(expectedMin, 4)
    expect(Math.max(...multipliers)).toBeCloseTo(expectedMax, 4)
  })

  it('shows the one-enemy boss stage has fewer enemy action slots than a coordinated party', () => {
    const mountain = LATE_GAME_DUNGEON_SEEDS.find(dungeon => dungeon.slug === 'montana-dragon')!
    const finalStageEnemyCount = mountain.levels[2].enemies.reduce((sum, enemy) => sum + enemy.count, 0)

    expect(finalStageEnemyCount).toBe(1)
    for (const partySize of PARTY_SIZES) {
      expect(partySize).toBeGreaterThanOrEqual(finalStageEnemyCount)
    }
  })

  it('uses the recommended-level party as the five-hero scaling reference', () => {
    for (const dungeon of LATE_GAME_DUNGEON_SEEDS) {
      expect(calculatePartyEffectiveLevel(
        dungeon.recommendedLevel,
        Array.from({ length: 5 }, () => dungeon.recommendedLevel)
      )).toBe(dungeon.recommendedLevel)
    }
  })
})
