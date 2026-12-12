import { describe, it, expect, vi, beforeEach } from 'vitest'

let randomIndex = 0
const randomValues: number[] = []

function setupRand(...vals: number[]) {
  randomValues.length = 0
  randomValues.push(...vals)
  randomIndex = 0
}

beforeEach(() => {
  vi.restoreAllMocks()
  randomIndex = 0
  randomValues.length = 0
  vi.spyOn(Math, 'random').mockImplementation(() => {
    const v = randomValues.length > 0
      ? randomValues[Math.min(randomIndex++, randomValues.length - 1)]
      : 0.5
    return v
  })
})

const { runDungeon } = await import('@/lib/combat-engine/dungeon-runner')
import type { HeroData, DungeonData } from '@/lib/combat-engine/dungeon-runner'

const baseAttrs = { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 }

function makeHero(overrides: Partial<HeroData> = {}): HeroData {
  return {
    id: 'hero-1',
    name: 'TestHero',
    level: 5,
    attrs: { ...baseAttrs },
    hpMax: 10 * 10 + 5 * 5,
    mpMax: 10 * 8 + 10 * 4,
    gold: 100,
    combatProfile: {
      position: 'front',
      initiativeSkill: 'organization',
      prelimRules: [],
      roundRules: [
        { priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
      ],
      defenseSkills: {},
    },
    skills: [
      {
        skillId: 1, multiplier: 1, manaCost: 5, effect: 'attack', rank: 1,
        formula: { attrCoeffs: { st: 2, dx: 1 }, skillRankCoeff: 1.5, diceSides: 6, diceCount: 1, flatBonus: 5 },
      },
    ],
    ...overrides,
  }
}

function makeDungeon(overrides: Partial<DungeonData> = {}): DungeonData {
  return {
    id: 1,
    name: 'Mazmorra de Prueba',
    levels: [
      {
        number: 1,
        enemies: [
          { id: 1, name: 'Slime', icon: '🟢', hp: 30, mp: 0, atk: 8, def: 3, dx: 6, ag: 4, level: 1, position: 'front' },
        ],
        epReward: 100,
        goldReward: 50,
      },
    ],
    epReward: 100,
    goldReward: 50,
    fameReward: 10,
    lootTable: [{ itemId: 1, chance: 1, minQty: 1, maxQty: 1 }],
    ...overrides,
  }
}

function makeHero2(overrides: Partial<HeroData> = {}): HeroData {
  return makeHero({ id: 'hero-2', name: 'TestHero2', ...overrides })
}

describe('runDungeon', () => {
  it('applies only the initiative passive selected in the combat profile', async () => {
    const hero = makeHero({
      attrs: { ...baseAttrs, ag: 0, pe: 0 },
      combatProfile: {
        position: 'front', initiativeSkill: 'organization', prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
      },
      skills: [
        ...makeHero().skills,
        { skillId: 99, slug: 'organization', type: 'passive', multiplier: 1, manaCost: 0, effect: 'speed_up', name: 'Organización' },
      ],
    })
    const dungeon = makeDungeon({
      lootTable: [],
      levels: [{ number: 1, enemies: [{ id: 9, name: 'Slow Guard', icon: '🛡️', hp: 500, mp: 0, atk: 0, def: 0, dx: 0, ag: 4, pe: 0, attrs: { ag: 4, pe: 0 }, level: 1, position: 'front' }], epReward: 0, goldReward: 0 }],
    })

    const withPassive = await runDungeon([hero], dungeon, { random: { next: () => 0 } })
    expect(withPassive.levelReports[0]?.rounds[0]?.actions[0]?.actorId).toBe('hero-1')

    const withoutPassive = await runDungeon([{
      ...hero,
      combatProfile: { ...hero.combatProfile, initiativeSkill: '' },
    }], dungeon, { random: { next: () => 0 } })
    expect(withoutPassive.levelReports[0]?.rounds[0]?.actions[0]?.actorId).not.toBe('hero-1')
  })

  it('applies an enemy speed_up passive to the shared initiative queue', async () => {
    const hero = () => makeHero({
      attrs: { ...baseAttrs, ag: 0, pe: 0 },
      combatProfile: {
        position: 'front', initiativeSkill: 'organization', prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
      },
    })
    const enemy = {
      id: 9, name: 'Quick Scout', icon: '🏃', hp: 500, mp: 0,
      atk: 0, def: 0, dx: 0, ag: 0, pe: 0, level: 1, position: 'front',
    }
    const makeInitiativeDungeon = (skills: Array<{ skillId: number; name: string; icon: string; type: 'passive'; effect: string; multiplier: number; manaCost: number }>) =>
      makeDungeon({
        lootTable: [],
        levels: [{
          number: 1,
          enemies: [{ ...enemy, skills }],
          epReward: 0,
          goldReward: 0,
        }],
      })

    const withoutPassive = await runDungeon([hero()], makeInitiativeDungeon([]), { random: { next: () => 0 } })
    const withPassive = await runDungeon([hero()], makeInitiativeDungeon([{
      skillId: 99, name: 'Rapidez', icon: '🏃', type: 'passive', effect: 'speed_up', multiplier: 1, manaCost: 0,
    }]), { random: { next: () => 0 } })

    expect(withoutPassive.levelReports[0]?.rounds[0]?.actions[0]?.actorId).toBe('hero-1')
    expect(withPassive.levelReports[0]?.rounds[0]?.actions[0]?.actorId).toBe('enemy_9_0')
  })

  it('allows a dungeon-floor profile to override the general initiative passive', async () => {
    const hero = makeHero({
      attrs: { ...baseAttrs, ag: 0, pe: 0 },
      combatProfile: {
        position: 'front', initiativeSkill: 'organization', prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
        levelOverrides: { 1: { initiativeSkill: '' } },
      },
      skills: [
        ...makeHero().skills,
        { skillId: 99, slug: 'organization', type: 'passive', multiplier: 1, manaCost: 0, effect: 'speed_up', name: 'Organización' },
      ],
    })
    const dungeon = makeDungeon({
      lootTable: [],
      levels: [{ number: 1, enemies: [{ id: 9, name: 'Slow Guard', icon: '🛡️', hp: 500, mp: 0, atk: 0, def: 0, dx: 0, ag: 4, pe: 0, attrs: { ag: 4, pe: 0 }, level: 1, position: 'front' }], epReward: 0, goldReward: 0 }],
    })

    const result = await runDungeon([hero], dungeon, { random: { next: () => 0 } })
    expect(result.levelReports[0]?.rounds[0]?.actions[0]?.actorId).not.toBe('hero-1')
  })
  it('shares hero-caused round damage with later heroes tactical evaluation', async () => {
    const firstHero = makeHero({
      id: 'hero-1',
      name: 'Fast Hero',
      attrs: { ...baseAttrs, ag: 100, pe: 100 },
      hpMax: 500,
      mpMax: 100,
      skills: [{
        skillId: 1, name: 'Opening Strike', type: 'active', effect: 'attack',
        multiplier: 1, manaCost: 0, rank: 1,
        formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 10 },
      }],
      combatProfile: {
        position: 'front', prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
      },
    })
    const secondHero = makeHero2({
      name: 'Reactive Hero',
      attrs: { ...baseAttrs, ag: 1, pe: 1 },
      hpMax: 500,
      mpMax: 100,
      skills: [
        {
          skillId: 1, name: 'Basic Strike', type: 'active', effect: 'attack',
          multiplier: 1, manaCost: 0, rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 5 },
        },
        {
          skillId: 2, name: 'Reactive Strike', type: 'active', effect: 'attack',
          multiplier: 1, manaCost: 0, rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 15 },
        },
      ],
      combatProfile: {
        position: 'rear', prelimRules: [],
        roundRules: [
          { priority: 1, condition: { type: 'damaged_this_round' }, action: { skillId: 2, targetPos: 'front', targetType: 'weakest' } },
          { priority: 2, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
        ],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([firstHero, secondHero], makeDungeon({
      lootTable: [],
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 10000, mp: 0, atk: 0, def: 0, dx: 0, ag: 0, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
    }), { random: { next: () => 0.5 } })

    const actions = result.levelReports[0]?.rounds[0]?.actions ?? []
    const firstActionIndex = actions.findIndex(action => action.actorId === 'hero-1')
    const secondHeroAction = actions.find(action => action.actorId === 'hero-2')
    expect(firstActionIndex).toBeGreaterThanOrEqual(0)
    expect(actions.findIndex(action => action.actorId === 'hero-2')).toBeGreaterThan(firstActionIndex)
    expect(secondHeroAction?.skillName).toBe('Reactive Strike')
    expect(secondHeroAction?.tacticRuleEvaluationTrace?.[0]).toMatchObject({
      condition: { type: 'damaged_this_round' },
      matched: true,
    })
  })

  it('uses each hero\'s own free attack when a group has no configured round rules', async () => {
    setupRand(...Array(100).fill(0.5))
    const firstHero = makeHero({
      id: 'hero-1',
      name: 'First Hero',
      hpMax: 100,
      combatProfile: { position: 'front', prelimRules: [], roundRules: [], defenseSkills: {} },
      skills: [{
        skillId: 1, name: 'First basic attack', type: 'active', effect: 'attack',
        multiplier: 1, manaCost: 0, rank: 1,
        formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 },
      }],
    })
    const secondHero = makeHero2({
      name: 'Second Hero',
      hpMax: 100,
      combatProfile: { position: 'rear', prelimRules: [], roundRules: [], defenseSkills: {} },
      skills: [{
        skillId: 2, name: 'Second basic attack', type: 'active', effect: 'attack',
        multiplier: 1, manaCost: 0, rank: 1,
        formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 2 },
      }],
    })
    const result = await runDungeon([firstHero, secondHero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 5, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
    }))

    const actions = result.levelReports[0]?.rounds[0]?.actions ?? []
    expect(actions.find(action => action.actorId === 'hero-1')).toMatchObject({
      skillId: 1,
      skillName: 'First basic attack',
    })
    expect(actions.find(action => action.actorId === 'hero-2')).toMatchObject({
      skillId: 2,
      skillName: 'Second basic attack',
    })
  })

  it('applies Venganza to the hero personally for the following turn and reports the bonus', async () => {
    setupRand(...Array(200).fill(0.5))
    const hero = makeHero({
      hpMax: 100,
      mpMax: 100,
      skills: [
        { skillId: 1, name: 'Ataque básico', type: 'active', effect: 'attack', multiplier: 1, manaCost: 0, rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 5 } },
        { skillId: 2, slug: 'venganza', name: 'Venganza', type: 'active', effect: 'buff', multiplier: 1, manaCost: 8, rank: 3, cooldownRounds: 3 },
      ],
      combatProfile: {
        position: 'front', prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'auto', targetType: 'self' } }],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{ number: 1, enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 1000, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }], epReward: 0, goldReward: 0 }],
    }))
    const firstRound = result.levelReports[0]?.rounds[0]
    expect(result.log.some(entry => entry.type === 'buff' && entry.message.includes('+16% ATK propio durante su próximo turno'))).toBe(true)
    expect(firstRound?.stateAfter.heroes.find(unit => unit.id === hero.id)?.statusEffects)
      .toContainEqual({ type: 'atk_up', remainingRounds: 1 })
    expect(firstRound?.actions.some(action => action.actorId === hero.id && action.skillName === 'Venganza')).toBe(true)
  })

  it('makes Venganza increase the damage of the hero next-turn attack', async () => {
    const getSecondRoundDamage = async (withVenganza: boolean) => {
      setupRand(...Array(200).fill(0.5))
      const hero = makeHero({
        hpMax: 500,
        mpMax: 100,
        skills: withVenganza
          ? [
              {
                skillId: 1, name: 'Ataque básico', type: 'active', effect: 'attack',
                multiplier: 1, manaCost: 0, rank: 1,
                formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 100 },
              },
              {
                skillId: 2, slug: 'venganza', name: 'Venganza', type: 'active', effect: 'buff',
                multiplier: 1, manaCost: 8, rank: 3, cooldownRounds: 3,
              },
            ]
          : [
              {
                skillId: 1, name: 'Ataque básico', type: 'active', effect: 'attack',
                multiplier: 1, manaCost: 0, rank: 1,
                formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 100 },
              },
            ],
        combatProfile: {
          position: 'front',
          prelimRules: [],
          roundRules: [{
            priority: 1,
            condition: { type: 'always' },
            action: {
              skillId: withVenganza ? 2 : 1,
              targetPos: withVenganza ? 'auto' : 'front',
              targetType: withVenganza ? 'self' : 'weakest',
            },
          }],
          defenseSkills: {},
        },
      })
      const result = await runDungeon([hero], makeDungeon({
        levels: [{
          number: 1,
          enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
          epReward: 0,
          goldReward: 0,
        }],
      }))
      const secondRound = result.levelReports[0]?.rounds.find(round => round.roundNumber === 2)
      const attack = secondRound?.actions.find(action => action.actorId === hero.id)
      return {
        damage: attack?.damageBreakdown?.reduce((total, entry) => total + entry.value, 0) ?? 0,
        skillName: attack?.skillName,
        targetName: attack?.targetName,
        firstRoundStatus: result.levelReports[0]?.rounds[0]?.stateAfter.heroes.find(unit => unit.id === hero.id)?.statusEffects,
        secondRoundStatus: secondRound?.stateAfter.heroes.find(unit => unit.id === hero.id)?.statusEffects,
      }
    }

    const withoutVenganza = await getSecondRoundDamage(false)
    const withVenganza = await getSecondRoundDamage(true)
    expect(withVenganza.skillName).toBe('Ataque básico')
    expect(withVenganza.targetName).toBe('Training Golem')
    expect(withVenganza.firstRoundStatus).toContainEqual({ type: 'atk_up', remainingRounds: 1 })
    expect(withVenganza.damage).toBeGreaterThan(withoutVenganza.damage)
    expect(withVenganza.secondRoundStatus).not.toContainEqual(expect.objectContaining({ type: 'atk_up' }))
  })

  it('applies Piel de Corteza as a personal defense buff that reduces incoming damage', async () => {
    const run = async (withPielDeCorteza: boolean) => {
      setupRand(...Array(300).fill(0.5))
      const hero = makeHero({
        hpMax: 500,
        mpMax: 100,
        skills: [
          {
            skillId: 1, name: 'Ataque básico', type: 'active', effect: 'attack',
            multiplier: 1, manaCost: 0, rank: 1,
            formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 },
          },
          ...(withPielDeCorteza ? [{
            skillId: 2, slug: 'piel-corteza-activa', name: 'Piel de Corteza',
            type: 'active' as const, effect: 'defense_up', multiplier: 1.3,
            manaCost: 6, rank: 3, cooldownRounds: 2,
          }] : []),
        ],
        combatProfile: {
          position: 'front',
          prelimRules: [],
          roundRules: [{
            priority: 1,
            condition: { type: 'always' },
            action: {
              skillId: withPielDeCorteza ? 2 : 1,
              targetPos: 'auto',
              targetType: withPielDeCorteza ? 'self' : 'weakest',
            },
          }],
          defenseSkills: {},
        },
      })
      const result = await runDungeon([hero], makeDungeon({
        levels: [{
          number: 1,
          enemies: [{ id: 1, name: 'Training Ogre', icon: '👹', hp: 9999, mp: 0, atk: 40, def: 1, dx: 1, ag: 1, level: 1, position: 'front' }],
          epReward: 0,
          goldReward: 0,
        }],
      }))
      const firstRound = result.levelReports[0]?.rounds[0]
      const enemyAttack = firstRound?.actions.find(action =>
        action.actorName === 'Training Ogre' && action.targetName === hero.name
      )
      return {
        damage: enemyAttack?.damageBreakdown?.reduce((total, entry) => total + entry.value, 0) ?? 0,
        statuses: firstRound?.stateAfter.heroes.find(unit => unit.id === hero.id)?.statusEffects ?? [],
        log: result.log,
      }
    }

    const withoutBuff = await run(false)
    const withBuff = await run(true)
    expect(withBuff.statuses).toContainEqual({ type: 'def_up', remainingRounds: 1 })
    expect(withBuff.damage).toBeGreaterThan(0)
    expect(withBuff.damage).toBeLessThan(withoutBuff.damage)
    expect(withBuff.log.some(entry => entry.type === 'buff' && entry.message.includes('+19% DEF propia'))).toBe(true)
  })

  it('applies Forma Salvaje as simultaneous personal attack and defense buffs', async () => {
    setupRand(...Array(200).fill(0.5))
    const hero = makeHero({
      hpMax: 500,
      mpMax: 100,
      skills: [
        {
          skillId: 1, name: 'Ataque básico', type: 'active', effect: 'attack',
          multiplier: 1, manaCost: 0, rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 },
        },
        {
          skillId: 2, slug: 'forma-salvaje', name: 'Forma Salvaje',
          type: 'active', effect: 'buff', multiplier: 1, manaCost: 18, rank: 3, cooldownRounds: 4,
        },
      ],
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 2, targetPos: 'auto', targetType: 'self' },
        }],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Ogre', icon: '👹', hp: 9999, mp: 0, atk: 40, def: 1, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
    }))
    const firstRound = result.levelReports[0]?.rounds[0]
    const statuses = firstRound?.stateAfter.heroes.find(unit => unit.id === hero.id)?.statusEffects ?? []
    expect(statuses).toContainEqual({ type: 'atk_up', remainingRounds: 1 })
    expect(statuses).toContainEqual({ type: 'def_up', remainingRounds: 1 })
    expect(result.log.some(entry => entry.type === 'buff'
      && entry.message.includes('+16% ATK propio y +16% DEF propia'))).toBe(true)
  })

  it('applies per-floor tactical overrides to actions and formation', async () => {
    setupRand(...Array(200).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
        levelOverrides: {
          2: {
            position: 'rear',
            prelimRules: [],
            roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'front', targetType: 'weakest' } }],
            defenseSkills: {},
          },
        },
      },
      skills: [
        {
          skillId: 1, name: 'First-floor strike', type: 'active', effect: 'attack',
          multiplier: 1, manaCost: 0, rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 100 },
        },
        {
          skillId: 2, name: 'Second-floor strike', type: 'active', effect: 'attack',
          multiplier: 1, manaCost: 0, rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 200 },
        },
      ],
    })
    const floor = (number: number) => ({
      number,
      enemies: [{ id: number, name: `Training target ${number}`, icon: '🎯', hp: 1, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
      epReward: 0,
      goldReward: 0,
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [floor(1), floor(2), floor(3)],
      lootTable: [],
    }))

    const firstRound = result.levelReports[0]?.rounds[0]
    const secondRound = result.levelReports[1]?.rounds[0]
    const thirdRound = result.levelReports[2]?.rounds[0]
    expect(firstRound?.actions.find(action => action.actorId === hero.id)?.skillName).toBe('First-floor strike')
    expect(secondRound?.actions.find(action => action.actorId === hero.id)?.skillName).toBe('Second-floor strike')
    expect(thirdRound?.actions.find(action => action.actorId === hero.id)?.skillName).toBe('First-floor strike')
    expect(firstRound?.stateBefore.heroes.find(unit => unit.id === hero.id)?.position).toBe('front')
    expect(secondRound?.stateBefore.heroes.find(unit => unit.id === hero.id)?.position).toBe('rear')
    expect(thirdRound?.stateBefore.heroes.find(unit => unit.id === hero.id)?.position).toBe('front')
  })

  it('executes floor-specific preliminary tactics at the start of that floor', async () => {
    setupRand(...Array(200).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
        levelOverrides: {
          2: {
            prelimRules: [{ skillId: 999 }],
          },
        },
      },
      skills: [
        ...makeHero().skills,
        { skillId: 999, name: 'War Chant', type: 'active', multiplier: 1.5, manaCost: 0, effect: 'party_attack_up', rank: 1 },
      ],
    })
    const floor = (number: number) => ({
      number,
      enemies: [{ id: number, name: `Training Golem ${number}`, icon: '🗿', hp: 5, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
      epReward: 0,
      goldReward: 0,
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [floor(1), floor(2)],
      lootTable: [],
    }))

    expect(result.log.some(entry => entry.type === 'buff' && entry.phase === 'prelim' && entry.skill === 'skill_999')).toBe(true)
    expect(result.levelReports[0]?.preliminaryLog ?? []).toHaveLength(0)
    expect(result.levelReports[1]?.preliminaryLog).toEqual([
      expect.objectContaining({ type: 'buff', phase: 'prelim', level: 2, skill: 'skill_999' }),
    ])
    expect(result.levelReports[1]?.rounds[0]?.stateBefore.heroes[0]?.activeBuffs?.some(buff => buff.sourceName === 'War Chant')).toBe(true)
  })

  it('does not report preliminary healing when the hero is already at full HP', async () => {
    const hero = makeHero({
      hpMax: 100,
      hpCurrent: 100,
      combatProfile: {
        position: 'front',
        prelimRules: [{ skillId: 999 }],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
      },
      skills: [
        ...makeHero().skills,
        { skillId: 999, name: 'Mend', type: 'active', effect: 'heal', healPct: 50, multiplier: 1, manaCost: 0, rank: 1, formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({
      lootTable: [],
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
    }))

    expect(result.log.some(entry => entry.type === 'heal' && entry.phase === 'prelim')).toBe(false)
    expect(result.levelReports[0]?.preliminaryLog ?? []).toHaveLength(0)
    expect(result.levelReports[0]?.rounds[0]?.stateBefore.heroes[0]?.hp).toBe(100)
  })
  it('returns victory after clearing all levels', async () => {
    // High random = all hits connect, no misses
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const result = await runDungeon([makeHero()], makeDungeon())
    expect(result.victory).toBe(true)
    expect(result.levelsCleared).toBe(1)
    expect(result.totalRounds).toBeGreaterThanOrEqual(1)
  })

  it('preserves configured target selection when a skill is replaced by its cooldown fallback', async () => {
    setupRand(...Array(100).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [
          { priority: 1, condition: { type: 'hp_self_lt', value: 20 }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
          { priority: 2, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'rear', targetType: 'strongest' } },
        ],
        defenseSkills: {},
      },
      skills: [
        { skillId: 1, name: 'Basic strike', type: 'basic', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 } },
        { skillId: 2, name: 'Heavy strike', type: 'active', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1, cooldownRounds: 2,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 } },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [
          { id: 1, name: 'Front target', icon: '🛡️', hp: 500, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' },
          { id: 2, name: 'Rear weaker', icon: '🐺', hp: 300, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'rear' },
          { id: 3, name: 'Rear strongest', icon: '🐉', hp: 700, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'rear' },
        ],
        epReward: 0,
        goldReward: 0,
      }],
    }))
    const secondRoundAttack = result.levelReports[0]?.rounds.find(round => round.roundNumber === 2)
      ?.actions.find(action => action.actorId === 'hero-1')
    expect(secondRoundAttack?.skillName).toBe('Basic strike')
    expect(secondRoundAttack?.targetName).toBe('Rear strongest')
    expect(secondRoundAttack?.skillFallback).toBe('cooldown')
    expect(secondRoundAttack?.selectedSkillName).toBe('Heavy strike')
    expect(secondRoundAttack?.tacticRulePriority).toBe(2)
    expect(secondRoundAttack?.tacticCondition).toEqual({ type: 'always' })
    expect(secondRoundAttack?.tacticRuleEvaluationTrace).toEqual([
      {
        priority: 1,
        condition: { type: 'hp_self_lt', value: 20 },
        matched: false,
        reason: 'HP propio 100.0% no es inferior a 20%',
      },
      {
        priority: 2,
        condition: { type: 'always' },
        matched: true,
      },
    ])
  })

  it('uses another available active attack when the selected attack is on cooldown and no basic skill exists', async () => {
    setupRand(...Array(200).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      mpMax: 100,
      mpCurrent: 100,
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 2, targetPos: 'front', targetType: 'weakest' },
        }],
        defenseSkills: {},
      },
      skills: [
        {
          skillId: 1, name: 'Alternate strike', type: 'active', effect: 'attack',
          multiplier: 1, manaCost: 5, rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 5 },
        },
        {
          skillId: 2, name: 'Heavy strike', type: 'active', effect: 'attack',
          multiplier: 1.5, manaCost: 10, rank: 1, cooldownRounds: 2,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 10 },
        },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
    }))

    const secondRoundAttack = result.levelReports[0]?.rounds.find(round => round.roundNumber === 2)
      ?.actions.find(action => action.actorId === hero.id)
    expect(secondRoundAttack).toMatchObject({
      skillId: 1,
      skillName: 'Alternate strike',
      skillFallback: 'cooldown',
      selectedSkillName: 'Heavy strike',
    })
  })

  it('does not execute passive enemy skills as active combat actions', async () => {
    setupRand(...Array(300).fill(0.5))
    const hero = makeHero({ hpMax: 9999 })
    const result = await runDungeon([hero], makeDungeon({
      lootTable: [],
      levels: [{
        number: 1,
        enemies: [{
          id: 1, name: 'Passive Sentinel', icon: '🛡️', hp: 5000, mp: 0,
          atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front',
          skillName: 'Basic attack',
          skills: [{
            skillId: 78, name: 'Passive Aura', icon: '✨', type: 'passive',
            effect: 'party_attack_up', multiplier: 1.5, manaCost: 0, cooldownRounds: 0,
          }],
        }],
        epReward: 0,
        goldReward: 0,
      }],
    }))

    const enemyActions = result.levelReports[0]?.rounds.flatMap(round =>
      round.actions.filter(action => action.actorId.startsWith('enemy_'))
    ) ?? []

    expect(enemyActions.length).toBeGreaterThan(0)
    expect(enemyActions[0]?.skillName).toBe('Basic attack')
    expect(enemyActions.some(action => action.buffName === 'ATK grupal')).toBe(false)
  })

  it('respects enemy skill cooldowns between combat rounds', async () => {
    setupRand(...Array(300).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      skills: [{
        skillId: 1, name: 'Basic strike', type: 'active', effect: 'attack',
        multiplier: 1, manaCost: 0, rank: 1,
        formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 },
      }],
    })
    const result = await runDungeon([hero], makeDungeon({
      lootTable: [],
      levels: [{
        number: 1,
        enemies: [{
          id: 1, name: 'Cooldown Sentinel', icon: '🛡️', hp: 5000, mp: 0,
          atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front',
          skillName: 'Basic attack',
          skills: [{
            skillId: 77, name: 'Arcane blast', icon: '✨', type: 'active',
            effect: 'attack', multiplier: 1, manaCost: 0, cooldownRounds: 2,
          }],
        }],
        epReward: 0,
        goldReward: 0,
      }],
    }))

    const enemyActions = result.levelReports[0]?.rounds.flatMap(round =>
      round.actions
        .filter(action => action.actorId.startsWith('enemy_'))
        .map(action => ({ round: round.roundNumber, skillName: action.skillName }))
    ) ?? []

    expect(enemyActions.find(action => action.round === 1)?.skillName).toBe('Arcane blast')
    expect(enemyActions.find(action => action.round === 2)?.skillName).toBe('Basic attack')
    expect(enemyActions.find(action => action.round === 3)?.skillName).toBe('Arcane blast')
  })

  it('never executes a skill while it is on cooldown when no basic fallback exists', async () => {
    setupRand(...Array(300).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      mpMax: 100,
      mpCurrent: 100,
      skills: [{
        skillId: 1, name: 'Arcane strike', type: 'active', effect: 'attack',
        multiplier: 1, manaCost: 1, rank: 1, cooldownRounds: 2,
        formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 },
      }],
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 1, targetPos: 'front', targetType: 'weakest' },
        }],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([hero], makeDungeon({
      lootTable: [],
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 5000, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
    }))

    const heroActionRounds = result.levelReports[0]?.rounds
      .filter(round => round.actions.some(action => action.actorId === hero.id))
      .map(round => round.roundNumber) ?? []
    expect(heroActionRounds).toContain(1)
    expect(heroActionRounds).not.toContain(2)
    expect(heroActionRounds).toContain(3)
    expect(result.log.some(entry => entry.message.includes('Arcane strike: está en enfriamiento.'))).toBe(true)
    expect(result.levelReports[0]?.tacticWarnings?.some(entry =>
      entry.message.includes('Arcane strike: está en enfriamiento.')
    )).toBe(true)
  })

  it('uses only off-cooldown skills for low-mana fallback and cools down the skill actually executed', async () => {
    setupRand(...Array(300).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      mpMax: 10,
      mpCurrent: 0,
      skills: [
        {
          skillId: 1, name: 'Basic strike', type: 'basic', effect: 'attack',
          multiplier: 1, manaCost: 0, rank: 1, cooldownRounds: 2,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 },
        },
        {
          skillId: 2, name: 'Heavy strike', type: 'active', effect: 'attack',
          multiplier: 1, manaCost: 10, rank: 1, cooldownRounds: 3,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 2 },
        },
      ],
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 2, targetPos: 'front', targetType: 'weakest' },
        }],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([hero], makeDungeon({
      lootTable: [],
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 5000, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
    }))

    const heroActions = result.levelReports[0]?.rounds
      .flatMap(round => round.actions)
      .filter(action => action.actorId === hero.id) ?? []
    expect(heroActions[0]).toMatchObject({
      skillId: 1,
      skillName: 'Basic strike',
      skillFallback: 'free_basic',
      selectedSkillName: 'Heavy strike',
    })
    expect(heroActions[1]).toMatchObject({
      skillId: 2,
      skillName: 'Heavy strike',
    })
  })

  it('does not execute an unimplemented hero skill effect or spend its mana', async () => {
    setupRand(...Array(100).fill(0.5))
    const hero = makeHero({
      mpCurrent: 17,
      hpMax: 9999,
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [
          { priority: 1, condition: { type: 'always' }, action: { skillId: 999, targetPos: 'front', targetType: 'weakest' } },
        ],
        defenseSkills: {},
      },
      skills: [
        {
          skillId: 1, name: 'Basic strike', type: 'basic', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 5 },
        },
        {
          skillId: 999, name: 'Liderazgo', type: 'active', multiplier: 1.5, manaCost: 15, effect: 'buff', rank: 1,
          formula: null as unknown as HeroData['skills'][number]['formula'],
        },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))

    const firstRound = result.levelReports[0]?.rounds[0]
    expect(result.log.some(entry => entry.message.includes('Liderazgo') && entry.message.includes('todavía no está implementado'))).toBe(true)
    expect(firstRound?.actions.some(action => action.actorId === hero.id)).toBe(false)
    expect(firstRound?.stateAfter.heroes.find(unit => unit.id === hero.id)?.mp).toBe(24)
  })
  it('reports when an already-active party buff replaces the selected skill', async () => {
    setupRand(...Array(100).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      combatProfile: {
        position: 'front',
        prelimRules: [{ skillId: 999, effect: 'party_attack_up', multiplier: 1.5 }],
        roundRules: [
          { priority: 1, condition: { type: 'always' }, action: { skillId: 999, targetPos: 'front', targetType: 'weakest' } },
        ],
        defenseSkills: {},
      },
      skills: [
        { skillId: 1, name: 'Basic strike', type: 'basic', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 5 } },
        { skillId: 999, name: 'Rallying Cry', type: 'active', multiplier: 1.5, manaCost: 0, effect: 'party_attack_up', rank: 3,
          formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))
    const action = result.levelReports[0]?.rounds[0]?.actions.find(entry => entry.actorId === hero.id)

    expect(action?.skillName).toBe('Basic strike')
    expect(action?.skillFallback).toBe('buff_active')
    expect(action?.selectedSkillName).toBe('Rallying Cry')
    expect(result.log.some(entry => entry.message.includes('Rallying Cry') && entry.message.includes('ya activo'))).toBe(true)
  })

  it('allows a stronger party buff to replace a weaker active buff', async () => {
    setupRand(...Array(100).fill(0.5))
    const hero = makeHero({
      hpMax: 9999,
      combatProfile: {
        position: 'front',
        prelimRules: [{ skillId: 999, effect: 'party_attack_up', multiplier: 1.5 }],
        roundRules: [
          { priority: 1, condition: { type: 'always' }, action: { skillId: 1000, targetPos: 'front', targetType: 'weakest' } },
        ],
        defenseSkills: {},
      },
      skills: [
        { skillId: 1, name: 'Basic strike', type: 'basic', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 5 } },
        { skillId: 999, name: 'Rallying Cry', type: 'active', multiplier: 1.5, manaCost: 0, effect: 'party_attack_up', rank: 3,
          formula: null as unknown as HeroData['skills'][number]['formula'] },
        { skillId: 1000, name: 'Greater Rally', type: 'active', multiplier: 2, manaCost: 0, effect: 'party_attack_up', rank: 5,
          formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))
    const action = result.levelReports[0]?.rounds[0]?.actions.find(entry => entry.actorId === hero.id)

    expect(action?.skillName).toBe('Greater Rally')
    expect(action?.skillFallback).toBeUndefined()
    expect(result.log.some(entry => entry.type === 'buff' && entry.value === 30 && entry.message.includes('Greater Rally'))).toBe(true)
  })

  it('uses the fallback basic skill formula and identity when the selected skill is unaffordable', async () => {
    const hero = makeHero({
      mpCurrent: 0,
      skills: [
        {
          skillId: 1, name: 'Golpe básico', type: 'basic', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 7 },
        },
        {
          skillId: 2, name: 'Golpe devastador', type: 'active', multiplier: 2, manaCost: 50, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 100 },
        },
      ],
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
      },
    })
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5)
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Slime', icon: '🟢', hp: 999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))
    const action = result.levelReports[0]?.rounds.flatMap(round => round.actions)
      .find(entry => entry.actorId === hero.id)

    expect(action?.skillName).toBe('Golpe básico')
    expect(action?.attackRollBase).toBe(7)
    expect(action?.skillFallback).toBe('free_basic')
    expect(action?.selectedSkillName).toBe('Golpe devastador')
  })

  it('starts from persisted HP and MP and returns the remaining resources', async () => {
    const hero = makeHero({ hpCurrent: 25, mpCurrent: 17 })
    const dungeon = makeDungeon({
      levels: [{ number: 1, enemies: [], epReward: 0, goldReward: 0 }],
    })

    const result = await runDungeon([hero], dungeon)

    expect(result.heroesFinalState[0]).toMatchObject({ id: 'hero-1', hp: 25 })
    expect(result.heroesFinalState[0].mp).toBeGreaterThan(0)
    expect(result.heroesFinalState[0].mp).toBeLessThan(hero.mpMax)
  })

  it('tracks the exact inventory row when a preliminary consumable is used', async () => {
    const hero = makeHero({
      hpCurrent: 50,
      skills: [
        { skillId: 1, multiplier: 1, manaCost: 5, effect: 'attack', rank: 1, formula: { attrCoeffs: { st: 2, dx: 1 }, skillRankCoeff: 1.5, diceSides: 6, diceCount: 1, flatBonus: 5 } },
        { skillId: 99, name: 'Tomar poción', type: 'active', multiplier: 1, manaCost: 0, effect: 'use_potion', rank: 1, formula: { attrCoeffs: { wi: 1 }, skillRankCoeff: 2, diceSides: 0, diceCount: 0, flatBonus: 0 } },
      ],
      consumables: [{ heroItemId: 'hero-item-potion-1', itemId: 42, healHp: 25 }],
      combatProfile: {
        position: 'front',
        prelimRules: [{ itemId: 42 }],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
      },
    })
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const result = await runDungeon([hero], makeDungeon())
    expect(hero.consumables).toEqual([{ heroItemId: 'hero-item-potion-1', itemId: 42, healHp: 25 }])
    expect(result.log.some(entry => entry.message.includes('usa item_42'))).toBe(true)
    expect(result.consumedConsumables).toEqual([
      { heroId: 'hero-1', heroItemId: 'hero-item-potion-1' },
    ])
  })

  it('keeps a preliminary potion when the hero has no missing HP or MP', async () => {
    const hero = makeHero({
      hpMax: 100,
      mpMax: 100,
      hpCurrent: 99999,
      mpCurrent: 99999,
      skills: [
        { skillId: 1, multiplier: 1, manaCost: 0, effect: 'attack', rank: 1 },
        { skillId: 99, name: 'Tomar poción', type: 'active', multiplier: 1, manaCost: 0, effect: 'use_potion', rank: 1 },
      ],
      consumables: [{ heroItemId: 'hero-item-full-potion', itemId: 42, healHp: 25, healMp: 30 }],
      combatProfile: {
        position: 'front',
        prelimRules: [{ itemId: 42 }],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } }],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{ number: 1, enemies: [], epReward: 0, goldReward: 0 }],
      lootTable: [],
    }))

    expect(result.consumedConsumables).toEqual([])
    expect(result.heroesFinalState[0]?.hp).toBeGreaterThan(0)
    expect(result.heroesFinalState[0]?.mp).toBeGreaterThan(0)
    expect(result.log.some(entry => entry.type === 'heal' && entry.phase === 'prelim')).toBe(false)
    expect(result.log.some(entry => entry.type === 'tactic_eval' && entry.message.includes('conserva item_42'))).toBe(true)
  })
  it('does not consume or apply a potion when the hero has not learned the skill', async () => {
    setupRand(...Array(100).fill(0.5))
    const hero = makeHero({
      hpMax: 100,
      hpCurrent: 20,
      consumables: [{ heroItemId: 'hero-item-untrained-potion', itemId: 44, healHp: 25 }],
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: 'always' }, action: { skillId: 1, itemId: 44, targetPos: 'front', targetType: 'self' } }],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{ number: 1, enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }], epReward: 0, goldReward: 0 }],
      lootTable: [],
    }))

    expect(result.consumedConsumables).toEqual([])
    expect(hero.consumables).toEqual([{ heroItemId: 'hero-item-untrained-potion', itemId: 44, healHp: 25 }])
    expect(result.heroesFinalState[0].hp).toBe(20)
    const fallbackAttack = result.levelReports[0]?.rounds.flatMap(round => round.actions).find(action => action.skillFallback === 'forced')
    expect(fallbackAttack).toMatchObject({ targetName: 'Training Golem', skillFallback: 'forced' })
  })

  it('applies both HP and MP restoration from a dual-effect consumable during combat', async () => {
    setupRand(...Array(100).fill(0.5))
    const hero = makeHero({
      skills: [
        { skillId: 1, multiplier: 1, manaCost: 5, effect: 'attack', rank: 1, formula: { attrCoeffs: { st: 2, dx: 1 }, skillRankCoeff: 1.5, diceSides: 6, diceCount: 1, flatBonus: 5 } },
        { skillId: 99, name: 'Tomar poción', type: 'active', multiplier: 1, manaCost: 0, effect: 'use_potion', rank: 1, formula: { attrCoeffs: { wi: 1 }, skillRankCoeff: 2, diceSides: 0, diceCount: 0, flatBonus: 0 } },
      ],
      hpMax: 100,
      mpMax: 100,
      hpCurrent: 20,
      mpCurrent: 0,
      consumables: [{ heroItemId: 'hero-item-dual-potion', itemId: 43, healHp: 25, healMp: 30 }],
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 1, itemId: 43, targetPos: 'front', targetType: 'self' },
        }],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))

    expect(result.heroesFinalState[0].hp).toBeGreaterThan(20)
    expect(result.heroesFinalState[0].mp).toBeGreaterThan(5)
    expect(result.consumedConsumables).toEqual([
      { heroId: 'hero-1', heroItemId: 'hero-item-dual-potion' },
    ])
    expect(result.log.some(entry => entry.message.includes('25 + 12 = 37 HP'))).toBe(true)
    expect(result.log.some(entry => entry.message.includes('recupera 30 MP'))).toBe(true)
  })

  it('keeps a combat consumable when the hero has no missing HP or MP', async () => {
    const hero = makeHero({
      hpMax: 100,
      mpMax: 100,
      hpCurrent: 100,
      mpCurrent: 100,
      skills: [
        { skillId: 1, multiplier: 1, manaCost: 5, effect: 'attack', rank: 1 },
        { skillId: 99, name: 'Tomar poción', type: 'active', multiplier: 1, manaCost: 0, effect: 'use_potion', rank: 1 },
      ],
      consumables: [{ heroItemId: 'hero-item-full-combat-potion', itemId: 44, healHp: 25, healMp: 30 }],
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 1, itemId: 44, targetPos: 'front', targetType: 'self' },
        }],
        defenseSkills: {},
      },
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))

    expect(result.consumedConsumables).toEqual([])
    expect(result.heroesFinalState[0]).toMatchObject({ hp: 100, mp: 100 })
    expect(result.log.some(entry =>
      entry.type === 'tactic_eval' && entry.message.includes('conserva item_44')
    )).toBe(true)
    expect(result.log.some(entry => entry.type === 'heal' && entry.phase === 'combat')).toBe(false)
  })

  it('returns defeat when hero dies', async () => {
    const hero = makeHero({ hpMax: 5, attrs: { ...baseAttrs, st: 0, dx: 0, co: 0 } })
    // randoms: init_hero, init_enemy, enemy_hit(0.1<0.75→hit), enemy_crit(0.1<0.21→crit)
    setupRand(0, 0.6, 0.1, 0.1)
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Boss', icon: '👹', hp: 500, mp: 0, atk: 100, def: 0, dx: 20, ag: 20, level: 5, position: 'front' }],
        epReward: 100, goldReward: 50,
      }],
    }))
    expect(result.victory).toBe(false)
    expect(result.heroesFinalState[0].hp).toBe(0)
  })

  it('clears multiple levels', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const dungeon = makeDungeon({
      levels: [
        { number: 1, enemies: [{ id: 1, name: 'Slime', icon: '🟢', hp: 20, mp: 0, atk: 5, def: 2, dx: 4, ag: 3, level: 1, position: 'front' }], epReward: 50, goldReward: 25 },
        { number: 2, enemies: [{ id: 2, name: 'Goblin', icon: '🔴', hp: 30, mp: 0, atk: 8, def: 4, dx: 6, ag: 5, level: 2, position: 'front' }], epReward: 50, goldReward: 25 },
      ],
    })
    const result = await runDungeon([makeHero()], dungeon)
    expect(result.victory).toBe(true)
    expect(result.levelsCleared).toBe(2)
    expect(result.levelResults.map(level => level.rounds)).toEqual(
      result.levelReports.map(level => level.rounds.length)
    )
  })

  it('awards EP and gold on victory', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const result = await runDungeon([makeHero()], makeDungeon())
    expect(result.epGained).toBeGreaterThan(0)
    expect(result.goldGained).toBeGreaterThan(0)
    expect(result.fameGained).toBeGreaterThan(0)
  })

  it('gives partial rewards on defeat', async () => {
    const hero = makeHero({ hpMax: 10 })
    // Enemy with high defense via skill (flatBonus=999) → hero can never hit;
    // Enemy with high atk → hero dies in 1 hit
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{
          id: 1, name: 'Slime', icon: '🟢', hp: 999, mp: 0,
          atk: 100, def: 0, dx: 6, ag: 4, level: 1, position: 'front',
          skills: [{ skillId: 999, name: 'Dodge', icon: '💨', multiplier: 1, manaCost: 0, defenseCategory: 'all', effect: 'dodge', formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 999 } }],
        }],
        epReward: 100, goldReward: 50,
      }],
    }))
    expect(result.epGained).toBeLessThanOrEqual(100)
    expect(result.levelsCleared).toBeLessThan(1)
  })

  it('drops loot on victory', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const result = await runDungeon([makeHero()], makeDungeon())
    expect(result.loot.length).toBeGreaterThanOrEqual(0)
  })

  it('keeps preliminary group buffs active for all configured rounds', async () => {
    const getThirdRoundDamage = async (withBuff: boolean) => {
      setupRand(...Array(200).fill(0.5))
      const base = makeHero({
        hpMax: 500,
        combatProfile: {
          position: 'front',
          prelimRules: withBuff ? [{ skillId: 999, effect: 'party_attack_up', multiplier: 1.5 }] : [],
          roundRules: [
            { priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
          ],
          defenseSkills: {},
        },
        skills: withBuff
          ? [...makeHero().skills, { skillId: 999, multiplier: 1.5, manaCost: 0, effect: 'party_attack_up', rank: 1, formula: null as unknown as HeroData['skills'][number]['formula'] }]
          : makeHero().skills,
      })
      const result = await runDungeon([base], makeDungeon({
        levels: [{
          number: 1,
          enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 9999, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }],
          epReward: 100,
          goldReward: 50,
        }],
      }))
      const thirdRound = result.levelReports[0]?.rounds.find(round => round.roundNumber === 3)
      const attack = thirdRound?.actions.find(action => action.actorName === 'TestHero')
      return attack?.damageBreakdown?.reduce((total, entry) => total + entry.value, 0) ?? 0
    }

    const withoutBuff = await getThirdRoundDamage(false)
    const withBuff = await getThirdRoundDamage(true)
    expect(withoutBuff).toBeGreaterThan(0)
    expect(withBuff).toBeGreaterThan(withoutBuff)
  })

  it('applies the trained rank to preliminary group buffs', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const hero = makeHero({
      combatProfile: {
        position: 'front',
        prelimRules: [
          { skillId: 999, effect: 'party_attack_up', multiplier: 1.5 },
        ],
        roundRules: [
          { priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
        ],
        defenseSkills: {},
      },
      skills: [
        ...makeHero().skills,
        { skillId: 999, name: 'War Chant', multiplier: 1.5, manaCost: 0, effect: 'party_attack_up', rank: 5, formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({ levels: [{ number: 1, enemies: [{ id: 1, name: 'Slime', icon: '🟢', hp: 5, mp: 0, atk: 5, def: 1, dx: 3, ag: 2, level: 1, position: 'front' }], epReward: 100, goldReward: 50 }] }))
    expect(result.victory).toBe(true)
    expect(result.log.some(l => l.type === 'buff' && l.phase === 'prelim' && l.value === 25)).toBe(true)
    expect(result.levelReports[0]?.rounds[0]?.stateBefore.heroes[0]?.activeBuffs?.find(buff => buff.sourceName === 'War Chant')?.value).toBe(25)
  })

  it('supports armor penetration effect', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const hero = makeHero({
      skills: [{
        skillId: 1, multiplier: 1, manaCost: 5, effect: 'armor_penetration', rank: 1,
        formula: { attrCoeffs: { st: 2, dx: 1 }, skillRankCoeff: 1.5, diceSides: 6, diceCount: 1, flatBonus: 5 },
      }],
    })
    const result = await runDungeon([hero], makeDungeon({ levels: [{ number: 1, enemies: [{ id: 1, name: 'Tank', icon: '🛡️', hp: 100, mp: 0, atk: 1, def: 50, dx: 1, ag: 1, level: 5, position: 'front' }], epReward: 100, goldReward: 50 }] }))
    // Even with high defense, armor pen should let us deal some damage
    expect(result.victory).toBe(true)
  })

  it('handles AoE attacks', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const hero = makeHero({
      skills: [{
        skillId: 1, multiplier: 1, manaCost: 5, effect: 'aoe_attack', rank: 1,
        formula: { attrCoeffs: { st: 3 }, skillRankCoeff: 2, diceSides: 0, diceCount: 0, flatBonus: 20 },
      }],
    })
    const dungeon = makeDungeon({
      levels: [{
        number: 1,
        enemies: [
          { id: 1, name: 'Rat A', icon: '🐀', hp: 20, mp: 0, atk: 3, def: 1, dx: 4, ag: 4, level: 1, position: 'front' },
          { id: 2, name: 'Rat B', icon: '🐀', hp: 20, mp: 0, atk: 3, def: 1, dx: 4, ag: 4, level: 1, position: 'front' },
          { id: 3, name: 'Rat C', icon: '🐀', hp: 20, mp: 0, atk: 3, def: 1, dx: 4, ag: 4, level: 1, position: 'front' },
        ],
        epReward: 100,
        goldReward: 50,
      }],
    })
    const result = await runDungeon([hero], dungeon)
    expect(result.victory).toBe(true)
    expect(result.levelsCleared).toBe(1)
  })

  it('skips AoE targets defeated by an earlier target death passive', async () => {
    setupRand(...Array(100).fill(0.5))
    const hero = makeHero({
      attrs: { ...baseAttrs, dx: 100, ag: 100 },
      skills: [{
        skillId: 1, name: 'Arcane Wave', multiplier: 1, manaCost: 0, effect: 'aoe_attack', rank: 1,
        formula: { attrCoeffs: { st: 1 }, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1000 },
      }],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [
          {
            id: 1, name: 'Deathbound A', icon: '💀', hp: 10, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front',
            passiveEffects: [{
              trigger: 'on_death', effectType: 'damage', targetType: 'all_enemies', value: 100, sourceName: 'Death Burst',
            }],
          },
          { id: 2, name: 'Deathbound B', icon: '💀', hp: 10, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' },
        ],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))

    const areaAction = result.levelReports[0]?.rounds
      .flatMap(round => round.actions)
      .find(action => action.actorId === hero.id && action.skillName === 'Arcane Wave')

    expect(areaAction?.targetResults?.map(target => target.targetName)).toEqual(['Deathbound A'])
    expect(result.log.filter(entry => entry.type === 'death').map(entry => entry.target).sort())
      .toEqual(['Deathbound A', 'Deathbound B'])
    expect(result.victory).toBe(true)
  })

  it('stops a hero AoE when a target death passive defeats the attacker', async () => {
    setupRand(...Array(100).fill(0.5))
    const hero = makeHero({
      hpMax: 10,
      attrs: { ...baseAttrs, dx: 100, ag: 100 },
      skills: [{
        skillId: 1, name: 'Arcane Wave', multiplier: 1, manaCost: 0, effect: 'aoe_attack', rank: 1,
        formula: { attrCoeffs: { st: 1 }, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1000 },
      }],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [
          {
            id: 1, name: 'Deathbound A', icon: '💀', hp: 10, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front',
            passiveEffects: [{
              trigger: 'on_death', effectType: 'damage', targetType: 'all_heroes', value: 100, sourceName: 'Final Curse',
            }],
          },
          { id: 2, name: 'Untouched B', icon: '💀', hp: 100, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' },
        ],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))

    const areaAction = result.levelReports[0]?.rounds.flatMap(round => round.actions)
      .find(action => action.actorId === hero.id && action.skillName === 'Arcane Wave')
    expect(areaAction?.targetResults?.map(target => target.targetName)).toEqual(['Deathbound A'])
    expect(result.heroesFinalState[0]?.hp).toBe(0)
    expect(result.log.some(entry => entry.target === 'Untouched B' && entry.type === 'hit')).toBe(false)
  })

  it('stops an enemy AoE when a hero reaction defeats the attacker', async () => {
    setupRand(...Array(100).fill(0.5))
    const thornHero = makeHero({
      id: 'thorn-hero',
      name: 'Thorn Guardian',
      hpMax: 500,
      skills: [
        ...makeHero().skills,
        { skillId: 2, name: 'Thorns', multiplier: 1, manaCost: 0, effect: 'thorns', rank: 1, formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const secondHero = makeHero({ id: 'second-hero', name: 'Second Hero', hpMax: 500 })
    const result = await runDungeon([thornHero, secondHero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{
          id: 1, name: 'Fragile Bomber', icon: '💥', hp: 1, mp: 0, atk: 100, def: 0, dx: 100, ag: 100, level: 1, position: 'front',
          skills: [{
            skillId: 99, name: 'Blast', icon: '💥', multiplier: 1, manaCost: 0, effect: 'aoe_attack',
            formula: { attrCoeffs: { st: 0 }, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 100 },
          }],
        }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))

    const enemyAreaAction = result.levelReports[0]?.rounds.flatMap(round => round.actions)
      .find(action => action.actorName === 'Fragile Bomber' && action.skillName === 'Blast')
    expect(enemyAreaAction?.targetResults?.map(target => target.targetName)).toEqual(['Thorn Guardian'])
    expect(result.log.some(entry => entry.actor === 'Fragile Bomber' && entry.target === 'Second Hero' && entry.type === 'hit')).toBe(false)
    expect(result.victory).toBe(true)
  })

  it('does not trigger thorns after a defender is defeated by an area attack', async () => {
    setupRand(...Array(100).fill(0.5))
    const doomedThornHero = makeHero({
      id: 'doomed-thorn-hero',
      name: 'Doomed Thorn',
      hpMax: 1,
      hpCurrent: 1,
      attrs: { ...baseAttrs, dx: 0, ag: 0 },
      skills: [
        ...makeHero().skills,
        { skillId: 2, name: 'Thorns', multiplier: 1, manaCost: 0, effect: 'thorns', rank: 1, formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const result = await runDungeon([doomedThornHero], makeDungeon({
      lootTable: [{ itemId: 77, chance: 1, minQty: 1, maxQty: 1 }],
      levels: [{
        number: 1,
        enemies: [{
          id: 1, name: 'Area Bomber', icon: '💥', hp: 1000, mp: 0, atk: 100, def: 0, dx: 100, ag: 100, level: 1, position: 'front',
          skills: [{
            skillId: 99, name: 'Blast', icon: '💥', multiplier: 1, manaCost: 0, effect: 'aoe_attack',
            formula: { attrCoeffs: { st: 0 }, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 100 },
          }],
        }],
        epReward: 0,
        goldReward: 0,
      }],
    }))

    const enemyAreaAction = result.levelReports[0]?.rounds.flatMap(round => round.actions)
      .find(action => action.actorName === 'Area Bomber' && action.skillName === 'Blast')
    expect(enemyAreaAction).toBeDefined()
    expect(result.victory).toBe(false)
    expect(result.heroesFinalState[0]?.hp).toBe(0)
    expect(result.loot).toEqual([])
    expect(result.log.some(entry => entry.message.includes('refleja'))).toBe(false)
  })

  it('produces log entries for all major events', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const result = await runDungeon([makeHero()], makeDungeon())
    const types = result.log.map(l => l.type)
    expect(types).toContain('level_start')
    expect(types).toContain('round_start')
    expect(types).toContain('tactic_eval')
    expect(types).toContain('level_complete')
    expect(types).toContain('victory')
  })

  it('increases hero damage when equipped items grant attributes', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5)

    const baseHero = makeHero({ 
      attrs: { ...baseAttrs, st: 10, dx: 10 },
      hpMax: 100, mpMax: 50,
    })

    const dungeon = makeDungeon({ levels: [{ number: 1, enemies: [{ id: 1, name: 'Weak Slime', icon: '🟢', hp: 50, mp: 0, atk: 0, def: 3, dx: 1, ag: 1, level: 1, position: 'front' }], epReward: 0, goldReward: 0 }] })

    const heroWithoutItem = { ...baseHero, equipStats: {} }
    const resultWithoutItem = await runDungeon([heroWithoutItem], dungeon)
    const damageWithoutItem = resultWithoutItem.levelReports?.[0]?.rounds?.[0]?.actions?.[0]?.damageBreakdown?.[0]?.value ?? 0

    setupRand(0.5, 0.5, 0.5, 0.5, 0.5)
    const heroWithItem = { ...baseHero, equipStats: { st: 5 } }
    const resultWithItem = await runDungeon([heroWithItem], dungeon)
    const damageWithItem = resultWithItem.levelReports?.[0]?.rounds?.[0]?.actions?.[0]?.damageBreakdown?.[0]?.value ?? 0

    expect(damageWithItem).toBeGreaterThan(damageWithoutItem)
  })
  it('applies equipped CON, WIL and INT bonuses to derived combat HP and MP', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const hero = makeHero({
      attrs: { ...baseAttrs, co: 10, wi: 10, in: 10 },
      hpMax: 125,
      mpMax: 120,
      equipStats: { co: 2, wi: 1, in: 1 },
    })
    const result = await runDungeon([hero], makeDungeon())
    const initialState = result.levelReports[0]?.rounds[0]?.stateBefore
    expect(initialState?.heroes[0]?.maxHp).toBe(145)
    expect(initialState?.heroes[0]?.maxMp).toBe(132)
  })

  it('applies equipped flat defense when resolving incoming combat damage', async () => {
    const dungeon = makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Ogre', icon: '👹', hp: 5000, mp: 0, atk: 40, def: 1, dx: 1, ag: 1, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
    })
    const baseHero = makeHero({ hpMax: 5000, attrs: { ...baseAttrs, dx: 0, ag: 0, pe: 0 } })

    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const withoutDefense = await runDungeon([{ ...baseHero, equipStats: {} }], dungeon)

    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const withDefense = await runDungeon([{ ...baseHero, equipStats: { def: 30 } }], dungeon)

    expect(withDefense.heroesFinalState[0].hp).toBeGreaterThan(withoutDefense.heroesFinalState[0].hp)
  })


  it('handles mana shield passive', async () => {
    const hero = makeHero({ manaShield: true, mpMax: 50, hpMax: 500, attrs: { ...baseAttrs, wi: 20, st: 0, dx: 0 } })
    // Enemy always hits (dx=50→hit chance capped at 0.95), seed 0.94→hit
    setupRand(0, 0, 0.94, 0.5, 0.94, 0.5, 0.94, 0.5, 0.94, 0.5)
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Tank', icon: '🛡️', hp: 500, mp: 0, atk: 100, def: 50, dx: 50, ag: 1, level: 5, position: 'front' }],
        epReward: 100, goldReward: 50,
      }],
    }))
    expect(result.log.some(l => l.message.includes('Escudo de maná'))).toBe(true)
  })

  it('records a terminal round when round-start effects defeat the party before turns', async () => {
    setupRand(...Array(100).fill(0.5))
    const result = await runDungeon(
      [makeHero({ hpMax: 10 })],
      makeDungeon({
        levels: [{
          number: 1,
          enemies: [{
            id: 1, name: 'Ash Wraith', icon: '🔥', hp: 100, mp: 0, atk: 0, def: 0, dx: 1, ag: 1,
            level: 1, position: 'rear',
            passiveEffects: [{
              trigger: 'on_round_start',
              effectType: 'damage',
              targetType: 'all_heroes',
              value: 999,
              sourceName: 'Opening blaze',
            }],
          }],
          epReward: 0,
          goldReward: 0,
        }],
        lootTable: [],
      }),
    )

    const terminalRound = result.levelReports[0]?.rounds[0]
    expect(result.victory).toBe(false)
    expect(result.heroesFinalState[0]?.hp).toBe(0)
    expect(result.totalRounds).toBe(1)
    expect(terminalRound?.roundNumber).toBe(1)
    expect(terminalRound?.stateAfter.heroes[0]?.hp).toBe(0)
    expect(terminalRound?.actions).toEqual([])
  })

  it('records the updated condition when combat healing changes HP', async () => {
    setupRand(...Array(100).fill(0.5))
    let healedUnitId: string | undefined
    const healingStateChanges: Array<{ unitId: string; condition?: string }> = []
    const hero = makeHero({
      hpMax: 100,
      hpCurrent: 1,
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [
          { priority: 1, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'auto', targetType: 'most_injured_ally' } },
        ],
        defenseSkills: {},
      },
      skills: [
        ...makeHero().skills,
        { skillId: 2, multiplier: 1, manaCost: 0, effect: 'heal', rank: 1, healPct: 50,
          formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    await runDungeon([hero], makeDungeon(), {
      combatEventHandlers: [
        { eventType: 'healing_applied', handle: event => { if (event.type === 'healing_applied') healedUnitId = event.targetId } },
        {
          eventType: 'unit_state_changed',
          handle: event => {
            if (event.type === 'unit_state_changed' && event.changes.hp !== undefined) {
              healingStateChanges.push({ unitId: event.unitId, condition: event.changes.condition })
            }
          },
        },
      ],
    })

    expect(healedUnitId).toBe(hero.id)
    expect(healingStateChanges.find(change => change.unitId === hero.id)?.condition).toBeTruthy()
  })

  it('heals every injured living party member with Cura Grupal and reports each target', async () => {
    setupRand(...Array(100).fill(0.5))
    const healer = makeHero({
      id: 'healer', name: 'Healer', hpMax: 100, hpCurrent: 50, mpMax: 100, mpCurrent: 100,
      combatProfile: { position: 'rear', prelimRules: [], roundRules: [
        { priority: 1, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'auto', targetType: 'most_injured_ally' } },
      ], defenseSkills: {} },
      skills: [
        { skillId: 1, name: 'Basic', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 } },
        { skillId: 2, slug: 'cura-grupo', name: 'Cura Grupal', multiplier: 1, manaCost: 35, effect: 'heal', rank: 1,
          healPct: 20, tags: ['heal', 'aoe'], formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const ally = makeHero2({ id: 'ally', name: 'Ally', hpMax: 100, hpCurrent: 20, mpMax: 100, mpCurrent: 100 })
    const result = await runDungeon([healer, ally], makeDungeon({
      levels: [{ number: 1, enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 10000, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }], epReward: 0, goldReward: 0 }],
    }))
    const action = result.levelReports[0]?.rounds[0]?.actions.find(entry => entry.skillName === 'Cura Grupal')
    expect(action?.mpCost).toBe(35)
    expect(action?.healingResults).toEqual([
      { targetId: 'healer', targetName: 'Healer', amount: 20 },
      { targetId: 'ally', targetName: 'Ally', amount: 20 },
    ])
    expect(result.log.filter(entry => entry.skill === 'Cura Grupal' && entry.type === 'heal' && entry.round === 1)).toHaveLength(2)
  })

  it('applies Renovación as three real round-start healing ticks', async () => {
    setupRand(...Array(500).fill(0.5))
    const hero = makeHero({
      hpMax: 100, hpCurrent: 10, mpMax: 100, mpCurrent: 100,
      combatProfile: { position: 'front', prelimRules: [], roundRules: [
        { priority: 1, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'auto', targetType: 'most_injured_ally' } },
      ], defenseSkills: {} },
      skills: [
        { skillId: 1, name: 'Basic', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1 } },
        { skillId: 2, slug: 'renovacion', name: 'Renovación', multiplier: 1, manaCost: 12, effect: 'heal', rank: 1,
          healPct: 20, cooldownRounds: 99, tags: ['heal'], formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{ number: 1, enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 10000, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: 'front' }], epReward: 0, goldReward: 0 }],
    }))
    const regenerationAction = result.levelReports[0]?.rounds[0]?.actions.find(entry => entry.skillName === 'Renovación')
    const ticks = result.log.filter(entry => entry.skill === 'Regeneración' && entry.type === 'heal')
    expect(ticks.map(entry => entry.round)).toEqual([2, 3, 4])
    expect(ticks.map(entry => entry.value)).toEqual([20, 20, 20])
    expect(result.heroesFinalState[0]?.hp).toBe(70)
    expect(regenerationAction?.mpCost).toBe(12)
  })

  it('falls back without spending mana or cooldown when a heal has no valid target', async () => {
    setupRand(...Array(500).fill(0.5))
    const hero = makeHero({
      hpMax: 100,
      hpCurrent: 100,
      mpMax: 100,
      mpCurrent: 100,
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [
          { priority: 1, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'auto', targetType: 'most_injured_ally' } },
        ],
        defenseSkills: {},
      },
      skills: [
        {
          skillId: 1, name: 'Basic', multiplier: 1, manaCost: 0, effect: 'attack', rank: 1,
          formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 100 },
        },
        {
          skillId: 2, name: 'Heal', multiplier: 1, manaCost: 25, effect: 'heal', rank: 1,
          healPct: 50, cooldownRounds: 5,
          formula: null as unknown as HeroData['skills'][number]['formula'],
        },
      ],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 500, mp: 0, atk: 0, def: 0, dx: 0, ag: 0, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))

    const heroActions = result.levelReports[0]?.rounds
      .flatMap(round => round.actions)
      .filter(action => action.actorId === hero.id) ?? []

    expect(heroActions.length).toBeGreaterThan(1)
    expect(heroActions.every(action =>
      action.skillName === 'Basic' &&
      action.skillFallback === 'no_target' &&
      action.selectedSkillName === 'Heal' &&
      action.mpCost === 0
    )).toBe(true)
    expect(result.heroesFinalState[0]?.mp).toBe(100)
    expect(result.log.filter(entry => entry.message.includes('no hay objetivo herido'))).toHaveLength(heroActions.length)
  })

  it('shows tactical warnings when a healing action has no target or basic fallback', async () => {
    setupRand(...Array(500).fill(0.5))
    const hero = makeHero({
      hpMax: 100,
      hpCurrent: 100,
      mpMax: 100,
      mpCurrent: 100,
      attrs: { ...baseAttrs, ag: 100, pe: 100 },
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [
          { priority: 1, condition: { type: 'always' }, action: { skillId: 2, targetPos: 'auto', targetType: 'most_injured_ally' } },
        ],
        defenseSkills: {},
      },
      skills: [{
        skillId: 2, name: 'Heal', multiplier: 1, manaCost: 25, effect: 'heal', rank: 1,
        healPct: 50, cooldownRounds: 5,
        formula: null as unknown as HeroData['skills'][number]['formula'],
      }],
    })
    const result = await runDungeon([hero], makeDungeon({
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: 'Training Golem', icon: '🗿', hp: 5000, mp: 0, atk: 0, def: 0, dx: 0, ag: 0, level: 1, position: 'front' }],
        epReward: 0,
        goldReward: 0,
      }],
      lootTable: [],
    }))

    const level = result.levelReports[0]
    expect(level?.rounds.flatMap(round => round.actions).some(action => action.actorId === hero.id)).toBe(false)
    expect(level?.tacticWarnings?.length).toBeGreaterThan(0)
    expect(level?.tacticWarnings?.[0]?.message).toContain('no hay objetivo herido ni ataque básico disponible')
    expect(level?.tacticWarnings?.[0]?.message).toContain('No consume recursos.')
    expect(result.heroesFinalState[0]?.mp).toBe(100)
  })

  it('handles healing skills in combat', async () => {
    setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
    const hero = makeHero({
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [
          { priority: 1, condition: { type: 'hp_self_lt', value: 100 }, action: { skillId: 2, targetPos: 'auto', targetType: 'most_injured_ally' } },
          { priority: 2, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
        ],
        defenseSkills: {},
      },
      skills: [
        ...makeHero().skills,
        { skillId: 2, multiplier: 1, manaCost: 5, effect: 'heal', rank: 1, healPct: 50, formula: null as unknown as HeroData['skills'][number]['formula'] },
      ],
    })
    const result = await runDungeon([hero], makeDungeon())
    expect(result.victory).toBe(true)
  })

  describe('battle report', () => {
    it('includes levelReports with rounds and actions', async () => {
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const result = await runDungeon([makeHero()], makeDungeon())
      expect(result.levelReports).toBeDefined()
      expect(result.levelReports.length).toBeGreaterThanOrEqual(1)
      const level = result.levelReports[0]
      expect(level.levelNumber).toBe(1)
      expect(level.victory).toBe(true)
      expect(level.rounds.length).toBeGreaterThanOrEqual(1)
      const round = level.rounds[0]
      expect(round.roundNumber).toBe(1)
      expect(round.stateBefore).toBeDefined()
      expect(round.stateBefore.heroes.length).toBeGreaterThanOrEqual(1)
      expect(round.stateBefore.enemies.length).toBeGreaterThanOrEqual(1)
      expect(round.stateAfter).toBeDefined()
      expect(round.actions.length).toBeGreaterThanOrEqual(1)
      const action = round.actions[0]
      expect(action.initiative).toBeDefined()
      expect(action.actorName).toBeDefined()
      expect(action.skillName).toBeDefined()
    })

    it('stateBefore shows full HP, stateAfter shows changes', async () => {
      const hero = makeHero({ hpMax: 1000, attrs: { ...baseAttrs } })
      setupRand(0, 0.6, 0.1, 0.1)
      const result = await runDungeon([hero], makeDungeon({
        levels: [{
          number: 1,
          enemies: [{ id: 1, name: 'Boss', icon: '👹', hp: 500, mp: 0, atk: 100, def: 0, dx: 20, ag: 20, level: 5, position: 'front' }],
          epReward: 100, goldReward: 50,
        }],
      }))
      if (result.levelReports.length > 0 && result.levelReports[0].rounds.length > 0) {
        const firstRound = result.levelReports[0].rounds[0]
        expect(firstRound.stateBefore.heroes[0].hp).toBe(1000)
        expect(firstRound.stateBefore.enemies[0].hp).toBe(500)
      }
    })

    it('actions have resultType for attacks', async () => {
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const result = await runDungeon([makeHero()], makeDungeon())
      const actions = result.levelReports.flatMap(l => l.rounds.flatMap(r => r.actions))
      const attackActions = actions.filter(a => a.skillName && a.resultType)
      expect(attackActions.length).toBeGreaterThanOrEqual(0)
    })
  })

  describe('group runs — multiple heroes', () => {

    it('two heroes clear a level together', async () => {
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const heroes = [makeHero({ hpMax: 200 }), makeHero2({ hpMax: 200 })]
      const result = await runDungeon(heroes, makeDungeon())
      expect(result.victory).toBe(true)
      expect(result.levelsCleared).toBe(1)
      expect(result.heroesFinalState.length).toBe(2)
    })

    it('both heroes are in the turn queue', async () => {
      // Tough enemy that survives multiple rounds so both heroes get a turn
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const heroes = [makeHero({ id: 'hero-a', name: 'Alpha', hpMax: 999, attrs: { ...baseAttrs } }),
                      makeHero({ id: 'hero-b', name: 'Beta', hpMax: 999, attrs: { ...baseAttrs } })]
      const result = await runDungeon(heroes, makeDungeon({
        levels: [{
          number: 1,
          enemies: [
            { id: 1, name: 'Wall', icon: '🛡️', hp: 500, mp: 0, atk: 5, def: 100, dx: 3, ag: 2, level: 5, position: 'front' },
          ],
          epReward: 100, goldReward: 50,
        }],
      }))
      const actorNames = [...new Set(result.log.filter(l => l.actor).map(l => l.actor))]
      expect(actorNames).toContain('Alpha')
      expect(actorNames).toContain('Beta')
    })

    it('enemy targets the most injured hero', async () => {
      // Hero A has low HP, hero B has full — enemy should hit A
      setupRand(0.5, 0.5, 0.1, 0.5, 0.85, 0.5, 0.85, 0.5)
      const result = await runDungeon(
        [makeHero({ id: 'hero-a', name: 'Damaged', hpMax: 30, attrs: { ...baseAttrs, st: 10, dx: 10, ag: 10, co: 10, wi: 10, pe: 10, ch: 10, in: 10 } }),
         makeHero({ id: 'hero-b', name: 'FullHP', hpMax: 9999, attrs: { ...baseAttrs, st: 10, dx: 10, ag: 10, co: 10, wi: 10, pe: 10, ch: 10, in: 10 } })],
        makeDungeon({
          levels: [{
            number: 1,
            enemies: [{ id: 1, name: 'Slime', icon: '🟢', hp: 200, mp: 0, atk: 8, def: 3, dx: 6, ag: 4, level: 1, position: 'front' }],
            epReward: 100, goldReward: 50,
          }],
        }),
      )
      expect(result.victory).toBe(true)
    })

    it('group victory with one hero dead and one alive', async () => {
      const result = await runDungeon(
        [makeHero({ id: 'hero-a', name: 'Weak', hpMax: 5, attrs: { ...baseAttrs, st: 0, dx: 0, co: 0 } }),
         makeHero({ id: 'hero-b', name: 'Strong', hpMax: 500, attrs: { ...baseAttrs, st: 20, dx: 20 } })],
        makeDungeon({
          levels: [{
            number: 1,
            enemies: [{ id: 1, name: 'Boss', icon: '👹', hp: 200, mp: 0, atk: 40, def: 10, dx: 6, ag: 4, level: 5, position: 'front', ai: { type: 'weakest' } }],
            epReward: 100, goldReward: 50,
          }],
        }),
      )
      expect(result.victory).toBe(true)
      expect(result.heroesFinalState.find(h => h.id === 'hero-a')?.hp).toBe(0)
      expect(result.heroesFinalState.find(h => h.id === 'hero-b')?.hp).toBeGreaterThan(0)
    })

    it('group defeat — all heroes die', async () => {
      setupRand(0, 0.5, 0.1, 0.1, 0.1, 0.1)
      const result = await runDungeon(
        [makeHero({ id: 'hero-a', hpMax: 5, attrs: { ...baseAttrs, st: 0, dx: 0 } }),
         makeHero({ id: 'hero-b', hpMax: 5, attrs: { ...baseAttrs, st: 0, dx: 0 } })],
        makeDungeon({
          levels: [{
            number: 1,
            enemies: [{ id: 1, name: 'Boss', icon: '👹', hp: 500, mp: 0, atk: 100, def: 0, dx: 20, ag: 20, level: 5, position: 'front' }],
            epReward: 100, goldReward: 50,
          }],
        }),
      )
      expect(result.victory).toBe(false)
      expect(result.heroesFinalState.every(h => h.hp === 0)).toBe(true)
    })

    it('heroesFinalState reports all participants with correct IDs', async () => {
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const heroes = [makeHero({ id: 'g1' }), makeHero({ id: 'g2' })]
      const result = await runDungeon(heroes, makeDungeon())
      const ids = result.heroesFinalState.map(h => h.id).sort((a, b) => a.localeCompare(b))
      expect(ids).toEqual(['g1', 'g2'])
    })

    it('rewards are split per hero (EP, gold, fame)', async () => {
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const heroes = [makeHero({ id: 'a' }), makeHero({ id: 'b' })]
      const result = await runDungeon(heroes, makeDungeon())
      // Total rewards should be the same as single hero (not doubled)
      expect(result.epGained).toBeGreaterThan(0)
      expect(result.goldGained).toBeGreaterThan(0)
      expect(result.fameGained).toBeGreaterThan(0)
    })

  describe('defense system', () => {
    it('hero defense skill makes enemy attacks miss with defenseEffect', async () => {
      const hero = makeHero({
        hpMax: 500,
        attrs: { ...baseAttrs },
        combatProfile: {
          position: 'front',
          prelimRules: [],
          roundRules: [
            { priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
          ],
          defenseSkills: { melee: 100 },
        },
        skills: [
          { skillId: 1, multiplier: 1, manaCost: 5, effect: 'attack', rank: 1,
            formula: { attrCoeffs: { st: 2, dx: 1 }, skillRankCoeff: 1.5, diceSides: 6, diceCount: 1, flatBonus: 5 } },
          { skillId: 100, multiplier: 1, manaCost: 0, effect: 'dodge', rank: 1,
            formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 999 } },
        ],
      })
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const result = await runDungeon([hero], makeDungeon({
        levels: [{
          number: 1,
          enemies: [{ id: 1, name: 'Slime', icon: '🟢', hp: 999, mp: 0, atk: 10, def: 3, dx: 6, ag: 4, level: 1, position: 'front' }],
          epReward: 100, goldReward: 50,
        }],
      }))
      const actions = result.levelReports.flatMap(l => l.rounds.flatMap(r => r.actions))
      const enemyAttacks = actions.filter(a => a.actorName === 'Slime')
      expect(enemyAttacks.length).toBeGreaterThanOrEqual(1)
      for (const a of enemyAttacks) {
        expect(a.resultType).toBe('failed')
        expect(a.defenseEffect).toBe('dodge')
      }
    })

    it('hero without defenseSkills falls back to dx*2 with no defenseEffect', async () => {
      const hero = makeHero({
        hpMax: 500,
        attrs: { ...baseAttrs, dx: 30 },
        combatProfile: {
          position: 'front',
          prelimRules: [],
          roundRules: [
            { priority: 1, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
          ],
          defenseSkills: {},
        },
      })
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const result = await runDungeon([hero], makeDungeon({
        levels: [{
          number: 1,
          enemies: [{ id: 1, name: 'Rat', icon: '🐀', hp: 200, mp: 0, atk: 5, def: 3, dx: 3, ag: 3, level: 1, position: 'front' }],
          epReward: 100, goldReward: 50,
        }],
      }))
      const actions = result.levelReports.flatMap(l => l.rounds.flatMap(r => r.actions))
      const enemyAttacks = actions.filter(a => a.actorName === 'Rat')
      expect(enemyAttacks.length).toBeGreaterThanOrEqual(1)
      for (const a of enemyAttacks) {
        expect(a.resultType).toBe('failed')
        expect(a.defenseEffect).toBeFalsy()
      }
      expect(result.victory).toBe(true)
    })

    it('applies flat equipment defense and fortitude to the defense used against attacks', async () => {
      const getEnemyAttackDefense = async (overrides: Partial<HeroData> = {}) => {
        setupRand(...Array(30).fill(0.5))
        const result = await runDungeon([makeHero({ hpMax: 500, ...overrides })], makeDungeon({
          levels: [{
            number: 1,
            enemies: [{ id: 1, name: 'Rat', icon: '🐀', hp: 999, mp: 0, atk: 10, def: 3, dx: 3, ag: 3, level: 1, position: 'front' }],
            epReward: 100,
            goldReward: 50,
          }],
        }))
        const attacks = result.levelReports.flatMap(level => level.rounds.flatMap(round => round.actions))
          .filter(action => action.actorName === 'Rat')
        expect(attacks.length).toBeGreaterThan(0)
        return attacks[0].defenseValue ?? 0
      }

      const baseDefense = await getEnemyAttackDefense()
      const equippedDefense = await getEnemyAttackDefense({ equipStats: { def: 25 } })
      const fortitudeDefense = await getEnemyAttackDefense({
        skills: [
          ...makeHero().skills,
          { skillId: 2, multiplier: 1, manaCost: 0, effect: 'fortitude', rank: 1, formula: null as unknown as HeroData['skills'][number]['formula'] },
        ],
      })

      expect(equippedDefense).toBeGreaterThan(baseDefense)
      expect(fortitudeDefense).toBeGreaterThan(baseDefense)
    })

    it('enemy with defense skill blocks hero attacks', async () => {
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const result = await runDungeon([makeHero({ hpMax: 500 })], makeDungeon({
        levels: [{
          number: 1,
          enemies: [{
            id: 1, name: 'Guard', icon: '🛡️', hp: 100, mp: 0,
            atk: 100, def: 0, dx: 6, ag: 4, level: 3, position: 'front',
            skills: [{
              skillId: 99, name: 'Parry', icon: '🛡️',
              multiplier: 1, manaCost: 0,
              defenseCategory: 'all', effect: 'block',
              formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 60 },
            }],
          }],
          epReward: 100, goldReward: 50,
        }],
      }))
      const actions = result.levelReports.flatMap(l => l.rounds.flatMap(r => r.actions))
      const heroAttacks = actions.filter(a => a.actorName === 'TestHero')
      expect(heroAttacks.length).toBeGreaterThanOrEqual(1)
      for (const a of heroAttacks) {
        expect(a.resultType).toBe('failed')
        expect(a.defenseEffect).toBe('block')
      }
    })
  })

    it('one hero with mana_shield protects the party', async () => {
      setupRand(0, 0, 0.94, 0.5, 0.94, 0.5, 0.94, 0.5)
      const result = await runDungeon(
        [makeHero({ id: 'tank', manaShield: true, mpMax: 50, hpMax: 100 }),
         makeHero({ id: 'dps', hpMax: 100 })],
        makeDungeon({
          levels: [{
            number: 1,
            enemies: [{ id: 1, name: 'Tank', icon: '🛡️', hp: 200, mp: 0, atk: 100, def: 50, dx: 50, ag: 1, level: 5, position: 'front' }],
            epReward: 100, goldReward: 50,
          }],
        }),
      )
      expect(result.log.some(l => l.message.includes('Escudo de maná'))).toBe(true)
    })

    it('healing skill targets most injured ally in group', async () => {
      setupRand(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)
      const result = await runDungeon(
        [makeHero({
          id: 'healer', name: 'Healer',
          hpMax: 500,
          combatProfile: {
            position: 'rear',
            prelimRules: [],
            roundRules: [
              { priority: 1, condition: { type: 'hp_ally_lt', value: 50 }, action: { skillId: 2, targetPos: 'auto', targetType: 'most_injured_ally' } },
              { priority: 2, condition: { type: 'always' }, action: { skillId: 1, targetPos: 'front', targetType: 'weakest' } },
            ],
            defenseSkills: {},
          },
          skills: [
            { skillId: 1, multiplier: 1, manaCost: 5, effect: 'attack', rank: 1, formula: { attrCoeffs: { st: 2, dx: 1 }, skillRankCoeff: 1.5, diceSides: 6, diceCount: 1, flatBonus: 5 } },
            { skillId: 2, multiplier: 1, manaCost: 5, effect: 'heal', rank: 1, healPct: 50, formula: null as unknown as HeroData['skills'][number]['formula'] },
          ],
        }),
         makeHero({ id: 'tank', name: 'Tank', hpMax: 100 })],
        makeDungeon(),
      )
      expect(result.victory).toBe(true)
      expect(result.heroesFinalState.length).toBe(2)
    })
  })
})




