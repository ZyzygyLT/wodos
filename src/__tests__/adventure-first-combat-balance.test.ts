import { afterAll, describe, expect, it } from 'vitest'
import { calcHpMax, calcMpMax, type HeroAttrs, type SkillFormula } from '@/lib/combat-engine/formulas'
import { mergeHeroAttrs, normalizeLegacyCombatFormula } from '@/lib/dungeon-helpers'
import { runDungeon, type DungeonData, type EnemyData, type HeroData } from '@/lib/combat-engine/dungeon-runner'
import { createSeededRandom } from '@/engine/core/random/random-source'
import { createAdventureCombatDungeon } from '@/lib/adventures/combat-adapter'
import type { AdventureStepEnemy } from '@/lib/adventures/types'

type StarterAttack = {
  skillId: number
  name: string
  icon: string
  multiplier: number
  manaCost: number
  tags: string[]
  damageType: string
  diceSides: number
  diceDivisor: number
}

type StarterClass = {
  slug: string
  name: string
  position: string
  baseAttrs: Record<string, number>
  equipStats: Record<string, number>
  attack: StarterAttack
  fallbackAttacks?: StarterAttack[]
  defense: { skillId: number; name: string; category: 'melee' | 'ranged' | 'magic' }
  heal?: { skillId: number; name: string; icon: string; manaCost: number; healPct: number }
}

const HUMAN_MODIFIERS = { st: 1, co: 1, in: 1, dx: 1, ch: 1, ag: 1, pe: 1, wi: 1 }

const STARTER_CLASSES: StarterClass[] = [
  {
    slug: 'guerrero', name: 'Guerrero', position: 'front',
    baseAttrs: { st: 12, co: 10, dx: 6, ag: 4, in: 3, wi: 3, ch: 3, pe: 4 },
    equipStats: { st: 3, co: 2, atk: 5, armor: 5 },
    attack: { skillId: 1001, name: 'Golpe Básico', icon: '⚔️', multiplier: 1.2, manaCost: 0, tags: ['melee'], damageType: 'physical', diceSides: 6, diceDivisor: 2 },
    defense: { skillId: 1101, name: 'Bloquear', category: 'melee' },
  },
  {
    slug: 'mago', name: 'Mago', position: 'rear',
    baseAttrs: { st: 2, co: 4, dx: 4, ag: 3, in: 12, wi: 8, ch: 3, pe: 5 },
    equipStats: { in: 6, atk: 4, armor: 2 },
    fallbackAttacks: [
      { skillId: 1021, name: 'Bola de Fuego', icon: '🔥', multiplier: 1.5, manaCost: 10, tags: ['magic', 'fire'], damageType: 'fire', diceSides: 8, diceDivisor: 2 },
      { skillId: 1022, name: 'Rayo', icon: '⚡', multiplier: 1.4, manaCost: 8, tags: ['magic', 'lightning'], damageType: 'lightning', diceSides: 8, diceDivisor: 2 },
    ],
    attack: { skillId: 1002, name: 'Misil Arcano', icon: '🔮', multiplier: 1.3, manaCost: 6, tags: ['magic'], damageType: 'arcane', diceSides: 6, diceDivisor: 2 },
    defense: { skillId: 1102, name: 'Escudo Mágico', category: 'magic' },
  },
  {
    slug: 'arquero', name: 'Arquero', position: 'rear',
    baseAttrs: { st: 4, co: 5, dx: 10, ag: 8, in: 3, wi: 3, ch: 3, pe: 6 },
    equipStats: { dx: 3, co: 2, atk: 4, armor: 5 },
    attack: { skillId: 1003, name: 'Disparo Rápido', icon: '🏹', multiplier: 1.3, manaCost: 0, tags: ['ranged'], damageType: 'physical', diceSides: 6, diceDivisor: 2 },
    defense: { skillId: 1103, name: 'Esquivar', category: 'ranged' },
  },
  {
    slug: 'paladin', name: 'Paladín', position: 'front',
    baseAttrs: { st: 10, co: 8, dx: 5, ag: 3, in: 4, wi: 8, ch: 6, pe: 4 },
    equipStats: { st: 3, co: 2, atk: 5, armor: 5 },
    attack: { skillId: 1004, name: 'Golpe Sagrado', icon: '✨', multiplier: 1.4, manaCost: 5, tags: ['melee', 'magic'], damageType: 'light', diceSides: 6, diceDivisor: 2 },
    defense: { skillId: 1104, name: 'Interponerse', category: 'melee' },
  },
  {
    slug: 'asesino', name: 'Asesino', position: 'center',
    baseAttrs: { st: 4, co: 4, dx: 10, ag: 10, in: 3, wi: 2, ch: 4, pe: 6 },
    equipStats: { ag: 3, atk: 3, co: 2, armor: 5 },
    attack: { skillId: 1005, name: 'Navajazo', icon: '🗡️', multiplier: 1.3, manaCost: 0, tags: ['melee'], damageType: 'physical', diceSides: 4, diceDivisor: 2 },
    defense: { skillId: 1105, name: 'Esquivar Sombras', category: 'ranged' },
  },
  {
    slug: 'clerigo', name: 'Clérigo', position: 'rear',
    baseAttrs: { st: 4, co: 6, dx: 4, ag: 3, in: 6, wi: 10, ch: 8, pe: 4 },
    equipStats: { ag: 3, in: 2, atk: 3, armor: 2 },
    attack: { skillId: 1006, name: 'Castigo Sagrado', icon: '⚡', multiplier: 1.3, manaCost: 6, tags: ['magic'], damageType: 'light', diceSides: 6, diceDivisor: 2 },
    defense: { skillId: 1106, name: 'Bendición Protectora', category: 'magic' },
    heal: { skillId: 1206, name: 'Toque Curativo', icon: '💚', manaCost: 10, healPct: 25 },
  },
  {
    slug: 'barbaro', name: 'Bárbaro', position: 'front',
    baseAttrs: { st: 12, co: 10, dx: 5, ag: 5, in: 2, wi: 2, ch: 3, pe: 3 },
    equipStats: { st: 3, co: 2, atk: 5, armor: 5 },
    attack: { skillId: 1007, name: 'Hachazo', icon: '🪓', multiplier: 1.4, manaCost: 0, tags: ['melee'], damageType: 'physical', diceSides: 8, diceDivisor: 2 },
    defense: { skillId: 1107, name: 'Resistir', category: 'melee' },
  },
  {
    slug: 'druida', name: 'Druida', position: 'center',
    baseAttrs: { st: 4, co: 6, dx: 5, ag: 4, in: 8, wi: 8, ch: 4, pe: 6 },
    equipStats: { in: 6, atk: 4, armor: 2 },
    fallbackAttacks: [
      { skillId: 1028, name: 'Zarpa', icon: '🐾', multiplier: 1.2, manaCost: 0, tags: ['melee'], damageType: 'physical', diceSides: 6, diceDivisor: 2 },
    ],
    attack: { skillId: 1008, name: 'Fragmento de Hielo', icon: '❄️', multiplier: 1.3, manaCost: 8, tags: ['magic', 'ice'], damageType: 'ice', diceSides: 6, diceDivisor: 2 },
    defense: { skillId: 1108, name: 'Piel de Corteza', category: 'magic' },
    heal: { skillId: 1208, name: 'Cura Natural', icon: '🌿', manaCost: 8, healPct: 20 },
  },
]

