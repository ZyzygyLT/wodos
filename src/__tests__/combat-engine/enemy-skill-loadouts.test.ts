import { describe, expect, it } from 'vitest'
import { CUEVAS_OLVIDADAS_SEED, STARTER_ENEMY_SEEDS } from '@/lib/game-data/starter-dungeon-seed'
import { EARLY_ENEMY_SEEDS, LATE_GAME_ENEMY_SEEDS } from '@/lib/game-data/late-game-dungeon-seed'
import { ENEMY_SKILL_SEEDS } from '@/lib/game-data/enemy-skill-seed'
import {
  ENEMY_SKILL_LOADOUTS,
  getEnemySkillLoadout,
} from '@/lib/game-data/enemy-skill-loadouts'

describe('seeded enemy skill loadouts', () => {
  it('provides AGI and PER inputs for initiative on every production enemy', () => {
    const productionEnemies = [
      ...STARTER_ENEMY_SEEDS,
      ...EARLY_ENEMY_SEEDS,
      ...LATE_GAME_ENEMY_SEEDS,
    ]

    expect(productionEnemies.length).toBeGreaterThan(0)
    for (const enemy of productionEnemies) {
      expect(Number.isFinite(enemy.ag), `${enemy.name} must define AGI`).toBe(true)
      expect(Number.isFinite(enemy.pe), `${enemy.name} must define PER`).toBe(true)
    }
  })

  it('defines a loadout for every seeded enemy identity', () => {
    const seededNames = [
      ...STARTER_ENEMY_SEEDS.map(enemy => enemy.name),
      'Murciélago Gigante',
      'Escorpión de Arena',
      'Esqueleto Guerrero',
      'Espectro Menor',
      'Troll del Pantano',
      'Araña Sombría',
      'Gólem de Piedra',
      'Nigromante',
      'Dragón Joven',
      'Caballero Oscuro',
      'Elemental de Hielo',
      'Trampa de Pinchos',
      'Trampa de Fuego',
      'Trampa de Veneno',
    ].sort()

    expect(Object.keys(ENEMY_SKILL_LOADOUTS).sort()).toEqual(seededNames)
  })

  it('preserves the cave bats center formation behind the front-line scorpions', () => {
    for (const level of CUEVAS_OLVIDADAS_SEED.levels) {
      const bats = level.enemies.find(enemy => enemy.id === 3)
      expect(bats?.pos).toBe('center')
    }

    expect(CUEVAS_OLVIDADAS_SEED.levels[1].enemies.find(enemy => enemy.id === 4)?.pos).toBe('front')
    expect(CUEVAS_OLVIDADAS_SEED.levels[2].enemies.find(enemy => enemy.id === 4)?.pos).toBe('front')
  })

  it('references only offensive skills present in the class-independent enemy skill seed', () => {
    const seededSkillSlugs = new Set(ENEMY_SKILL_SEEDS.map(skill => skill.slug))
    for (const loadout of Object.values(ENEMY_SKILL_LOADOUTS)) {
      for (const slug of loadout.offensiveSkillSlugs) {
        expect(seededSkillSlugs.has(slug)).toBe(true)
      }
    }
  })

  it('uses enemy-specific abilities for matching creature identities', () => {
    expect(getEnemySkillLoadout('Lobo Hambriento', 1, 'front').offensiveSkillSlugs)
      .toEqual(['garras-afiladas'])
    expect(getEnemySkillLoadout('Oso Menor', 2, 'front').offensiveSkillSlugs)
      .toEqual(['mordisco'])
    expect(getEnemySkillLoadout('Murciélago Gigante', 2, 'center').offensiveSkillSlugs)
      .toEqual(['ala-vengativa'])
    expect(getEnemySkillLoadout('Araña Sombría', 7, 'center').offensiveSkillSlugs)
      .toEqual(['escupir-veneno'])
    expect(getEnemySkillLoadout('Dragón Joven', 15, 'front').offensiveSkillSlugs)
      .toEqual(['aliento-dragon'])
  })

  it('does not give unrelated class attacks to the golem or ice elemental', () => {
    expect(getEnemySkillLoadout('Gólem de Piedra', 10, 'front').offensiveSkillSlugs).toEqual([])
    expect(getEnemySkillLoadout('Elemental de Hielo', 9, 'rear').offensiveSkillSlugs).toEqual([])
  })

  it('keeps the legacy defensive defaults and initiative passives', () => {
    expect(getEnemySkillLoadout('Elemental de Hielo', 9, 'rear').defensiveSkillSlugs)
      .toEqual(['escudo-magico'])
    expect(getEnemySkillLoadout('Trampa de Fuego', 5, 'center').defensiveSkillSlugs)
      .toEqual(['esquivar'])
    expect(getEnemySkillLoadout('Lobo Hambriento', 1, 'front').hasInitiativeSkill).toBe(true)
    expect(getEnemySkillLoadout('Araña Sombría', 7, 'center').hasInitiativeSkill).toBe(true)
  })

  it('fails fast when a new enemy has no explicit loadout', () => {
    expect(() => getEnemySkillLoadout('Enemigo sin configurar', 1, 'front'))
      .toThrow('No skill loadout configured')
  })
})