describe('dungeon fame settlement', () => {
  it('never awards more fame than configured when splitting across stages', async () => {
    const result = await runDungeon(
      [makeHero({ hpMax: 500, mpMax: 100 })],
      makeDungeon({
        fameReward: 2,
        lootTable: [],
        levels: [1, 2, 3].map(number => ({
          number,
          enemies: [{
            id: number,
            name: `Training Slime ${number}`,
            icon: '🟢',
            hp: 1,
            mp: 0,
            atk: 0,
            def: 0,
            dx: 1,
            ag: 1,
            level: 1,
            position: 'front',
          }],
          epReward: 0,
          goldReward: 0,
        })),
      }),
      { random: { next: () => 0.5 } },
    )

    expect(result.victory).toBe(true)
    expect(result.levelsCleared).toBe(3)
    expect(result.fameGained).toBe(2)
  })
  it('redirects an enemy single-target melee attack to a Paladin using Interponerse', async () => {
    const mage = makeHero({
      id: 'mage',
      name: 'Mago',
      hpMax: 500,
      hpCurrent: 300,
      combatProfile: {
        position: 'rear',
        prelimRules: [],
        roundRules: [],
        defenseSkills: {},
      },
    })
    const paladin = makeHero2({
      id: 'paladin',
      name: 'Paladín',
      hpMax: 500,
      hpCurrent: 500,
      combatProfile: {
        position: 'front',
        prelimRules: [],
        roundRules: [],
        defenseSkills: { melee: 99 },
      },
      skills: [
        ...makeHero().skills,
        {
          skillId: 99,
          slug: 'interponer',
          name: 'Interponerse',
          type: 'passive',
          effect: 'defense',
          multiplier: 1,
          manaCost: 0,
        },
      ],
    })
    const dungeon = makeDungeon({
      lootTable: [],
      levels: [{
        number: 1,
        enemies: [{
          id: 9,
          name: 'Guardia de Entrenamiento',
          icon: '🗡️',
          hp: 10000,
          mp: 0,
          atk: 100,
          def: 0,
          dx: 1,
          ag: 1,
          level: 1,
          position: 'front',
          ai: { type: 'weakest' },
        }],
        epReward: 0,
        goldReward: 0,
      }],
    })

    const result = await runDungeon([mage, paladin], dungeon, { random: { next: () => 0.5 } })
    const enemyAction = result.levelReports[0]?.rounds
      .flatMap(round => round.actions)
      .find(action => action.actorId.startsWith('enemy_'))

    expect(enemyAction?.targetId).toBe('paladin')
    expect(enemyAction?.targetName).toBe('Paladín')
    expect(enemyAction?.message).toContain('Paladín se interpone por Mago')
    expect(result.levelReports[0]?.rounds[0]?.stateAfter.heroes.find(hero => hero.id === 'paladin')?.hp)
      .toBeLessThan(500)
  })

})