const ENCOUNTERS: Array<{ name: string; enemies: AdventureStepEnemy[] }> = [
  {
    name: 'El Druida Corrupto',
    enemies: [
      { name: 'Eldrin Corrupto', icon: '🧙', hp: 50, mp: 30, atk: 12, def: 4, dx: 10, ag: 8, level: 3, damageType: 'nature' },
      { name: 'Raíz Animada', icon: '🌿', hp: 30, mp: 0, atk: 8, def: 6, dx: 4, ag: 2, level: 2 },
    ],
  },
  {
    name: 'Emboscada en el Camino Ancho',
    enemies: [
      { name: 'Oso de Sombra', icon: '🐻', hp: 70, mp: 10, atk: 12, def: 8, dx: 6, ag: 6, level: 3, damageType: 'dark' },
    ],
  },
  {
    name: 'La Corrupción Primigenia',
    enemies: [
      { name: 'Corrupción Primigenia', icon: '👾', hp: 80, mp: 40, atk: 14, def: 5, dx: 8, ag: 6, level: 4, damageType: 'dark' },
    ],
  },
]

const RUNS_PER_MATCHUP = 20
const simulationSummary: string[] = []

function makeStarterHero(heroClass: StarterClass): HeroData {
  const attrs = Object.fromEntries(
    Object.entries(heroClass.baseAttrs).map(([key, value]) => [
      key,
      value + HUMAN_MODIFIERS[key as keyof typeof HUMAN_MODIFIERS],
    ]),
  ) as HeroAttrs & Record<string, number>
  const hpMax = calcHpMax(attrs, 1)
  const mpMax = calcMpMax(attrs)
  const effectiveAttrs = mergeHeroAttrs({ attrs, equipStats: heroClass.equipStats })
  const attackSkills: HeroData['skills'] = [...(heroClass.fallbackAttacks ?? []), heroClass.attack].map(attack => ({
    skillId: attack.skillId,
    type: 'active',
    name: attack.name,
    icon: attack.icon,
    effect: 'attack',
    multiplier: attack.multiplier,
    manaCost: attack.manaCost,
    rank: 1,
    cooldownRounds: 0,
    formula: normalizeLegacyCombatFormula({
      attrCoeffs: {},
      skillRankCoeff: 0,
      diceSides: attack.diceSides,
      diceCount: 1,
      diceDivisor: attack.diceDivisor,
      flatBonus: 0,
      damageType: attack.damageType,
    }, 'attack', attack.tags, attack.multiplier, effectiveAttrs),
    tags: attack.tags,
  }))
  const skills: HeroData['skills'] = [
    ...attackSkills,
    {
      skillId: heroClass.defense.skillId,
      type: 'passive',
      name: heroClass.defense.name,
      icon: '🛡️',
      effect: 'defense',
      multiplier: 1,
      manaCost: 0,
      rank: 1,
    },
  ]
  const roundRules: HeroData['combatProfile']['roundRules'] = []
  if (heroClass.heal) {
    skills.push({
      skillId: heroClass.heal.skillId,
      type: 'active',
      name: heroClass.heal.name,
      icon: heroClass.heal.icon,
      effect: 'heal',
      multiplier: 1,
      manaCost: heroClass.heal.manaCost,
      rank: 1,
      healPct: heroClass.heal.healPct,
      formula: {
        attrCoeffs: {},
        skillRankCoeff: 0,
        diceSides: 0,
        diceCount: 0,
        flatBonus: 0,
        healPct: heroClass.heal.healPct,
        damageType: 'light',
      } as unknown as SkillFormula,
      tags: ['heal'],
    })
    roundRules.push({
      priority: 1,
      condition: { type: 'hp_ally_lt', value: 30 },
      action: { skillId: heroClass.heal.skillId, targetPos: 'auto', targetType: 'most_injured_ally' },
    })
  }
  skills.push(
    {
      skillId: 1090,
      slug: 'organization',
      type: 'passive',
      name: 'Organización',
      icon: '🧭',
      effect: 'speed_up',
      multiplier: 1,
      manaCost: 0,
      rank: 1,
    },
    {
      skillId: 1091,
      slug: 'tomar-pocion',
      type: 'active',
      name: 'Tomar poción',
      icon: '🧪',
      effect: 'use_potion',
      multiplier: 1,
      manaCost: 0,
      rank: 1,
      tags: ['consumable', 'healing'],
    },
  )
  roundRules.push({
    priority: heroClass.heal ? 2 : 1,
    condition: { type: 'always' },
    action: { skillId: heroClass.attack.skillId, targetPos: 'front', targetType: 'weakest' },
  })
  return {
    id: `starter-${heroClass.slug}`,
    name: heroClass.name,
    level: 1,
    attrs,
    hpMax,
    mpMax,
    hpCurrent: hpMax,
    mpCurrent: mpMax,
    gold: 0,
    equipStats: heroClass.equipStats,
    combatProfile: {
      position: heroClass.position,
      initiativeSkill: 'organization',
      prelimRules: [],
      roundRules,
      defenseSkills: { [heroClass.defense.category]: heroClass.defense.skillId },
    },
    skills,
    consumables: [{ heroItemId: 'starter-potion', itemId: 999, healHp: 50 }],
  }
}

