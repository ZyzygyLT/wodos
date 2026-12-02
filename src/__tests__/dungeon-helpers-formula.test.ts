import { describe, expect, it } from 'vitest'
import { buildHeroData, normalizeConsumableStats, normalizeLegacyCombatFormula, normalizeEnemyCombatSkillFormula } from '@/lib/dungeon-helpers'
import { ENEMY_SKILL_SEEDS } from '@/lib/game-data/enemy-skill-seed'
import { LATE_GAME_ENEMY_SEEDS } from '@/lib/game-data/late-game-dungeon-seed'
import { evaluateFormula } from '@/lib/combat-engine/formulas'
import { buildEnemyCombatAttributes } from '@/lib/combat-engine/dungeon-runner'

const legacyFormula = {
  damageType: 'physical',
  diceCount: 1,
  diceSides: 6,
  diceDivisor: 2,
}

describe('normalizeLegacyCombatFormula', () => {
  it('restores a strength-based melee formula and applies the legacy skill multiplier', () => {
    const formula = normalizeLegacyCombatFormula(
      legacyFormula,
      'attack',
      ['melee'],
      1.2,
      { st: 16, ag: 5, dx: 7 },
    )

    expect(formula?.attrCoeffs).toEqual({ st: 1.44, dx: 0.72 })
    expect(formula?.skillRankCoeff).toBe(0)
    expect(formula?.flatBonus).toBe(0)
  })

  it('uses agility for an agile melee hero', () => {
    const formula = normalizeLegacyCombatFormula(
      legacyFormula,
      'attack',
      ['melee'],
      1.3,
      { st: 5, ag: 14, dx: 11 },
    )

    expect(formula?.attrCoeffs).toEqual({ ag: 1.56, dx: 0.78 })
  })

  it('uses dexterity and perception for ranged attacks', () => {
    const formula = normalizeLegacyCombatFormula(
      legacyFormula,
      'attack',
      ['ranged'],
      1.3,
      { dx: 14, pe: 7 },
    )

    expect(formula?.attrCoeffs).toEqual({ dx: 1.56, pe: 0.78 })
  })

  it('uses intelligence and willpower for magic attacks', () => {
    const formula = normalizeLegacyCombatFormula(
      { ...legacyFormula, damageType: 'arcane' },
      'attack',
      ['magic'],
      1.3,
      { in: 19, wi: 9 },
    )

    expect(formula?.attrCoeffs).toEqual({ in: 1.56, wi: 0.78 })
  })

  it('preserves formulas that already define an attribute-based damage model', () => {
    const explicitFormula = {
      attrCoeffs: { st: 2 },
      skillRankCoeff: 1,
      diceSides: 6,
      diceCount: 1,
      flatBonus: 3,
    }

    expect(
      normalizeLegacyCombatFormula(explicitFormula, 'attack', ['melee'], 2, { st: 10, dx: 5 }),
    ).toBe(explicitFormula)
  })

  it('does not alter support formulas', () => {
    const healFormula = { healPct: 25, damageType: 'light' }

    expect(
      normalizeLegacyCombatFormula(healFormula, 'heal', ['heal'], 1, { in: 10, wi: 10 }),
    ).toBe(healFormula)
  })
})


describe('normalizeEnemyCombatSkillFormula for production-seeded enemies', () => {
  it('builds a non-zero attribute formula for the Dragon Young AoE skill', () => {
    const dragon = LATE_GAME_ENEMY_SEEDS.find(enemy => enemy.name === 'Dragón Joven')!
    const breath = ENEMY_SKILL_SEEDS.find(skill => skill.slug === 'aliento-dragon')!
    const formula = normalizeEnemyCombatSkillFormula(dragon, breath)
    const attributes = buildEnemyCombatAttributes(dragon)

    expect(attributes).toMatchObject({ in: 25, wi: 23 })
    expect(formula?.attrCoeffs).toEqual({ in: 2.4, wi: 1.2 })
    expect(evaluateFormula(formula, attributes, 1, { next: () => 0.5 }).base).toBeGreaterThan(0)
  })

  it('normalizes the seeded melee and ranged enemy abilities from their actual combat attributes', () => {
    const troll = LATE_GAME_ENEMY_SEEDS.find(enemy => enemy.name === 'Troll del Pantano')!
    const bite = ENEMY_SKILL_SEEDS.find(skill => skill.slug === 'mordisco')!
    const biteFormula = normalizeEnemyCombatSkillFormula(troll, bite)
    expect(biteFormula?.attrCoeffs).toEqual({ st: 1.56, dx: 0.78 })

    const spider = LATE_GAME_ENEMY_SEEDS.find(enemy => enemy.name === 'Araña Sombría')!
    const poison = ENEMY_SKILL_SEEDS.find(skill => skill.slug === 'escupir-veneno')!
    const poisonFormula = normalizeEnemyCombatSkillFormula(spider, poison)
    expect(poisonFormula?.attrCoeffs).toEqual({ dx: 1.44, pe: 0.72 })
  })

  it('keeps explicitly authored formula coefficients unchanged', () => {
    const dragon = LATE_GAME_ENEMY_SEEDS.find(enemy => enemy.name === 'Dragón Joven')!
    const explicitSkill = {
      effect: 'attack',
      multiplier: 1,
      tags: ['magic'],
      formula: { attrCoeffs: { in: 3 }, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 7 },
    }
    expect(normalizeEnemyCombatSkillFormula(dragon, explicitSkill)).toBe(explicitSkill.formula)
  })
})

describe('normalizeConsumableStats', () => {
  it('maps the seeded health potion field to combat healing', () => {
    expect(normalizeConsumableStats({ heal: 50 })).toEqual({ healHp: 50 })
  })

  it('maps the seeded mana potion field to combat mana recovery', () => {
    expect(normalizeConsumableStats({ mana: 30 })).toEqual({ healMp: 30 })
  })

  it('preserves current fields and rejects non-consumable stats', () => {
    expect(normalizeConsumableStats({ healHp: 25, healMp: 10 })).toEqual({ healHp: 25, healMp: 10 })
    expect(normalizeConsumableStats({ armor: 4 })).toBeNull()
  })
})


describe('buildHeroData expedition HP', () => {
  const hero = {
    id: 'hero-expedition-hp',
    name: 'Expedition Hero',
    level: 1,
    attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
    hpMax: 100,
    mpMax: 40,
    hpCurrent: 0,
    mpCurrent: 20,
    gold: 0,
    skills: [],
    items: [],
    combatProfiles: [],
  }

  it('preserves persisted HP and MP when preparing a new expedition', async () => {
    const partiallyRecoveredHero = { ...hero, hpCurrent: 55, mpCurrent: 13 }
    const combatHero = await buildHeroData(partiallyRecoveredHero, null)
    expect(combatHero.hpCurrent).toBe(55)
    expect(combatHero.mpCurrent).toBe(13)
  })

  it('keeps depleted HP at zero so expedition registration can reject a downed hero', async () => {
    const combatHero = await buildHeroData(hero, null)
    expect(combatHero.hpCurrent).toBe(0)
  })

  it('restores carried expedition HP without changing the outside hero record', async () => {
    const combatHero = await buildHeroData(hero, null, { hpCurrent: 37 })
    expect(combatHero.hpCurrent).toBe(37)
    expect(hero.hpCurrent).toBe(0)
  })
})