describe('First adventure — seeded starter class combat simulation', () => {
  afterAll(() => {
    process.stdout.write('\n--- El Bosque Susurrante: 20 simulaciones por clase y encuentro ---\n')
    for (const line of simulationSummary) process.stdout.write(line + '\n')
    process.stdout.write('\n')
  })

  for (const [encounterIndex, encounter] of ENCOUNTERS.entries()) {
    for (const [classIndex, heroClass] of STARTER_CLASSES.entries()) {
      it(`${heroClass.name} vs ${encounter.name}`, async () => {
        const hero = makeStarterHero(heroClass)
        const dungeon = createAdventureCombatDungeon(encounter.name, encounter.enemies)
        const startingHp = hero.hpMax
        let wins = 0
        let remainingHp = 0
        let rounds = 0

        for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
          const seed = (encounterIndex + 1) * 100_000 + (classIndex + 1) * 1_000 + run + 1
          const result = await runDungeon(
            [structuredClone(hero)],
            structuredClone(dungeon),
            { random: createSeededRandom(seed) },
          )
          if (result.victory) wins += 1
          remainingHp += result.heroesFinalState[0]?.hp ?? 0
          rounds += result.totalRounds
        }

        const winRate = Math.round((wins / RUNS_PER_MATCHUP) * 100)
        const averageHp = Math.round(remainingHp / RUNS_PER_MATCHUP)
        const averageRounds = (rounds / RUNS_PER_MATCHUP).toFixed(1)
        simulationSummary.push(
          `  ${heroClass.name.padEnd(9)} vs ${encounter.name}: ${wins}/${RUNS_PER_MATCHUP} (${winRate}%), HP medio ${averageHp}/${startingHp}, rondas ${averageRounds}`,
        )
        expect(wins).toBeGreaterThanOrEqual(16)
      })
    }
  }
})


const cumulativeSummary: string[] = []

describe('First adventure — cumulative combat path simulation', () => {
  afterAll(() => {
    process.stdout.write('\n--- El Bosque Susurrante: primer combate seguido del jefe ---\n')
    for (const line of cumulativeSummary) process.stdout.write(line + '\n')
    process.stdout.write('\n')
  })

  const finalBoss = ENCOUNTERS[2]

  for (const [pathIndex, firstEncounter] of ENCOUNTERS.slice(0, 2).entries()) {
    for (const [classIndex, heroClass] of STARTER_CLASSES.entries()) {
      it(`${heroClass.name} — ${firstEncounter.name} y jefe final`, async () => {
        const initialHero = makeStarterHero(heroClass)
        const firstDungeon = createAdventureCombatDungeon(firstEncounter.name, firstEncounter.enemies)
        const bossDungeon = createAdventureCombatDungeon(finalBoss.name, finalBoss.enemies)
        let fullAdventureWins = 0
        let finalHpTotal = 0
        let totalRounds = 0

        for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
          const seed = 5_000_000 + (pathIndex + 1) * 100_000 + (classIndex + 1) * 1_000 + run + 1
          const firstResult = await runDungeon(
            [structuredClone(initialHero)],
            structuredClone(firstDungeon),
            { random: createSeededRandom(seed) },
          )
          totalRounds += firstResult.totalRounds
          if (!firstResult.victory) continue

          const firstState = firstResult.heroesFinalState[0]
          const heroAfterFirstCombat: HeroData = {
            ...initialHero,
            hpCurrent: firstState?.hp ?? 0,
            mpCurrent: firstState?.mp ?? 0,
          }
          const bossResult = await runDungeon(
            [heroAfterFirstCombat],
            structuredClone(bossDungeon),
            { random: createSeededRandom(seed + 1_000_000) },
          )
          totalRounds += bossResult.totalRounds
          if (bossResult.victory) fullAdventureWins += 1
          finalHpTotal += bossResult.heroesFinalState[0]?.hp ?? 0
        }

        const winRate = Math.round((fullAdventureWins / RUNS_PER_MATCHUP) * 100)
        const averageFinalHp = Math.round(finalHpTotal / RUNS_PER_MATCHUP)
        const averageRounds = (totalRounds / RUNS_PER_MATCHUP).toFixed(1)
        cumulativeSummary.push(
          `  ${heroClass.name.padEnd(9)} — ${firstEncounter.name} + jefe: ${fullAdventureWins}/${RUNS_PER_MATCHUP} (${winRate}%), HP final medio ${averageFinalHp}, rondas ${averageRounds}`,
        )
        expect(fullAdventureWins).toBeGreaterThanOrEqual(16)
      })
    }
  }
})


const trainingSummary: string[] = []
const TRAINING_WOLF: AdventureStepEnemy = {
  name: 'Lobo Hambriento',
  icon: '🐺',
  hp: 30,
  mp: 0,
  atk: 8,
  def: 4,
  dx: 12,
  // The seeded wolf owns Organización (+5 AGI); the adventure adapter receives effective AGI.
  ag: 15,
  pe: 8,
  level: 1,
  damageType: 'physical',
}

describe('Campo de Entrenamiento — solo con héroes iniciales', () => {
  afterAll(() => {
    process.stdout.write('\n--- Campo de Entrenamiento: 20 recorridos completos por clase ---\n')
    for (const line of trainingSummary) process.stdout.write(line + '\n')
    process.stdout.write('\n')
  })

  for (const [classIndex, heroClass] of STARTER_CLASSES.entries()) {
    it(`${heroClass.name} completa las dos etapas contra uno y dos lobos`, async () => {
      const hero = makeStarterHero(heroClass)
      const firstDungeon = createAdventureCombatDungeon('Campo de Entrenamiento', [TRAINING_WOLF])
      const secondDungeon = createAdventureCombatDungeon('Campo de Entrenamiento', [TRAINING_WOLF, TRAINING_WOLF])
      const firstLevel = firstDungeon.levels[0]
      const secondLevel = secondDungeon.levels[0]
      if (!firstLevel || !secondLevel) throw new Error('Campo de Entrenamiento requires both seeded stages')

      const trainingDungeon: DungeonData = {
        ...firstDungeon,
        name: 'Campo de Entrenamiento',
        levels: [
          { ...firstLevel, number: 1 },
          { ...secondLevel, number: 2 },
        ],
      }
      let firstStageWins = 0
      let fullClears = 0
      let finalHpTotal = 0
      let totalRounds = 0

      for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
        const seed = 9_000_000 + (classIndex + 1) * 1_000 + run + 1
        const result = await runDungeon(
          [structuredClone(hero)],
          structuredClone(trainingDungeon),
          { random: createSeededRandom(seed) },
        )
        if (result.levelResults[0]?.victory) firstStageWins += 1
        if (result.victory) fullClears += 1
        finalHpTotal += result.heroesFinalState[0]?.hp ?? 0
        totalRounds += result.totalRounds
      }

      const winRate = Math.round((fullClears / RUNS_PER_MATCHUP) * 100)
      const averageHp = Math.round(finalHpTotal / RUNS_PER_MATCHUP)
      const averageRounds = (totalRounds / RUNS_PER_MATCHUP).toFixed(1)
      trainingSummary.push(
        `  ${heroClass.name.padEnd(9)}: etapa 1 ${firstStageWins}/${RUNS_PER_MATCHUP}; recorrido completo ${fullClears}/${RUNS_PER_MATCHUP} (${winRate}%), HP final medio ${averageHp}, rondas ${averageRounds}`,
      )
      expect(firstStageWins).toBeGreaterThanOrEqual(16)
      expect(fullClears).toBeGreaterThanOrEqual(16)
    })
  }
})


/**
 * Production seed fixture for Bosque Oscuro.
 * Keep these values aligned with prisma/seed.ts:
 * - Lobo Hambriento (enemy 1), including Organización.
 * - Oso Menor (enemy 2), including Escupir Veneno.
 * - Three real dungeon stages and their seeded enemy counts.
 */
function makeBosqueEnemy(kind: 'wolf' | 'bear', instanceId: number): EnemyData {
  if (kind === 'wolf') {
    return {
      id: instanceId,
      name: 'Lobo Hambriento',
      icon: '🐺',
      hp: 30,
      mp: 0,
      atk: 8,
      def: 4,
      dx: 12,
      ag: 10,
      pe: 8,
      level: 1,
      baseLevel: 1,
      growthFactor: 1.2,
      position: 'front',
      damageType: 'physical',
      ai: { type: 'weakest' },
      skills: [{
        skillId: 9001,
        name: 'Organización',
        icon: '🧭',
        type: 'passive',
        effect: 'speed_up',
        multiplier: 1,
        manaCost: 0,
      }],
    }
  }

  return {
    id: instanceId,
    name: 'Oso Menor',
    icon: '🐻',
    hp: 50,
    mp: 0,
    atk: 10,
    def: 6,
    dx: 6,
    ag: 4,
    pe: 4,
    level: 2,
    baseLevel: 2,
    growthFactor: 1.3,
    position: 'front',
    damageType: 'physical',
    ai: { type: 'strongest' },
    skills: [{
      skillId: 9002,
      name: 'Escupir Veneno',
      icon: '💚',
      type: 'active',
      effect: 'attack',
      multiplier: 1.2,
      manaCost: 0,
      cooldownRounds: 0,
      damageType: 'poison',
      attackCategory: 'ranged',
      formula: {
        attrCoeffs: {},
        skillRankCoeff: 0,
        diceSides: 6,
        diceCount: 1,
        diceDivisor: 2,
        flatBonus: 0,
        damageType: 'poison',
      },
    }],
  }
}

function makeBosqueOscuroDungeon(): DungeonData {
  const stage = (
    number: number,
    wolfCount: number,
    bearCount: number,
    locationName: string,
    epReward: number,
    goldReward: number,
  ) => {
    let instanceId = number * 100
    const enemies: EnemyData[] = []
    for (let index = 0; index < wolfCount; index += 1) {
      enemies.push(makeBosqueEnemy('wolf', instanceId++))
    }
    for (let index = 0; index < bearCount; index += 1) {
      enemies.push(makeBosqueEnemy('bear', instanceId++))
    }
    return { number, locationName, enemies, epReward, goldReward }
  }

  return {
    id: 9001,
    name: 'Bosque Oscuro',
    recommendedLevel: 2,
    difficulty: 1,
    epReward: 20,
    goldReward: 50,
    fameReward: 2,
    lootTable: [],
    levels: [
      stage(1, 2, 1, 'Entrada del Bosque', 5, 15),
      stage(2, 2, 1, 'Claro del Bosque', 7, 20),
      stage(3, 0, 2, 'Guardia del Bosque', 8, 15),
    ],
  }
}

const bosqueSummary: string[] = []

describe('Bosque Oscuro — balance con enemigos y etapas del seed de producción', () => {
  afterAll(() => {
    process.stdout.write('\n--- Bosque Oscuro real: 20 recorridos por clase en solitario ---\n')
    for (const line of bosqueSummary) process.stdout.write(line + '\n')
    process.stdout.write('\n')
  })

  for (const [classIndex, heroClass] of STARTER_CLASSES.entries()) {
    it(`${heroClass.name} completa las tres etapas en solitario`, async () => {
      const hero = makeStarterHero(heroClass)
      const dungeon = makeBosqueOscuroDungeon()
      const startingHp = hero.hpMax
      let firstStageWins = 0
      let fullClears = 0
      let finalHpTotal = 0
      let finalMpTotal = 0
      let totalRounds = 0

      for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
        const seed = 12_000_000 + (classIndex + 1) * 1_000 + run + 1
        const result = await runDungeon(
          [structuredClone(hero)],
          structuredClone(dungeon),
          { random: createSeededRandom(seed) },
        )
        if (result.levelResults[0]?.victory) firstStageWins += 1
        if (result.victory) fullClears += 1
        finalHpTotal += result.heroesFinalState[0]?.hp ?? 0
        finalMpTotal += result.heroesFinalState[0]?.mp ?? 0
        totalRounds += result.totalRounds
      }

      const winRate = Math.round((fullClears / RUNS_PER_MATCHUP) * 100)
      const averageHp = Math.round(finalHpTotal / RUNS_PER_MATCHUP)
      const averageMp = Math.round(finalMpTotal / RUNS_PER_MATCHUP)
      const averageRounds = (totalRounds / RUNS_PER_MATCHUP).toFixed(1)
      bosqueSummary.push(
        `  ${heroClass.name.padEnd(9)}: etapa 1 ${firstStageWins}/${RUNS_PER_MATCHUP}; recorrido ${fullClears}/${RUNS_PER_MATCHUP} (${winRate}%), HP ${averageHp}/${startingHp}, MP medio ${averageMp}, rondas ${averageRounds}`,
      )
      expect(firstStageWins).toBeGreaterThanOrEqual(16)
      expect(fullClears).toBeGreaterThanOrEqual(16)
    })
  }
})

const bosquePartySummary: string[] = []
const BOSQUE_REFERENCE_PARTY = [STARTER_CLASSES[0], STARTER_CLASSES[1], STARTER_CLASSES[2], STARTER_CLASSES[5], STARTER_CLASSES[3]]

describe('Bosque Oscuro — grupo de referencia de cinco héroes', () => {
  afterAll(() => {
    process.stdout.write('\n--- Bosque Oscuro real: grupo de cinco, 20 recorridos ---\n')
    for (const line of bosquePartySummary) process.stdout.write(line + '\n')
    process.stdout.write('\n')
  })

  it('el grupo de referencia completa las tres etapas', async () => {
    const party = BOSQUE_REFERENCE_PARTY.map((heroClass, index) => {
      const hero = makeStarterHero(heroClass)
      return { ...hero, id: `bosque-party-${index + 1}`, name: `${hero.name} ${index + 1}` }
    })
    const dungeon = makeBosqueOscuroDungeon()
    const startingHp = party.reduce((sum, hero) => sum + hero.hpMax, 0)
    let firstStageWins = 0
    let fullClears = 0
    let finalHpTotal = 0
    let totalRounds = 0

    for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
      const result = await runDungeon(
        structuredClone(party),
        structuredClone(dungeon),
        { random: createSeededRandom(13_000_000 + run + 1) },
      )
      if (result.levelResults[0]?.victory) firstStageWins += 1
      if (result.victory) fullClears += 1
      finalHpTotal += result.heroesFinalState.reduce((sum, hero) => sum + hero.hp, 0)
      totalRounds += result.totalRounds
    }

    const winRate = Math.round((fullClears / RUNS_PER_MATCHUP) * 100)
    const averageHp = Math.round(finalHpTotal / RUNS_PER_MATCHUP)
    const averageRounds = (totalRounds / RUNS_PER_MATCHUP).toFixed(1)
    bosquePartySummary.push(
      `  Grupo 5: etapa 1 ${firstStageWins}/${RUNS_PER_MATCHUP}; recorrido ${fullClears}/${RUNS_PER_MATCHUP} (${winRate}%), HP conjunto ${averageHp}/${startingHp}, rondas ${averageRounds}`,
    )
    expect(firstStageWins).toBeGreaterThanOrEqual(16)
    expect(fullClears).toBeGreaterThanOrEqual(16)
  })
})


const bosquePartySizeSummary: string[] = []
const BOSQUE_PARTY_CLASS_POOL = [STARTER_CLASSES[0], STARTER_CLASSES[1], STARTER_CLASSES[2], STARTER_CLASSES[5], STARTER_CLASSES[3]]

describe('Bosque Oscuro — sensibilidad al tamaño del grupo', () => {
  afterAll(() => {
    process.stdout.write('\n--- Bosque Oscuro real: grupos de dos, tres y cuatro ---\n')
    for (const line of bosquePartySizeSummary) process.stdout.write(line + '\n')
    process.stdout.write('\n')
  })

  for (const partySize of [2, 3, 4]) {
    it(`el grupo de ${partySize} héroes completa las tres etapas`, async () => {
      const party = BOSQUE_PARTY_CLASS_POOL.slice(0, partySize).map((heroClass, index) => {
        const hero = makeStarterHero(heroClass)
        return { ...hero, id: `bosque-party-${partySize}-${index + 1}`, name: `${hero.name} ${index + 1}` }
      })
      const dungeon = makeBosqueOscuroDungeon()
      const startingHp = party.reduce((sum, hero) => sum + hero.hpMax, 0)
      let firstStageWins = 0
      let fullClears = 0
      let finalHpTotal = 0
      let totalRounds = 0

      for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
        const result = await runDungeon(
          structuredClone(party),
          structuredClone(dungeon),
          { random: createSeededRandom(14_000_000 + partySize * 1_000 + run + 1) },
        )
        if (result.levelResults[0]?.victory) firstStageWins += 1
        if (result.victory) fullClears += 1
        finalHpTotal += result.heroesFinalState.reduce((sum, hero) => sum + hero.hp, 0)
        totalRounds += result.totalRounds
        expect(result.heroesFinalState).toHaveLength(partySize)
        expect(result.heroesFinalState.every(hero => hero.hp >= 0)).toBe(true)
      }

      const winRate = Math.round((fullClears / RUNS_PER_MATCHUP) * 100)
      const averageHp = Math.round(finalHpTotal / RUNS_PER_MATCHUP)
      const averageRounds = (totalRounds / RUNS_PER_MATCHUP).toFixed(1)
      bosquePartySizeSummary.push(
        `  Grupo ${partySize}: etapa 1 ${firstStageWins}/${RUNS_PER_MATCHUP}; recorrido ${fullClears}/${RUNS_PER_MATCHUP} (${winRate}%), HP conjunto ${averageHp}/${startingHp}, rondas ${averageRounds}`,
      )
      expect(firstStageWins).toBeGreaterThanOrEqual(16)
      expect(fullClears).toBeGreaterThanOrEqual(16)
    })
  }
})


/**
 * Cuevas Olvidadas is the next production dungeon after Bosque Oscuro.
 * This diagnostic uses minimum-entry level 2 heroes with unspent level-up
 * attribute points, matching the current progression rules.
 */
function makeCuevasEnemy(kind: 'bat' | 'scorpion', instanceId: number): EnemyData {
  if (kind === 'bat') {
    return {
      id: instanceId,
      name: 'Murciélago Gigante',
      icon: '🦇',
      hp: 25,
      mp: 0,
      atk: 9,
      def: 3,
      dx: 14,
      ag: 12,
      pe: 14,
      level: 2,
      baseLevel: 2,
      growthFactor: 1.2,
      // Cuevas Olvidadas overrides this enemy's base position to front in every stage.
      position: 'front',
      damageType: 'physical',
      ai: { type: 'weakest' },
      skills: [
        {
          skillId: 9003,
          name: 'Organización',
          icon: '🧭',
          type: 'passive',
          effect: 'speed_up',
          multiplier: 1,
          manaCost: 0,
        },
      ],
    }
  }

  return {
    id: instanceId,
    name: 'Escorpión de Arena',
    icon: '🦂',
    hp: 40,
    mp: 5,
    atk: 12,
    def: 8,
    dx: 8,
    ag: 6,
    pe: 7,
    level: 3,
    baseLevel: 3,
    growthFactor: 1.3,
    position: 'front',
    damageType: 'physical',
    ai: { type: 'weakest' },
    skills: [
      {
        skillId: 9007,
        name: 'Esquivar',
        icon: '💨',
        type: 'passive',
        effect: 'defense',
        multiplier: 1,
        manaCost: 0,
        defenseCategory: 'ranged',
      },
    ],
  }
}

function makeCuevasOlvidadasDungeon(): DungeonData {
  const stage = (
    number: number,
    batCount: number,
    scorpionCount: number,
    locationName: string,
    epReward: number,
    goldReward: number,
  ) => {
    let instanceId = 300 + number * 100
    const enemies: EnemyData[] = []
    for (let index = 0; index < batCount; index += 1) {
      enemies.push(makeCuevasEnemy('bat', instanceId++))
    }
    for (let index = 0; index < scorpionCount; index += 1) {
      enemies.push(makeCuevasEnemy('scorpion', instanceId++))
    }
    return { number, locationName, enemies, epReward, goldReward }
  }

  return {
    id: 9002,
    name: 'Cuevas Olvidadas',
    recommendedLevel: 4,
    difficulty: 2,
    epReward: 35,
    goldReward: 80,
    fameReward: 3,
    lootTable: [],
    levels: [
      stage(1, 2, 0, 'Entrada de la Cueva', 10, 25),
      stage(2, 2, 1, 'Cámaras Internas', 12, 30),
      stage(3, 1, 2, 'Santuario Olvidado', 13, 25),
    ],
  }
}

function makeMinimumEntryHero(heroClass: StarterClass): HeroData {
  const hero = makeStarterHero(heroClass)
  const attrs: HeroAttrs = {
    st: hero.attrs.st ?? 0,
    co: hero.attrs.co ?? 0,
    in: hero.attrs.in ?? 0,
    dx: hero.attrs.dx ?? 0,
    ch: hero.attrs.ch ?? 0,
    ag: hero.attrs.ag ?? 0,
    pe: hero.attrs.pe ?? 0,
    wi: hero.attrs.wi ?? 0,
  }
  const hpMax = calcHpMax(attrs, 2)
  const mpMax = calcMpMax(attrs)
  return {
    ...hero,
    level: 2,
    hpMax,
    mpMax,
    hpCurrent: hpMax,
    mpCurrent: mpMax,
  }
}

const cavesSoloSummary: string[] = []

describe('Cuevas Olvidadas — diagnóstico de entrada mínima en solitario', () => {
  afterAll(() => {
    process.stdout.write('\n--- Cuevas Olvidadas real: nivel mínimo de entrada, solitario ---\n')
    for (const line of cavesSoloSummary) process.stdout.write(line + '\n')
    process.stdout.write('\n')
  })

  for (const [classIndex, heroClass] of STARTER_CLASSES.entries()) {
    it(`${heroClass.name} contra Cuevas Olvidadas al nivel 2`, async () => {
      const hero = makeMinimumEntryHero(heroClass)
      const dungeon = makeCuevasOlvidadasDungeon()
      const startingHp = hero.hpMax
      let firstStageWins = 0
      let fullClears = 0
      let finalHpTotal = 0
      let finalMpTotal = 0
      let totalRounds = 0

      for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
        const result = await runDungeon(
          [structuredClone(hero)],
          structuredClone(dungeon),
          { random: createSeededRandom(15_000_000 + (classIndex + 1) * 1_000 + run + 1) },
        )
        if (result.levelResults[0]?.victory) firstStageWins += 1
        if (result.victory) fullClears += 1
        finalHpTotal += result.heroesFinalState[0]?.hp ?? 0
        finalMpTotal += result.heroesFinalState[0]?.mp ?? 0
        totalRounds += result.totalRounds
        expect(result.heroesFinalState).toHaveLength(1)
        expect(result.heroesFinalState[0]?.hp ?? 0).toBeGreaterThanOrEqual(0)
      }

      const winRate = Math.round((fullClears / RUNS_PER_MATCHUP) * 100)
      const averageHp = Math.round(finalHpTotal / RUNS_PER_MATCHUP)
      const averageMp = Math.round(finalMpTotal / RUNS_PER_MATCHUP)
      const averageRounds = (totalRounds / RUNS_PER_MATCHUP).toFixed(1)
      cavesSoloSummary.push(
        `  ${heroClass.name.padEnd(9)}: etapa 1 ${firstStageWins}/${RUNS_PER_MATCHUP}; recorrido ${fullClears}/${RUNS_PER_MATCHUP} (${winRate}%), HP ${averageHp}/${startingHp}, MP medio ${averageMp}, rondas ${averageRounds}`,
      )
    })
  }
})

const cavesPartySummary: string[] = []

describe('Cuevas Olvidadas — grupo de cinco al nivel mínimo de entrada', () => {
  afterAll(() => {
    process.stdout.write('\n--- Cuevas Olvidadas real: grupo de cinco, nivel 2 ---\n')
    for (const line of cavesPartySummary) process.stdout.write(line + '\n')
    process.stdout.write('\n')
  })

  it('mide la progresión del grupo de referencia', async () => {
    const party = BOSQUE_REFERENCE_PARTY.map(heroClass => makeMinimumEntryHero(heroClass))
      .map((hero, index) => ({ ...hero, id: `caves-party-${index + 1}`, name: `${hero.name} ${index + 1}` }))
    const dungeon = makeCuevasOlvidadasDungeon()
    const startingHp = party.reduce((sum, hero) => sum + hero.hpMax, 0)
    let firstStageWins = 0
    let fullClears = 0
    let finalHpTotal = 0
    let totalRounds = 0

    for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
      const result = await runDungeon(
        structuredClone(party),
        structuredClone(dungeon),
        { random: createSeededRandom(16_000_000 + run + 1) },
      )
      if (result.levelResults[0]?.victory) firstStageWins += 1
      if (result.victory) fullClears += 1
      finalHpTotal += result.heroesFinalState.reduce((sum, hero) => sum + hero.hp, 0)
      totalRounds += result.totalRounds
      expect(result.heroesFinalState).toHaveLength(5)
      expect(result.heroesFinalState.every(hero => hero.hp >= 0)).toBe(true)
    }

    const winRate = Math.round((fullClears / RUNS_PER_MATCHUP) * 100)
    const averageHp = Math.round(finalHpTotal / RUNS_PER_MATCHUP)
    const averageRounds = (totalRounds / RUNS_PER_MATCHUP).toFixed(1)
    cavesPartySummary.push(
      `  Grupo 5: etapa 1 ${firstStageWins}/${RUNS_PER_MATCHUP}; recorrido ${fullClears}/${RUNS_PER_MATCHUP} (${winRate}%), HP conjunto ${averageHp}/${startingHp}, rondas ${averageRounds}`,
    )
  })
})


const maximumPartySummary: string[] = []

describe('Cuevas Olvidadas — grupo máximo de diez al nivel mínimo de entrada', () => {
  afterAll(() => {
    process.stdout.write('\\n--- Cuevas Olvidadas: grupo máximo de diez, nivel 2 ---\\n')
    for (const line of maximumPartySummary) process.stdout.write(line + '\\n')
    process.stdout.write('\\n')
  })

  it('mide el recorrido completo con diez héroes al nivel 2', async () => {
    const party = Array.from({ length: 10 }, (_, index) => {
      const heroClass = STARTER_CLASSES[index % STARTER_CLASSES.length]
      const hero = makeMinimumEntryHero(heroClass)
      return {
        ...hero,
        id: `caves-max-party-${index + 1}`,
        name: `${hero.name} ${index + 1}`,
      }
    })
    const dungeon = makeCuevasOlvidadasDungeon()
    const startingHp = party.reduce((sum, hero) => sum + hero.hpMax, 0)
    let firstStageWins = 0
    let fullClears = 0
    let finalHpTotal = 0
    let totalRounds = 0

    for (let run = 0; run < RUNS_PER_MATCHUP; run += 1) {
      const result = await runDungeon(
        structuredClone(party),
        structuredClone(dungeon),
        { random: createSeededRandom(17_000_000 + run + 1) },
      )
      if (result.levelResults[0]?.victory) firstStageWins += 1
      if (result.victory) fullClears += 1
      finalHpTotal += result.heroesFinalState.reduce((sum, hero) => sum + hero.hp, 0)
      totalRounds += result.totalRounds
      expect(result.heroesFinalState).toHaveLength(10)
      expect(result.heroesFinalState.every(hero =>
        Number.isFinite(hero.hp) && Number.isFinite(hero.mp) && hero.hp >= 0,
      )).toBe(true)
    }

    const winRate = Math.round((fullClears / RUNS_PER_MATCHUP) * 100)
    const averageHp = Math.round(finalHpTotal / RUNS_PER_MATCHUP)
    const averageRounds = (totalRounds / RUNS_PER_MATCHUP).toFixed(1)
    maximumPartySummary.push(
      `  Grupo 10: etapa 1 ${firstStageWins}/${RUNS_PER_MATCHUP}; recorrido ${fullClears}/${RUNS_PER_MATCHUP} (${winRate}%), HP conjunto ${averageHp}/${startingHp}, rondas ${averageRounds}`,
    )
  })
})
