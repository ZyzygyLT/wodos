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
  runDungeon,
  type DungeonData,
  type EnemyData,
  type EnemySkillRef,
  type HeroData,
} from '@/lib/combat-engine/dungeon-runner'
import { ENEMY_SKILL_SEEDS } from '@/lib/game-data/enemy-skill-seed'
import { BOSQUE_OSCURO_SEED, CUEVAS_OLVIDADAS_SEED, RUINAS_ANCESTRALES_SEED, STARTER_ENEMY_SEEDS } from '@/lib/game-data/starter-dungeon-seed'
import { HERO_CLASS_STARTER_SKILLS, HERO_STARTER_GENERIC_SKILL_SEEDS } from '@/lib/game-data/class-skill-seed'
import { HERO_STARTER_ITEM_SEEDS } from '@/lib/game-data/starter-item-seed'
import { HERO_CLASS_PROGRESSION_SKILLS } from '@/lib/game-data/progression-skill-seed'
import { HERO_PROGRESSION_ITEM_SEEDS } from '@/lib/game-data/progression-item-seed'
import {
  HERO_CLASS_SEEDS,
  HERO_RACE_SEEDS,
  HERO_STARTER_GENERIC_SKILL_SLUGS,
  HERO_STARTER_LOADOUTS,
} from '@/lib/game-data/character-seed'
import { normalizeEnemyCombatSkillFormula, buildHeroData } from '@/lib/dungeon-helpers'
import { applyDiceMultiplier, calcHpMax, calcMpMax } from '@/lib/combat-engine/formulas'
import { mergeAttrs, selectDefaultAttackSkill, selectStarterClassSkills } from '@/lib/hero-utils'
import { totalEpForLevel } from '@/lib/level-up'
import { createSeededRandom } from '@/engine/core/random/random-source'
import { calculateDefense, getDefenseBaseValue, getDefenseReaction } from '@/engine/core/combat/defense'

const PRODUCTION_ENEMIES = [...EARLY_ENEMY_SEEDS, ...LATE_GAME_ENEMY_SEEDS]
const ENEMY_BY_ID = new Map(PRODUCTION_ENEMIES.map(enemy => [enemy.id, enemy]))
const PARTY_SIZES = [1, 4, 5, 10]
const CLASS_PROGRESSION_SKILL_PATHS: Record<string, readonly string[]> = {
  guerrero: ['golpe-poderoso', 'tajo-profundo'],
  mago: ['llama-ardiente', 'meteoro'],
  arquero: ['disparo-precioso', 'tiro-certero'],
  paladin: ['martillo-justicia', 'castigo-divino'],
  asesino: ['golpe-sombras', 'punalada-letal'],
  clerigo: ['renovacion', 'cura-grupo'],
  barbaro: ['furia', 'torbellino'],
  druida: ['regeneracion', 'tranquilidad'],
}
const CLASS_PROGRESSION_ITEM_LOADOUTS: Record<string, readonly string[]> = {
  guerrero: ['mazo-guerra', 'cota-malla', 'yelmo-acero', 'cinturon-cuero', 'brazales-cuero'],
  mago: ['anillo-poder', 'cinturon-cuero', 'brazales-cuero', 'yelmo-acero'],
  arquero: ['collar-huesos', 'cinturon-cuero', 'brazales-cuero', 'yelmo-acero'],
  paladin: ['cota-malla', 'yelmo-acero', 'cinturon-cuero', 'brazales-cuero', 'escudo-roble'],
  asesino: ['collar-huesos', 'cinturon-cuero', 'brazales-cuero', 'yelmo-acero'],
  clerigo: ['anillo-poder', 'cinturon-cuero', 'brazales-cuero', 'yelmo-acero'],
  barbaro: ['mazo-guerra', 'cota-malla', 'yelmo-acero', 'cinturon-cuero', 'brazales-cuero'],
  druida: ['anillo-poder', 'cinturon-cuero', 'brazales-cuero', 'yelmo-acero'],
}
const STARTER_PARTY_COMPOSITIONS = [
  { size: 4, classSlugs: ['guerrero', 'clerigo', 'mago', 'arquero'] },
  { size: 5, classSlugs: ['guerrero', 'paladin', 'clerigo', 'mago', 'arquero'] },
  { size: 10, classSlugs: ['guerrero', 'paladin', 'clerigo', 'druida', 'mago', 'arquero', 'asesino', 'barbaro', 'guerrero', 'clerigo'] },
] as const

type DiagnosticBuildOptions = {
  level?: number
  skillSlugs?: readonly string[]
  itemSlugs?: readonly string[]
  attributeAllocation?: Record<string, number>
  goldBudget?: number
  supportSkillSlug?: string
  supportCondition?: { type: 'hp_self_lt'; value: number }
}

type DiagnosticBuildResult = {
  hero: HeroData
  progression: {
    level: number
    epTotal: number
    epSpent: number
    epRemaining: number
    goldSpent: number
    goldBudget: number
    goldRemaining: number
    freeAttrPointsSpent: number
    freeAttrPointsRemaining: number
    skillSlugs: string[]
    itemSlugs: string[]
  }
}

async function buildCanonicalHero(
  heroClass: (typeof HERO_CLASS_SEEDS)[number],
  instance = 1,
  options: DiagnosticBuildOptions = {},
): Promise<DiagnosticBuildResult> {
  const level = options.level ?? 1
  const skillSlugs = [...(options.skillSlugs ?? [])]
  const itemSlugs = [...(options.itemSlugs ?? [])]
  const attributeAllocation = options.attributeAllocation ?? {}
  const freeAttrPoints = level * 5
  const freeAttrPointsSpent = Object.values(attributeAllocation).reduce((sum, points) => sum + points, 0)
  if (freeAttrPointsSpent > freeAttrPoints) {
    throw new Error(`Diagnostic build spends ${freeAttrPointsSpent} free points at level ${level}`)
  }

  const humanRace = HERO_RACE_SEEDS.find(race => race.slug === 'humano')!
  const attrs = mergeAttrs(heroClass.baseAttrs, humanRace.attrMods)
  for (const [attribute, points] of Object.entries(attributeAllocation)) {
    if (!Number.isInteger(points) || points < 0) throw new Error(`Invalid allocation for ${attribute}`)
    attrs[attribute] = (attrs[attribute] ?? 0) + points
  }
  const typedAttrs = attrs as unknown as Parameters<typeof calcHpMax>[0]
  const hpMax = calcHpMax(typedAttrs, level)
  const mpMax = calcMpMax(typedAttrs)

  const classSkillRows = HERO_CLASS_STARTER_SKILLS
    .filter(skill => skill.classSlug === heroClass.slug)
    .map((skill, index) => ({ ...skill, id: index + 1 }))
  const starterClassSkills = selectStarterClassSkills(classSkillRows)
  const unlockedSlugs = new Set<string>([
    ...starterClassSkills.map(skill => skill.slug),
    ...HERO_STARTER_GENERIC_SKILL_SEEDS.map(skill => skill.slug),
  ])
  const progressionSkillRows = skillSlugs.map(slug => {
    const index = HERO_CLASS_PROGRESSION_SKILLS.findIndex(skill => skill.slug === slug)
    const seed = HERO_CLASS_PROGRESSION_SKILLS[index]
    if (!seed) throw new Error(`Missing canonical progression skill ${slug}`)
    if (seed.classSlug !== heroClass.slug) throw new Error(`Skill ${slug} does not belong to ${heroClass.slug}`)
    const requiredSlugs: readonly string[] = 'requiresSlugs' in seed ? seed.requiresSlugs as readonly string[] : []
    if (!requiredSlugs.every(requiredSlug => unlockedSlugs.has(requiredSlug))) {
      throw new Error(`Missing prerequisites for ${slug}`)
    }
    const raceReqSlugs = 'raceReqSlugs' in seed ? seed.raceReqSlugs as readonly string[] : []
    if (raceReqSlugs.length > 0 && !raceReqSlugs.includes(humanRace.slug)) {
      throw new Error(`Race restriction blocks ${slug} for ${humanRace.slug}`)
    }
    unlockedSlugs.add(seed.slug)
    return { ...seed, id: 2000 + index }
  })
  if (new Set(skillSlugs).size !== skillSlugs.length) throw new Error('Duplicate progression skill purchase')

  const progressionItemRows = itemSlugs.map(slug => {
    const seed = HERO_PROGRESSION_ITEM_SEEDS.find(item => item.slug === slug)
    if (!seed) throw new Error(`Missing canonical progression item ${slug}`)
    const data = { ...seed.data } as unknown as Record<string, unknown>
    const classReqSlugs = data.classReqSlugs as readonly string[] | undefined
    delete data.classReqSlugs
    const levelReq = typeof data.levelReq === 'number' ? data.levelReq : 1
    const price = typeof data.price === 'number' ? data.price : 0
    if (levelReq > level) throw new Error(`Level ${level} cannot equip ${slug}`)
    if (classReqSlugs && !classReqSlugs.includes(heroClass.slug)) {
      throw new Error(`Class restriction blocks ${slug} for ${heroClass.slug}`)
    }
    if (price <= 0) throw new Error(`Progression item ${slug} has no purchase price`)
    return {
      slug,
      data,
      price,
      slot: typeof data.slot === 'string' ? data.slot : null,
    }
  })
  const progressionSlots = progressionItemRows.map(item => item.slot).filter((slot): slot is string => slot !== null)
  if (new Set(progressionSlots).size !== progressionSlots.length) {
    throw new Error('Diagnostic loadout contains duplicate equipment slots')
  }

  const attackCandidates = starterClassSkills.filter(skill =>
    skill.type === 'active' && skill.effect === 'attack' && skill.tier === 1 && skill.manaCost <= mpMax
  )
  const defaultAttackSkill = selectDefaultAttackSkill(attackCandidates, heroClass.primaryAttr)
  if (!defaultAttackSkill) throw new Error(`No starter attack configured for ${heroClass.slug}`)
  const defaultHealSkill = starterClassSkills.find(skill =>
    skill.type === 'active' && skill.effect === 'heal' && skill.tier === 1 && skill.manaCost <= mpMax
  )
  const progressionAttackSkill = [...progressionSkillRows].reverse().find(skill =>
    ['attack', 'aoe_attack', 'critical_attack', 'armor_penetration'].includes(skill.effect)
  )
  const progressionHealSkill = [...progressionSkillRows].reverse().find(skill =>
    skill.effect === 'heal' && skill.manaCost <= mpMax
  )
  const configuredHealSkill = progressionHealSkill ?? defaultHealSkill
  const configuredAttackSkill = progressionAttackSkill ?? defaultAttackSkill
  const configuredSupportSkill = options.supportSkillSlug
    ? starterClassSkills.find(skill => skill.slug === options.supportSkillSlug)
    : undefined
  if (options.supportSkillSlug && (
    !configuredSupportSkill ||
    !['party_attack_up', 'defense_up'].includes(configuredSupportSkill.effect) ||
    configuredSupportSkill.manaCost > mpMax
  )) {
    throw new Error(`Unsupported or unaffordable diagnostic support skill ${options.supportSkillSlug}`)
  }
  const supportPriority = configuredSupportSkill ? 1 : 0
  const healPriority = supportPriority + 1
  const roundRules = [
    ...(configuredSupportSkill ? [{
      priority: supportPriority,
      condition: options.supportCondition ?? { type: 'always' },
      action: { skillId: configuredSupportSkill.id, targetPos: 'auto', targetType: 'weakest' as const },
    }] : []),
    ...(configuredHealSkill ? [
      {
        priority: healPriority,
        condition: { type: 'hp_ally_lt', value: 30 },
        action: { skillId: configuredHealSkill.id, targetPos: 'auto', targetType: 'most_injured_ally' as const },
      },
      {
        priority: healPriority + 1,
        condition: { type: 'hp_self_lt', value: 30 },
        action: { skillId: configuredHealSkill.id, targetPos: 'auto', targetType: 'self' as const },
      },
    ] : []),
    {
      priority: healPriority + (configuredHealSkill ? 2 : 0),
      condition: { type: 'always' },
      action: { skillId: configuredAttackSkill.id, targetPos: 'front', targetType: 'weakest' },
    },
  ]
  const classDefenseSkill = starterClassSkills.find(skill => 'defenseCategory' in skill)
  const defenseSkills: Record<string, number | null> = { melee: null, ranged: null, magic: null }
  if (classDefenseSkill && 'defenseCategory' in classDefenseSkill && typeof classDefenseSkill.defenseCategory === 'string') {
    defenseSkills[classDefenseSkill.defenseCategory] = classDefenseSkill.id
  }

  const loadout = HERO_STARTER_LOADOUTS[heroClass.slug]
  const starterItemSeeds = HERO_STARTER_ITEM_SEEDS.filter(item =>
    [loadout.weaponSlug, loadout.armorSlug, 'pocion-vida'].includes(item.slug)
  )
  const purchasedSlots = new Set(progressionSlots)
  const retainedStarterItems = starterItemSeeds.filter(item => {
    const slot = 'slot' in item.data ? item.data.slot : null
    return typeof slot !== 'string' || !purchasedSlots.has(slot)
  })
  const items = [
    ...retainedStarterItems.map((item, index) => {
      const slot = 'slot' in item.data ? item.data.slot : null
      return {
        id: `${heroClass.slug}-${instance}-starter-item-${index + 1}`,
        itemId: index + 1,
        equipped: slot != null,
        slot,
        upgradeLevel: null,
        runesIn: null,
        item: { id: index + 1, stats: item.data.stats, category: item.data.category },
      }
    }),
    ...progressionItemRows.map((item, index) => {
      const itemId = 100 + index
      return {
        id: `${heroClass.slug}-${instance}-progression-item-${index + 1}`,
        itemId,
        equipped: item.slot !== null,
        slot: item.slot,
        upgradeLevel: null,
        runesIn: null,
        item: { id: itemId, stats: item.data.stats, category: item.data.category },
      }
    }),
  ]

  const allSkillRows = [
    ...starterClassSkills,
    ...progressionSkillRows,
    ...HERO_STARTER_GENERIC_SKILL_SEEDS.map((skill, index) => ({ id: 1000 + index, ...skill })),
  ]
  const heroSkills = allSkillRows.map(skill => ({
    rank: 1,
    skill: {
      id: skill.id,
      slug: skill.slug,
      type: skill.type,
      name: skill.name,
      icon: skill.icon,
      multiplier: skill.multiplier,
      manaCost: skill.manaCost,
      effect: skill.effect,
      formula: skill.formula,
      tags: skill.tags,
      cooldownRounds: skill.cooldownRounds,
    },
  }))
  const profile = {
    id: `profile-${heroClass.slug}-${level}-${instance}`,
    dungeonLevel: null,
    position: heroClass.position,
    initiativeSkill: 'organization',
    prelimRules: [],
    roundRules,
    defenseSkills,
  }
  const hero = {
    id: `diagnostic-${heroClass.slug}-${level}-${instance}`,
    name: heroClass.name,
    level,
    attrs,
    hpMax,
    mpMax,
    hpCurrent: hpMax,
    mpCurrent: mpMax,
    gold: 0,
    combatProfiles: [profile],
    skills: heroSkills,
    items,
  }
  const epTotal = totalEpForLevel(level)
  const epSpent = progressionSkillRows.reduce((sum, skill) => sum + skill.epCost, 0)
  const goldSpent = progressionSkillRows.reduce((sum, skill) => sum + skill.goldCost, 0)
    + progressionItemRows.reduce((sum, item) => sum + item.price, 0)
  const goldBudget = options.goldBudget ?? goldSpent
  if (epSpent > epTotal) throw new Error(`Insufficient EP budget for ${heroClass.slug} at level ${level}`)
  if (goldSpent > goldBudget) throw new Error(`Insufficient gold budget for ${heroClass.slug} at level ${level}`)

  return {
    hero: await buildHeroData(hero, profile, { fullHealth: true }),
    progression: {
      level,
      epTotal,
      epSpent,
      epRemaining: epTotal - epSpent,
      goldSpent,
      goldBudget,
      goldRemaining: goldBudget - goldSpent,
      freeAttrPointsSpent,
      freeAttrPointsRemaining: freeAttrPoints - freeAttrPointsSpent,
      skillSlugs,
      itemSlugs,
    },
  }
}

async function buildCanonicalStarterHero(
  heroClass: (typeof HERO_CLASS_SEEDS)[number],
  instance = 1,
): Promise<HeroData> {
  return (await buildCanonicalHero(heroClass, instance)).hero
}

function buildCanonicalEnemy(
  enemySeed: (typeof STARTER_ENEMY_SEEDS)[number] | (typeof PRODUCTION_ENEMIES)[number],
): EnemyData {
  const loadout = getEnemySkillLoadout(enemySeed.name, enemySeed.level, enemySeed.position)
  const skills: EnemySkillRef[] = loadout.offensiveSkillSlugs.map((slug, index) => {
    const skill = ENEMY_SKILL_SEEDS.find(candidate => candidate.slug === slug)
    if (!skill) throw new Error(`Missing canonical enemy skill ${slug}`)
    const formula = skill.formula as { damageType?: string } | null
    return {
      skillId: 2000 + index,
      slug: skill.slug,
      name: skill.name,
      icon: skill.icon,
      type: skill.type,
      effect: skill.effect,
      multiplier: skill.multiplier,
      manaCost: skill.manaCost,
      cooldownRounds: skill.cooldownRounds,
      formula: normalizeEnemyCombatSkillFormula(enemySeed, skill),
      damageType: (formula?.damageType ?? enemySeed.damageType) as EnemyData['damageType'],
      attackCategory: skill.attackCategory ?? undefined,
    }
  })
  const defensiveSkills: EnemySkillRef[] = loadout.defensiveSkillSlugs.map((slug, index) => {
    const skill = HERO_CLASS_STARTER_SKILLS.find(candidate => candidate.slug === slug)
    if (!skill) throw new Error(`Missing canonical enemy defensive skill ${slug}`)
    return {
      skillId: 3000 + index,
      slug: skill.slug,
      name: skill.name,
      icon: skill.icon,
      type: skill.type,
      effect: skill.effect,
      multiplier: skill.multiplier,
      manaCost: skill.manaCost,
      cooldownRounds: skill.cooldownRounds,
      defenseCategory: 'defenseCategory' in skill ? skill.defenseCategory : undefined,
    }
  })
  skills.push(...defensiveSkills)
  if (loadout.hasInitiativeSkill) {
    const initiativeSkill = HERO_STARTER_GENERIC_SKILL_SEEDS[0]
    skills.unshift({
      skillId: 1999,
      name: initiativeSkill.name,
      icon: initiativeSkill.icon,
      type: initiativeSkill.type,
      effect: initiativeSkill.effect,
      multiplier: initiativeSkill.multiplier,
      manaCost: initiativeSkill.manaCost,
    })
  }
  return {
    id: enemySeed.id,
    name: enemySeed.name,
    icon: enemySeed.icon,
    hp: enemySeed.hp,
    mp: enemySeed.mp,
    atk: enemySeed.atk,
    def: enemySeed.def,
    dx: enemySeed.dx,
    ag: enemySeed.ag,
    pe: enemySeed.pe,
    level: enemySeed.level,
    baseLevel: enemySeed.baseLevel,
    growthFactor: enemySeed.growthFactor,
    position: enemySeed.position,
    damageType: enemySeed.damageType as EnemyData['damageType'],
    skillName: enemySeed.name,
    skillIcon: enemySeed.icon,
    armorName: '',
    ai: { type: enemySeed.ai.type },
    faction: enemySeed.faction ?? undefined,
    skills,
  }
}

function buildCanonicalStarterDungeon(): DungeonData {
  const enemyById = new Map(STARTER_ENEMY_SEEDS.map(enemy => [enemy.id, enemy]))
  return {
    id: 1,
    name: BOSQUE_OSCURO_SEED.name,
    levels: BOSQUE_OSCURO_SEED.levels.map(level => ({
      number: level.number,
      enemies: level.enemies.flatMap(encounter => {
        const enemySeed = enemyById.get(encounter.id)
        if (!enemySeed) throw new Error(`Missing canonical starter enemy ${encounter.id}`)
        return Array.from({ length: encounter.count }, () => buildCanonicalEnemy(enemySeed))
      }),
      epReward: level.epReward,
      goldReward: level.goldReward,
      locationName: level.locationName,
    })),
    epReward: BOSQUE_OSCURO_SEED.epReward,
    goldReward: BOSQUE_OSCURO_SEED.goldReward,
    fameReward: BOSQUE_OSCURO_SEED.fameReward,
    lootTable: [],
    recommendedLevel: BOSQUE_OSCURO_SEED.recommendedLevel,
    difficulty: BOSQUE_OSCURO_SEED.difficulty,
  }
}

function buildCanonicalEarlyDungeon(
  dungeonSeed: typeof CUEVAS_OLVIDADAS_SEED | typeof RUINAS_ANCESTRALES_SEED,
): DungeonData {
  const enemyById = new Map(PRODUCTION_ENEMIES.map(enemy => [enemy.id, enemy]))
  return {
    id: dungeonSeed.slug === 'cuevas-olvidadas' ? 4 : 5,
    name: dungeonSeed.name,
    levels: dungeonSeed.levels.map(level => ({
      number: level.number,
      enemies: level.enemies.flatMap(encounter => {
        const enemySeed = enemyById.get(encounter.id)
        if (!enemySeed) throw new Error(`Missing production enemy ${encounter.id}`)
        return Array.from({ length: encounter.count }, () => ({
          ...buildCanonicalEnemy(enemySeed),
          position: encounter.pos ?? enemySeed.position,
          isBoss: false,
        }))
      }),
      epReward: level.epReward,
      goldReward: level.goldReward,
      locationName: level.locationName,
    })),
    epReward: dungeonSeed.epReward,
    goldReward: dungeonSeed.goldReward,
    fameReward: dungeonSeed.fameReward,
    lootTable: [],
    recommendedLevel: dungeonSeed.recommendedLevel,
    difficulty: dungeonSeed.difficulty,
  }
}

function diagnosticGoldBudget(level: 8 | 15): number {
  const dungeonSlug = level === 8 ? 'torre-mago' : 'montana-dragon'
  const runs = level === 8 ? 3 : 2
  const reward = LATE_GAME_DUNGEON_SEEDS.find(dungeon => dungeon.slug === dungeonSlug)!.goldReward
  return runs * reward
}

function buildCanonicalProductionDungeon(
  dungeonSeed: (typeof LATE_GAME_DUNGEON_SEEDS)[number],
): DungeonData {
  const enemyById = new Map(PRODUCTION_ENEMIES.map(enemy => [enemy.id, enemy]))
  return {
    id: dungeonSeed.slug === 'torre-mago' ? 2 : 3,
    name: dungeonSeed.name,
    levels: dungeonSeed.levels.map(level => ({
      number: level.number,
      enemies: level.enemies.flatMap(encounter => {
        const enemySeed = enemyById.get(encounter.id)
        if (!enemySeed) throw new Error(`Missing production enemy ${encounter.id}`)
        return Array.from({ length: encounter.count }, () => ({
          ...buildCanonicalEnemy(enemySeed),
          position: encounter.pos ?? enemySeed.position,
          isBoss: 'isBoss' in encounter ? encounter.isBoss : false,
        }))
      }),
      epReward: level.epReward,
      goldReward: level.goldReward,
      locationName: level.locationName,
    })),
    epReward: dungeonSeed.epReward,
    goldReward: dungeonSeed.goldReward,
    fameReward: dungeonSeed.fameReward,
    lootTable: [],
    recommendedLevel: dungeonSeed.recommendedLevel,
    difficulty: dungeonSeed.difficulty,
  }
}

describe('production late-game dungeon balance diagnostics', () => {
  it('uses category-relevant attributes for the untrained defense baseline', () => {
    const attributes = { dx: 10, ag: 6, wi: 4 }

    expect(getDefenseBaseValue(attributes, 'melee')).toBe(20)
    expect(getDefenseBaseValue(attributes, 'ranged')).toBe(12)
    expect(getDefenseBaseValue(attributes, 'magic')).toBe(8)
    expect(getDefenseBaseValue({ dx: 7 }, 'ranged')).toBe(14)
    expect(getDefenseReaction('defense', 'bloquear')).toBe('block')
    expect(getDefenseReaction('defense', 'esquivar')).toBe('dodge')
    expect(getDefenseReaction('defense', 'esquivar-sombras')).toBe('dodge')
    expect(getDefenseReaction('defense', 'escudo-magico')).toBe('barrier')
    expect(getDefenseReaction('defense', 'interponer')).toBe('interpose')
    expect(getDefenseReaction('custom', 'escudo-magico')).toBe('custom')
    expect(calculateDefense({ attributes }).values).toEqual({
      melee: 20,
      ranged: 12,
      magic: 8,
    })
  })

  it('uses a canonical starter weapon, armor, and generic skill set for every class', () => {
    for (const heroClass of HERO_CLASS_SEEDS) {
      expect(HERO_STARTER_LOADOUTS[heroClass.slug]).toMatchObject({
        weaponSlug: expect.any(String),
        armorSlug: expect.any(String),
      })
    }

    expect(Object.keys(HERO_STARTER_LOADOUTS).sort())
      .toEqual(HERO_CLASS_SEEDS.map(heroClass => heroClass.slug).sort())
    expect(HERO_STARTER_GENERIC_SKILL_SLUGS).toEqual(['organization', 'tomar-pocion'])
    expect(HERO_STARTER_GENERIC_SKILL_SEEDS.map(skill => skill.slug))
      .toEqual([...HERO_STARTER_GENERIC_SKILL_SLUGS])
    const starterItemSlugs = HERO_STARTER_ITEM_SEEDS.map(item => item.slug)
    for (const heroClass of HERO_CLASS_SEEDS) {
      const loadout = HERO_STARTER_LOADOUTS[heroClass.slug]
      expect(starterItemSlugs).toContain(loadout.weaponSlug)
      expect(starterItemSlugs).toContain(loadout.armorSlug)
    }
    expect(starterItemSlugs).toContain('pocion-vida')
  })

  it('gives Cuevas Olvidadas distinct fast-striker and durable-frontline roles', () => {
    const bat = EARLY_ENEMY_SEEDS.find(enemy => enemy.name === 'Murciélago Gigante')!
    const scorpion = EARLY_ENEMY_SEEDS.find(enemy => enemy.name === 'Escorpión de Arena')!
    const batLoadout = getEnemySkillLoadout(bat.name, bat.level, bat.position)
    const scorpionLoadout = getEnemySkillLoadout(scorpion.name, scorpion.level, scorpion.position)

    expect(CUEVAS_OLVIDADAS_SEED.levels.map(level =>
      level.enemies.map(encounter => ({ id: encounter.id, count: encounter.count, pos: encounter.pos }))
    )).toEqual([
      [{ id: 3, count: 2, pos: 'center' }],
      [{ id: 3, count: 2, pos: 'center' }, { id: 4, count: 1, pos: 'front' }],
      [{ id: 4, count: 2, pos: 'front' }, { id: 3, count: 1, pos: 'center' }],
    ])

    expect(batLoadout).toMatchObject({
      offensiveSkillSlugs: ['ala-vengativa'],
      hasInitiativeSkill: true,
    })
    expect(scorpionLoadout).toMatchObject({
      defensiveSkillSlugs: ['esquivar'],
      hasInitiativeSkill: false,
    })
    expect(bat.dx + bat.ag + (bat.pe ?? 0)).toBeGreaterThan(
      scorpion.dx + scorpion.ag + (scorpion.pe ?? 0)
    )
    expect(scorpion.hp + scorpion.def).toBeGreaterThan(bat.hp + bat.def)
  })

  it('keeps Ruinas Ancestrales as a steadily escalating mixed formation', () => {
    expect(RUINAS_ANCESTRALES_SEED.levels.map(level => level.enemies.reduce((sum, enemy) => sum + enemy.count, 0)))
      .toEqual([3, 4, 4])
    expect(RUINAS_ANCESTRALES_SEED.levels.map(level => level.enemies.map(enemy => enemy.pos)))
      .toEqual([
        ['front', 'rear'],
        ['front', 'rear'],
        ['rear', 'front'],
      ])
  })

  it('uses the canonical level-one combat skills granted to every class', () => {
    for (const heroClass of HERO_CLASS_SEEDS) {
      const starterSkills = HERO_CLASS_STARTER_SKILLS.filter(skill => skill.classSlug === heroClass.slug)
      expect(starterSkills.length).toBeGreaterThan(0)
      expect(starterSkills.every(skill => skill.tier === 1)).toBe(true)
      expect(starterSkills.some(skill => skill.effect === 'attack' || skill.effect === 'aoe_attack')).toBe(true)
      expect(starterSkills.some(skill => skill.effect === 'defense')).toBe(true)
    }

    expect(HERO_CLASS_STARTER_SKILLS).toHaveLength(32)
  })

  it.each(HERO_CLASS_SEEDS)('builds a production-shaped level-one starter hero for $slug', async (heroClass) => {
    const hero = await buildCanonicalStarterHero(heroClass)
    const expectedClassSkills = HERO_CLASS_STARTER_SKILLS
      .filter(skill => skill.classSlug === heroClass.slug)
      .map(skill => skill.slug)

    expect(hero.attrs).toEqual(mergeAttrs(
      heroClass.baseAttrs,
      HERO_RACE_SEEDS.find(race => race.slug === 'humano')!.attrMods
    ))
    expect(hero.combatProfile.position).toBe(heroClass.position)
    expect(hero.combatProfile.initiativeSkill).toBe('organization')
    expect(hero.skills.map(skill => skill.slug)).toEqual([
      ...expectedClassSkills,
      ...HERO_STARTER_GENERIC_SKILL_SEEDS.map(skill => skill.slug),
    ])
    expect(hero.equipStats).toBeDefined()
    expect(hero.consumables).toHaveLength(1)
    expect(hero.consumables?.[0]).toMatchObject({ healHp: 50 })
    const configuredAttackId = hero.combatProfile.roundRules.at(-1)?.action.skillId
    expect(hero.skills.find(skill => skill.skillId === configuredAttackId)?.effect).toBe('attack')
  })

  it.each(STARTER_PARTY_COMPOSITIONS)('clears Bosque Oscuro with a $size-hero complementary party', async ({ classSlugs }) => {
    const party = await Promise.all(classSlugs.map(async (slug, index) => {
      const heroClass = HERO_CLASS_SEEDS.find(candidate => candidate.slug === slug)
      if (!heroClass) throw new Error(`Missing canonical hero class ${slug}`)
      return buildCanonicalStarterHero(heroClass, index + 1)
    }))
    const result = await runDungeon(party, buildCanonicalStarterDungeon(), {
      random: { next: () => 0.5 },
    })
    const diagnostic = {
      levelsCleared: result.levelsCleared,
      totalRounds: result.totalRounds,
      heroesFinalState: result.heroesFinalState,
      levelResults: result.levelResults,
    }

    expect(result.victory, JSON.stringify(diagnostic)).toBe(true)
    expect(result.levelReports).toHaveLength(BOSQUE_OSCURO_SEED.levels.length)
    expect(result.totalRounds).toBeGreaterThan(0)
    expect(result.heroesFinalState).toHaveLength(party.length)
    expect(result.heroesFinalState.every(hero =>
      Number.isFinite(hero.hp) && Number.isFinite(hero.mp) && hero.hp >= 0 && hero.mp >= 0
    )).toBe(true)
    expect(result.levelResults.every(level => level.rounds > 0)).toBe(true)
  })

  it.each(HERO_CLASS_SEEDS)('measures level-one solo Bosque Oscuro outcomes for $slug', async (heroClass) => {
    const hero = await buildCanonicalStarterHero(heroClass)
    const dungeon = buildCanonicalStarterDungeon()
    const outcomes: Array<{ seed: number; victory: boolean; levelsCleared: number; hp: number }> = []

    for (let seed = 1; seed <= 10; seed++) {
      const result = await runDungeon(structuredClone([hero]), structuredClone(dungeon), { random: createSeededRandom(seed) })
      outcomes.push({
        seed,
        victory: result.victory,
        levelsCleared: result.levelsCleared,
        hp: result.heroesFinalState[0]?.hp ?? 0,
      })
    }

    console.info('[starter-solo-balance]', JSON.stringify({
      class: heroClass.slug,
      wins: outcomes.filter(outcome => outcome.victory).length,
      total: outcomes.length,
      outcomes,
    }))
    expect(outcomes).toHaveLength(10)
    expect(outcomes.every(outcome =>
      Number.isInteger(outcome.levelsCleared) &&
      Number.isFinite(outcome.hp) &&
      outcome.hp >= 0
    )).toBe(true)
  })

  it.each(HERO_CLASS_SEEDS)('measures level-one solo outcomes for $slug after a defensive Constitution allocation', async (heroClass) => {
    const build = await buildCanonicalHero(heroClass, 1, { attributeAllocation: { co: 5 } })
    const dungeon = buildCanonicalStarterDungeon()
    const outcomes: Array<{ seed: number; victory: boolean; levelsCleared: number; hp: number }> = []

    for (let seed = 1; seed <= 10; seed++) {
      const result = await runDungeon(structuredClone([build.hero]), structuredClone(dungeon), { random: createSeededRandom(seed) })
      outcomes.push({
        seed,
        victory: result.victory,
        levelsCleared: result.levelsCleared,
        hp: result.heroesFinalState[0]?.hp ?? 0,
      })
    }

    console.info('[starter-solo-constitution]', JSON.stringify({
      class: heroClass.slug,
      wins: outcomes.filter(outcome => outcome.victory).length,      total: outcomes.length,
      outcomes,
    }))
    expect(outcomes).toHaveLength(10)
    expect(outcomes.every(outcome =>
      Number.isInteger(outcome.levelsCleared) &&
      Number.isFinite(outcome.hp) &&
      outcome.hp >= 0
    )).toBe(true)
  })

  it.each([
    ['constitution', { co: 5 }],
    ['intelligence', { in: 5 }],
    ['dexterity', { dx: 5 }],
    ['agility', { ag: 5 }],
    ['willpower', { wi: 5 }],
    ['constitution-and-willpower', { co: 3, wi: 2 }],
  ] as const)('measures level-one Mage solo outcomes with free points in %s', async (allocation, attributeAllocation) => {
    const build = await buildCanonicalHero(
      HERO_CLASS_SEEDS.find(heroClass => heroClass.slug === 'mago')!,
      1,
      { attributeAllocation },
    )
    const dungeon = buildCanonicalStarterDungeon()
    const outcomes: Array<{ seed: number; victory: boolean; levelsCleared: number; hp: number }> = []

    for (let seed = 1; seed <= 10; seed++) {
      const result = await runDungeon(structuredClone([build.hero]), structuredClone(dungeon), { random: createSeededRandom(seed) })
      outcomes.push({
        seed,
        victory: result.victory,
        levelsCleared: result.levelsCleared,
        hp: result.heroesFinalState[0]?.hp ?? 0,
      })
    }

    console.info('[starter-mage-allocation]', JSON.stringify({
      allocation,
      wins: outcomes.filter(outcome => outcome.victory).length,
      total: outcomes.length,
      outcomes,
    }))
    expect(outcomes).toHaveLength(10)
    expect(outcomes.every(outcome =>
      Number.isInteger(outcome.levelsCleared) &&
      Number.isFinite(outcome.hp) &&
      outcome.hp >= 0
    )).toBe(true)
  })

  it.each([
    { dungeon: CUEVAS_OLVIDADAS_SEED, level: CUEVAS_OLVIDADAS_SEED.levelReq, stage: 'entry' },
    { dungeon: CUEVAS_OLVIDADAS_SEED, level: CUEVAS_OLVIDADAS_SEED.recommendedLevel, stage: 'recommended' },
    { dungeon: RUINAS_ANCESTRALES_SEED, level: RUINAS_ANCESTRALES_SEED.levelReq, stage: 'entry' },
    { dungeon: RUINAS_ANCESTRALES_SEED, level: RUINAS_ANCESTRALES_SEED.recommendedLevel, stage: 'recommended' },
  ])('measures level-$level solo outcomes for every class in $dungeon.slug ($stage)', async ({ dungeon: dungeonSeed, level }) => {
    const dungeon = buildCanonicalEarlyDungeon(dungeonSeed)
    const randomSeeds = [11, 29, 47, 83, 101, 127, 149, 173, 197, 223]
    const results: Array<{
      class: string
      allocation: string
      wins: number
      runs: number
      averageLevelsCleared: number
      deaths: number
      averageHpRemainingPct: number
      averageDamageDealt: number
      averageDamageReceived: number
      averageHeroActions: number
      averageIncomingAttackHits: number
      averageHealingDone: number
      averageRounds: number
    }> = []

    for (const heroClass of HERO_CLASS_SEEDS) {
      const freePoints = level * 5
      const primaryPoints = Math.floor(freePoints * 0.7)
      const constitutionPoints = Math.floor(freePoints * 0.5)
      const allocations = [
        {
          name: 'primary-focus',
          values: {
            [heroClass.primaryAttr]: primaryPoints,
            [heroClass.secondaryAttr]: freePoints - primaryPoints,
          },
        },
        {
          name: 'survivability',
          values: {
            co: constitutionPoints,
            [heroClass.primaryAttr]: freePoints - constitutionPoints,
          },
        },
      ]

      for (const allocation of allocations) {
        const build = await buildCanonicalHero(heroClass, level, {
          level,
          attributeAllocation: allocation.values,
        })
        const outcomes: Array<{
          victory: boolean
          levelsCleared: number
          hp: number
          initialHp: number
          damageDealt: number
          damageReceived: number
          heroActions: number
          incomingAttackAttempts: number
          incomingAttackHits: number
          healingDone: number
          totalRounds: number
        }> = []
        for (const seed of randomSeeds) {
          const result = await runDungeon(structuredClone([build.hero]), structuredClone(dungeon), { random: createSeededRandom(seed) })
          const initialHp = result.levelReports[0]?.rounds[0]?.stateBefore.heroes[0]?.maxHp ?? build.hero.hpMax
          const heroId = build.hero.id
          const actions = result.levelReports.flatMap(floor => floor.rounds.flatMap(round => round.actions))
          const damageDealt = result.eventJournal.events.reduce((sum, envelope) => {
            const event = envelope.event
            if (event.type !== 'on_damage' || event.sourceId !== heroId || event.targetId === heroId) return sum
            return sum + (event.damage ?? 0)
          }, 0)
          const damageReceived = result.eventJournal.events.reduce((sum, envelope) => {
            const event = envelope.event
            if (event.type !== 'on_damage' || event.targetId !== heroId || event.sourceId === heroId) return sum
            return sum + (event.damage ?? 0)
          }, 0)
          const incomingAttackAttempts = actions.reduce((sum, action) => {
            if (action.actorId === heroId) return sum
            if (action.targetResults?.length) {
              return sum + action.targetResults.filter(target => target.targetId === heroId).length
            }
            return sum + (action.targetId === heroId ? 1 : 0)
          }, 0)
          const incomingAttackHits = actions.reduce((sum, action) => {
            if (action.actorId === heroId) return sum
            if (action.targetResults?.length) {
              return sum + action.targetResults.filter(target =>
                target.targetId === heroId && target.resultType !== 'failed'
              ).length
            }
            return sum + (action.targetId === heroId && action.resultType !== 'failed' ? 1 : 0)
          }, 0)
          const healingDone = actions.reduce((sum, action) => {
            if (action.healingResults) {
              return sum + action.healingResults
                .filter(target => target.targetId === heroId)
                .reduce((targetSum, target) => targetSum + target.amount, 0)
            }
            return sum + (action.targetId === heroId ? action.healAmount ?? 0 : 0)
          }, 0)
          outcomes.push({
            victory: result.victory,
            levelsCleared: result.levelsCleared,
            hp: result.heroesFinalState[0]?.hp ?? 0,
            initialHp,
            damageDealt,
            damageReceived,
            heroActions: actions.filter(action => action.actorId === heroId).length,
            incomingAttackAttempts,
            incomingAttackHits,
            healingDone,
            totalRounds: result.totalRounds,
          })
        }
        const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
        results.push({
          class: heroClass.slug,
          allocation: allocation.name,
          wins: outcomes.filter(outcome => outcome.victory).length,
          runs: outcomes.length,
          averageLevelsCleared: Number(mean(outcomes.map(outcome => outcome.levelsCleared)).toFixed(2)),
          deaths: outcomes.filter(outcome => outcome.hp <= 0).length,
          averageHpRemainingPct: Number(mean(outcomes.map(outcome => (outcome.hp / outcome.initialHp) * 100)).toFixed(1)),
          averageDamageDealt: Number(mean(outcomes.map(outcome => outcome.damageDealt)).toFixed(1)),
          averageDamageReceived: Number(mean(outcomes.map(outcome => outcome.damageReceived)).toFixed(1)),
          averageHeroActions: Number(mean(outcomes.map(outcome => outcome.heroActions)).toFixed(1)),
            averageIncomingAttackHits: Number(mean(outcomes.map(outcome => outcome.incomingAttackHits)).toFixed(1)),
          averageHealingDone: Number(mean(outcomes.map(outcome => outcome.healingDone)).toFixed(1)),
          averageRounds: Number(mean(outcomes.map(outcome => outcome.totalRounds)).toFixed(1)),
        })
      }
    }

    console.info('[early-dungeon-class-balance]', JSON.stringify({
      dungeon: dungeonSeed.slug,
      level,
      recommendedLevel: dungeonSeed.recommendedLevel,
      results,
    }))
    expect(results).toHaveLength(HERO_CLASS_SEEDS.length * 2)
    expect(results.every(result =>
      result.runs === randomSeeds.length &&
      Number.isFinite(result.averageLevelsCleared) &&
      Number.isFinite(result.averageHpRemainingPct)
    )).toBe(true)
  })

  it('measures level-four solo outcomes after buying the first class progression skill', async () => {
    const level = CUEVAS_OLVIDADAS_SEED.recommendedLevel
    const dungeon = buildCanonicalEarlyDungeon(CUEVAS_OLVIDADAS_SEED)
    const randomSeeds = [11, 29, 47, 83, 101, 127, 149, 173, 197, 223]
    const results = []

    for (const heroClass of HERO_CLASS_SEEDS) {
      const freePoints = level * 5
      const primaryPoints = Math.floor(freePoints * 0.7)
      const skillSlug = CLASS_PROGRESSION_SKILL_PATHS[heroClass.slug][0]
      const build = await buildCanonicalHero(heroClass, 1, {
        level,
        skillSlugs: [skillSlug],
        attributeAllocation: {
          [heroClass.primaryAttr]: primaryPoints,
          [heroClass.secondaryAttr]: freePoints - primaryPoints,
        },
      })
      const outcomes = []
      const actionSkillCounts: Record<string, number> = {}
      const fallbackCounts: Record<string, number> = {}
      for (const seed of randomSeeds) {
        const result = await runDungeon(structuredClone([build.hero]), structuredClone(dungeon), {
          random: createSeededRandom(seed),
        })
        for (const action of result.levelReports.flatMap(report => report.rounds.flatMap(round => round.actions))) {
          actionSkillCounts[action.skillName] = (actionSkillCounts[action.skillName] ?? 0) + 1
          if (action.skillFallback) {
            fallbackCounts[action.skillFallback] = (fallbackCounts[action.skillFallback] ?? 0) + 1
          }
        }
        outcomes.push({
          victory: result.victory,
          levelsCleared: result.levelsCleared,
          hp: result.heroesFinalState[0]?.hp ?? 0,
        })
      }
      results.push({
        class: heroClass.slug,
        skill: skillSlug,
        wins: outcomes.filter(outcome => outcome.victory).length,
        runs: outcomes.length,
        averageLevelsCleared: Number((
          outcomes.reduce((sum, outcome) => sum + outcome.levelsCleared, 0) / outcomes.length
        ).toFixed(2)),
        deaths: outcomes.filter(outcome => outcome.hp <= 0).length,
        actionSkillCounts,
        fallbackCounts,
      })
    }

    console.info('[early-dungeon-progression-skill-balance]', JSON.stringify({
      dungeon: CUEVAS_OLVIDADAS_SEED.slug,
      level,
      results,
    }))
    expect(results).toHaveLength(HERO_CLASS_SEEDS.length)
    expect(results.every(result => result.runs === randomSeeds.length)).toBe(true)
  })

  it('measures level-four solo outcomes with a first progression skill and affordable level-legal equipment', async () => {
    const level = CUEVAS_OLVIDADAS_SEED.recommendedLevel
    const dungeon = buildCanonicalEarlyDungeon(CUEVAS_OLVIDADAS_SEED)
    const randomSeeds = [11, 29, 47, 83, 101, 127, 149, 173, 197, 223]
    const results = []

    for (const heroClass of HERO_CLASS_SEEDS) {
      const freePoints = level * 5
      const primaryPoints = Math.floor(freePoints * 0.7)
      const skillSlug = CLASS_PROGRESSION_SKILL_PATHS[heroClass.slug][0]
      const itemSlugs = CLASS_PROGRESSION_ITEM_LOADOUTS[heroClass.slug].filter(slug => {
        const item = HERO_PROGRESSION_ITEM_SEEDS.find(candidate => candidate.slug === slug)
        if (!item) throw new Error(`Missing canonical progression item ${slug}`)
        const data = item.data as { levelReq?: number }
        return (data.levelReq ?? 1) <= level
      })
      const build = await buildCanonicalHero(heroClass, 1, {
        level,
        skillSlugs: [skillSlug],
        itemSlugs,
        goldBudget: 600,
        attributeAllocation: {
          [heroClass.primaryAttr]: primaryPoints,
          [heroClass.secondaryAttr]: freePoints - primaryPoints,
        },
      })
      const outcomes = []
      const actionSkillCounts: Record<string, number> = {}
      const fallbackCounts: Record<string, number> = {}
      const incomingDefenseSkillCounts: Record<string, number> = {}
      const incomingDefenseConfiguredReactionCounts: Record<string, number> = {}
      const incomingDefenseDodgedCounts: Record<string, number> = {}
      let incomingDefenseValueTotal = 0
      let incomingDefenseValueCount = 0
      for (const seed of randomSeeds) {
        const result = await runDungeon(structuredClone([build.hero]), structuredClone(dungeon), {
          random: createSeededRandom(seed),
        })
        const actions = result.levelReports.flatMap(report => report.rounds.flatMap(round => round.actions))
        const heroId = build.hero.id
        const initialHp = result.levelReports[0]?.rounds[0]?.stateBefore.heroes[0]?.maxHp ?? build.hero.hpMax
        const incomingDefenseRecords = actions.flatMap(action => {
          if (action.actorId === heroId) return []
          if (action.targetResults?.length) {
            return action.targetResults
              .filter(target => target.targetId === heroId)
              .map(target => ({
                defenseSkill: target.defenseSkill ?? action.defenseSkill,
                defenseEffect: target.defenseEffect ?? action.defenseEffect,
                defenseDodged: target.defenseDodged ?? action.defenseDodged ?? false,
                defenseValue: target.defenseValue ?? action.defenseValue,
              }))
          }
          return action.targetId === heroId
            ? [{
                defenseSkill: action.defenseSkill,
                defenseEffect: action.defenseEffect,
                defenseDodged: action.defenseDodged ?? false,
                defenseValue: action.defenseValue,
              }]
            : []
        })
        for (const incoming of incomingDefenseRecords) {
          const skill = incoming.defenseSkill ?? 'untrained'
          const effect = incoming.defenseEffect ?? 'none'
          incomingDefenseSkillCounts[skill] = (incomingDefenseSkillCounts[skill] ?? 0) + 1
          incomingDefenseConfiguredReactionCounts[effect] = (incomingDefenseConfiguredReactionCounts[effect] ?? 0) + 1
          if (incoming.defenseDodged) {
            incomingDefenseDodgedCounts[skill] = (incomingDefenseDodgedCounts[skill] ?? 0) + 1
          }
          if (typeof incoming.defenseValue === 'number') {
            incomingDefenseValueTotal += incoming.defenseValue
            incomingDefenseValueCount++
          }
        }
        for (const action of actions) {
          actionSkillCounts[action.skillName] = (actionSkillCounts[action.skillName] ?? 0) + 1
          if (action.skillFallback) {
            fallbackCounts[action.skillFallback] = (fallbackCounts[action.skillFallback] ?? 0) + 1
          }
        }
        const damageDealt = result.eventJournal.events.reduce((sum, envelope) => {
          const event = envelope.event
          if (event.type !== 'on_damage' || event.sourceId !== heroId || event.targetId === heroId) return sum
          return sum + (event.damage ?? 0)
        }, 0)
        const damageReceived = result.eventJournal.events.reduce((sum, envelope) => {
          const event = envelope.event
          if (event.type !== 'on_damage' || event.targetId !== heroId || event.sourceId === heroId) return sum
          return sum + (event.damage ?? 0)
        }, 0)
        const incomingAttackAttempts = actions.reduce((sum, action) => {
          if (action.actorId === heroId) return sum
          if (action.targetResults?.length) {
            return sum + action.targetResults.filter(target => target.targetId === heroId).length
          }
          return sum + (action.targetId === heroId ? 1 : 0)
        }, 0)
        const incomingAttackRollSuccesses = actions.reduce((sum, action) => {
          if (action.actorId === heroId) return sum
          if (action.targetResults?.length) {
            return sum + action.targetResults.filter(target =>
              target.targetId === heroId && target.resultType !== 'failed'
            ).length
          }
          return sum + (action.targetId === heroId && action.resultType !== 'failed' ? 1 : 0)
        }, 0)
        const incomingAttackDamageHits = actions.reduce((sum, action) => {
          if (action.actorId === heroId) return sum
          if (action.targetResults?.length) {
            return sum + action.targetResults.filter(target =>
              target.targetId === heroId && (target.damageBreakdown ?? []).some(damage => damage.value > 0)
            ).length
          }
          return sum + (action.targetId === heroId && (action.damageBreakdown ?? []).some(damage => damage.value > 0) ? 1 : 0)
        }, 0)
        const healingDone = result.eventJournal.events.reduce((sum, envelope) => {
          const event = envelope.event
          return event.type === 'healing_applied' && event.targetId === heroId
            ? sum + event.healing
            : sum
        }, 0)
        const regenerationTicks = result.eventJournal.events.filter(envelope =>
          envelope.event.type === 'healing_applied' &&
          envelope.event.sourceId === `status:${heroId}` &&
          envelope.event.targetId === heroId
        ).length
        outcomes.push({
          victory: result.victory,
          levelsCleared: result.levelsCleared,
          hp: result.heroesFinalState[0]?.hp ?? 0,
          initialHp,
          damageDealt,
          damageReceived,
          incomingAttackAttempts,
          incomingAttackRollSuccesses,
          incomingAttackDamageHits,
          healingDone,
          regenerationTicks,
          heroActions: actions.filter(action => action.actorId === heroId).length,
          totalRounds: result.totalRounds,
        })
      }
      const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
      results.push({
        class: heroClass.slug,
        skill: skillSlug,
        items: itemSlugs,
        position: build.hero.combatProfile.position,
        attributes: build.hero.attrs,
        defenseSkills: build.hero.combatProfile.defenseSkills,
        selectedDefenseSkills: build.hero.skills
          .filter(heroSkill => Object.values(build.hero.combatProfile.defenseSkills).includes(heroSkill.skillId))
          .map(({ skillId, slug, name, effect, rank }) => ({ skillId, slug, name, effect, rank })),
        goldSpent: build.progression.goldSpent,
        wins: outcomes.filter(outcome => outcome.victory).length,
        runs: outcomes.length,
        averageLevelsCleared: Number(mean(outcomes.map(outcome => outcome.levelsCleared)).toFixed(2)),
        deaths: outcomes.filter(outcome => outcome.hp <= 0).length,
        averageHpRemainingPct: Number(mean(outcomes.map(outcome => (outcome.hp / outcome.initialHp) * 100)).toFixed(1)),
        averageDamageDealt: Number(mean(outcomes.map(outcome => outcome.damageDealt)).toFixed(1)),
        averageDamageReceived: Number(mean(outcomes.map(outcome => outcome.damageReceived)).toFixed(1)),
        averageIncomingAttackAttempts: Number(mean(outcomes.map(outcome => outcome.incomingAttackAttempts)).toFixed(1)),
        averageIncomingAttackRollSuccesses: Number(mean(outcomes.map(outcome => outcome.incomingAttackRollSuccesses)).toFixed(1)),
        averageIncomingAttackDamageHits: Number(mean(outcomes.map(outcome => outcome.incomingAttackDamageHits)).toFixed(1)),
        averageIncomingDefenseValue: incomingDefenseValueCount > 0 ? Number((incomingDefenseValueTotal / incomingDefenseValueCount).toFixed(1)) : null,
        incomingDefenseSkillCounts,
        incomingDefenseConfiguredReactionCounts,
        incomingDefenseDodgedCounts,
        averageHealingDone: Number(mean(outcomes.map(outcome => outcome.healingDone)).toFixed(1)),
        averageRegenerationTicks: Number(mean(outcomes.map(outcome => outcome.regenerationTicks)).toFixed(1)),
        averageHeroActions: Number(mean(outcomes.map(outcome => outcome.heroActions)).toFixed(1)),
        averageRounds: Number(mean(outcomes.map(outcome => outcome.totalRounds)).toFixed(1)),
        actionSkillCounts,
        fallbackCounts,
      })
    }

    console.info('[early-dungeon-equipped-progression-balance]', JSON.stringify({
      dungeon: CUEVAS_OLVIDADAS_SEED.slug,
      level,
      goldBudget: 600,
      results,
    }))
    expect(results).toHaveLength(HERO_CLASS_SEEDS.length)
    expect(results.every(result => result.runs === randomSeeds.length && result.goldSpent <= 600)).toBe(true)
  })

  it.each([
    { name: 'balanced', classSlugs: ['guerrero', 'clerigo', 'mago', 'arquero'] },
    { name: 'defensive-support', classSlugs: ['guerrero', 'paladin', 'clerigo', 'druida'] },
  ] as const)('measures level-four complementary party outcomes in Cuevas Olvidadas ($name)', async ({ classSlugs }) => {
    const level = CUEVAS_OLVIDADAS_SEED.recommendedLevel
    const party = await Promise.all(classSlugs.map(async (slug, index) => {
      const heroClass = HERO_CLASS_SEEDS.find(candidate => candidate.slug === slug)
      if (!heroClass) throw new Error(`Missing canonical hero class ${slug}`)
      const freePoints = level * 5
      const constitutionPoints = Math.floor(freePoints * 0.5)
      return (await buildCanonicalHero(heroClass, index + 1, {
        level,
        attributeAllocation: {
          co: constitutionPoints,
          [heroClass.primaryAttr]: freePoints - constitutionPoints,
        },
      })).hero
    }))
    const dungeon = buildCanonicalEarlyDungeon(CUEVAS_OLVIDADAS_SEED)
    const randomSeeds = [11, 29, 47, 83, 101, 127, 149, 173, 197, 223]
    const outcomes: Array<{
      victory: boolean
      levelsCleared: number
      deaths: number
      survivors: number
      partySize: number
      heroMetrics: Array<{
        classSlug: string
        damageDealt: number
        damageReceived: number
        healingProvided: number
        hpRemaining: number
        interpositionsProvided: number
        interpositionsReceived: number
      }>
    }> = []

    for (const seed of randomSeeds) {
      const result = await runDungeon(structuredClone(party), structuredClone(dungeon), { random: createSeededRandom(seed) })
      const actions = result.levelReports.flatMap(report => report.rounds.flatMap(round => round.actions))
      const heroMetrics = party.map((hero, index) => {
        const classSlug = classSlugs[index]
        const events = result.eventJournal.events.map(envelope => envelope.event)
        const damageDealt = events.reduce((sum, event) =>
          event.type === 'on_damage' && event.sourceId === hero.id && event.targetId !== hero.id
            ? sum + (event.damage ?? 0)
            : sum, 0)
        const damageReceived = events.reduce((sum, event) =>
          event.type === 'on_damage' && event.targetId === hero.id && event.sourceId !== hero.id
            ? sum + (event.damage ?? 0)
            : sum, 0)
        const healingProvided = events.reduce((sum, event) =>
          event.type === 'healing_applied' && event.sourceId === hero.id && event.targetId !== hero.id
            ? sum + event.healing
            : sum, 0)
        const finalState = result.heroesFinalState.find(candidate => candidate.id === hero.id)
        return {
          classSlug,
          damageDealt,
          damageReceived,
          healingProvided,
          hpRemaining: finalState?.hp ?? 0,
          interpositionsProvided: actions.filter(action =>
            action.actorId.startsWith('enemy_') &&
            action.message.includes(`${hero.name} se interpone por`)
          ).length,
          interpositionsReceived: actions.filter(action =>
            action.actorId.startsWith('enemy_') &&
            action.message.includes(`se interpone por ${hero.name}`)
          ).length,
        }
      })
      outcomes.push({
        victory: result.victory,
        levelsCleared: result.levelsCleared,
        deaths: result.heroesFinalState.filter(hero => hero.hp <= 0).length,
        survivors: result.heroesFinalState.filter(hero => hero.hp > 0).length,
        partySize: result.heroesFinalState.length,
        heroMetrics,
      })
    }

    const classContribution = classSlugs.map(classSlug => {
      const runs = outcomes.flatMap(outcome => outcome.heroMetrics).filter(metric => metric.classSlug === classSlug)
      const mean = (selector: (metric: (typeof runs)[number]) => number) =>
        Number((runs.reduce((sum, metric) => sum + selector(metric), 0) / outcomes.length).toFixed(1))
      return {
        classSlug,
        averageDamageDealt: mean(metric => metric.damageDealt),
        averageDamageReceived: mean(metric => metric.damageReceived),
        averageHealingProvided: mean(metric => metric.healingProvided),
        averageHpRemaining: mean(metric => metric.hpRemaining),
        interpositionsProvided: runs.reduce((sum, metric) => sum + metric.interpositionsProvided, 0),
        interpositionsReceived: runs.reduce((sum, metric) => sum + metric.interpositionsReceived, 0),
      }
    })

    console.info('[early-dungeon-party-balance]', JSON.stringify({
      dungeon: CUEVAS_OLVIDADAS_SEED.slug,
      level,
      composition: classSlugs,
      runs: outcomes.length,
      wins: outcomes.filter(outcome => outcome.victory).length,
      averageLevelsCleared: Number((outcomes.reduce((sum, outcome) => sum + outcome.levelsCleared, 0) / outcomes.length).toFixed(2)),
      averageDeaths: Number((outcomes.reduce((sum, outcome) => sum + outcome.deaths, 0) / outcomes.length).toFixed(2)),
      classContribution,
      outcomes,
    }))
    expect(outcomes).toHaveLength(randomSeeds.length)
    expect(outcomes.every(outcome =>
      Number.isInteger(outcome.levelsCleared) &&
      outcome.levelsCleared >= 0 &&
      outcome.deaths >= 0 &&
      outcome.survivors >= 0 &&
      outcome.deaths + outcome.survivors === outcome.partySize
    )).toBe(true)
  })

  it.each([
    { dungeon: CUEVAS_OLVIDADAS_SEED, slug: 'cuevas-olvidadas' },
    { dungeon: RUINAS_ANCESTRALES_SEED, slug: 'ruinas-ancestrales' },
  ])('measures five-hero reference-party outcomes in $slug', async ({ dungeon: dungeonSeed }) => {
    const level = dungeonSeed.recommendedLevel
    const classSlugs = ['guerrero', 'clerigo', 'mago', 'arquero', 'asesino'] as const
    const party = await Promise.all(classSlugs.map(async (slug, index) => {
      const heroClass = HERO_CLASS_SEEDS.find(candidate => candidate.slug === slug)
      if (!heroClass) throw new Error(`Missing canonical hero class ${slug}`)
      const freePoints = level * 5
      const constitutionPoints = Math.floor(freePoints * 0.5)
      return (await buildCanonicalHero(heroClass, index + 1, {
        level,
        attributeAllocation: {
          co: constitutionPoints,
          [heroClass.primaryAttr]: freePoints - constitutionPoints,
        },
      })).hero
    }))
    const dungeon = buildCanonicalEarlyDungeon(dungeonSeed)
    const randomSeeds = [11, 29, 47, 83, 101, 127, 149, 173, 197, 223]
    const outcomes = []

    for (const seed of randomSeeds) {
      const result = await runDungeon(structuredClone(party), structuredClone(dungeon), { random: createSeededRandom(seed) })
      outcomes.push({
        victory: result.victory,
        levelsCleared: result.levelsCleared,
        deaths: result.heroesFinalState.filter(hero => hero.hp <= 0).length,
        survivors: result.heroesFinalState.filter(hero => hero.hp > 0).length,
      })
    }

    console.info('[early-dungeon-reference-party-balance]', JSON.stringify({
      dungeon: dungeonSeed.slug,
      level,
      partySize: party.length,
      composition: classSlugs,
      runs: outcomes.length,
      wins: outcomes.filter(outcome => outcome.victory).length,
      averageLevelsCleared: Number((outcomes.reduce((sum, outcome) => sum + outcome.levelsCleared, 0) / outcomes.length).toFixed(2)),
      averageDeaths: Number((outcomes.reduce((sum, outcome) => sum + outcome.deaths, 0) / outcomes.length).toFixed(2)),
      outcomes,
    }))
    expect(outcomes).toHaveLength(randomSeeds.length)
    expect(outcomes.every(outcome =>
      Number.isInteger(outcome.levelsCleared) &&
      outcome.levelsCleared >= 0 &&
      outcome.deaths >= 0 &&
      outcome.survivors >= 0 &&
      outcome.deaths + outcome.survivors === party.length
    )).toBe(true)
  })

  it('builds legal level-eight and level-fifteen progression profiles from canonical costs and prerequisites', async () => {
    expect(HERO_CLASS_PROGRESSION_SKILLS).toHaveLength(55)
    expect(HERO_PROGRESSION_ITEM_SEEDS).toHaveLength(9)

    for (const heroClass of HERO_CLASS_SEEDS) {
      const buildForLevel = (level: 8 | 15) => {
        const freePoints = level * 5
        const primaryPoints = Math.floor(freePoints * 0.7)
        return buildCanonicalHero(heroClass, level, {
          level,
          skillSlugs: CLASS_PROGRESSION_SKILL_PATHS[heroClass.slug].slice(0, level >= 15 ? 2 : 1),
          itemSlugs: CLASS_PROGRESSION_ITEM_LOADOUTS[heroClass.slug],
          attributeAllocation: {
            [heroClass.primaryAttr]: primaryPoints,
            [heroClass.secondaryAttr]: freePoints - primaryPoints,
          },
          goldBudget: diagnosticGoldBudget(level),
        })
      }
      const levelEight = await buildForLevel(8)
      const levelFifteen = await buildForLevel(15)

      expect(levelEight.hero.level).toBe(8)
      expect(levelFifteen.hero.level).toBe(15)
      expect(levelEight.progression.epTotal).toBe(totalEpForLevel(8))
      expect(levelFifteen.progression.epTotal).toBe(totalEpForLevel(15))
      expect(levelEight.progression.freeAttrPointsSpent).toBe(40)
      expect(levelFifteen.progression.freeAttrPointsSpent).toBe(75)
      expect(levelEight.progression.freeAttrPointsRemaining).toBe(0)
      expect(levelFifteen.progression.freeAttrPointsRemaining).toBe(0)
      expect(levelEight.progression.epRemaining).toBeGreaterThanOrEqual(0)
      expect(levelFifteen.progression.epRemaining).toBeGreaterThanOrEqual(0)
      expect(levelEight.progression.goldRemaining).toBeGreaterThanOrEqual(0)
      expect(levelFifteen.progression.goldRemaining).toBeGreaterThanOrEqual(0)
      expect(levelEight.hero.equipStats).toBeDefined()
      expect(levelFifteen.hero.equipStats).toBeDefined()
      expect(levelEight.progression.skillSlugs).toHaveLength(1)
      expect(levelFifteen.progression.skillSlugs).toHaveLength(2)
      for (const slug of levelFifteen.progression.skillSlugs) {
        expect(levelFifteen.hero.skills.some(skill => skill.slug === slug)).toBe(true)
      }
    }
  })

  it.each([
    { slug: 'torre-mago', level: 8 },
    { slug: 'montana-dragon', level: 15 },
  ] as const)('measures seeded production progression runs in $slug at level $level', async ({ slug, level }) => {
    const dungeonSeed = LATE_GAME_DUNGEON_SEEDS.find(candidate => candidate.slug === slug)
    expect(dungeonSeed).toBeDefined()
    const compositions = [
      ...PARTY_SIZES.map(size => ({
        label: `homogeneous-warrior-${size}`,
        classSlugs: Array.from({ length: size }, () => 'guerrero'),
      })),
      ...HERO_CLASS_SEEDS.filter(heroClass => heroClass.slug !== 'guerrero').map(heroClass => ({
        label: `solo-${heroClass.slug}`,
        classSlugs: [heroClass.slug],
      })),
      { label: 'solo-paladin-defensive-support', classSlugs: ['paladin'], supportSkillSlug: 'escudo-fe' },
      { label: 'solo-paladin-emergency-support', classSlugs: ['paladin'], supportSkillSlug: 'escudo-fe', supportCondition: { type: 'hp_self_lt', value: 70 } },
      { label: 'solo-paladin-critical-support', classSlugs: ['paladin'], supportSkillSlug: 'escudo-fe', supportCondition: { type: 'hp_self_lt', value: 30 } },
      { label: 'complementary-4', classSlugs: ['guerrero', 'clerigo', 'mago', 'arquero'] },
      { label: 'complementary-5', classSlugs: ['guerrero', 'paladin', 'clerigo', 'mago', 'arquero'] },
      { label: 'complementary-10', classSlugs: ['guerrero', 'paladin', 'clerigo', 'druida', 'mago', 'arquero', 'asesino', 'barbaro', 'guerrero', 'clerigo'] },
    ] as const
    const randomSeeds = [11, 29, 47, 83, 101, 127, 149, 173, 197, 223]
    const dungeon = buildCanonicalProductionDungeon(dungeonSeed!)
    const enemyRoster = dungeon.levels.map(floor => ({
      level: floor.number,
      enemyCount: floor.enemies.length,
      enemyIds: [...new Set(floor.enemies.map(enemy => enemy.id))],
    }))

    for (const composition of compositions) {
      const builds = await Promise.all(composition.classSlugs.map(async (classSlug, index) => {
        const heroClass = HERO_CLASS_SEEDS.find(candidate => candidate.slug === classSlug)
        if (!heroClass) throw new Error(`Missing canonical hero class ${classSlug}`)
        const freePoints = level * 5
        const primaryPoints = Math.floor(freePoints * 0.7)
        return buildCanonicalHero(heroClass, index + 1, {
          level,
          skillSlugs: CLASS_PROGRESSION_SKILL_PATHS[heroClass.slug].slice(0, level >= 15 ? 2 : 1),
          itemSlugs: CLASS_PROGRESSION_ITEM_LOADOUTS[heroClass.slug],
          attributeAllocation: {
            [heroClass.primaryAttr]: primaryPoints,
            [heroClass.secondaryAttr]: freePoints - primaryPoints,
          },
          goldBudget: diagnosticGoldBudget(level),
          supportSkillSlug: 'supportSkillSlug' in composition ? composition.supportSkillSlug : undefined,
          supportCondition: 'supportCondition' in composition ? composition.supportCondition : undefined,
        })
      }))
      const party = builds.map(build => build.hero)
      const heroIds = new Set(party.map(hero => hero.id))
      const heroClassById = new Map(party.map((hero, index) => [hero.id, composition.classSlugs[index]]))
      const runs: Array<{
        seed: number
        victory: boolean
        levelsCleared: number
        totalRounds: number
        deaths: number
        hpRemainingPct: number
        damageReceived: number
        damageReceivedPct: number
        incomingAttackAttempts: number
        incomingAttackHits: number
        healingDone: number
        actionsByClass: Record<string, number>
        roundsByLevel: Array<{ level: number; rounds: number; victory: boolean }>
        bossActions: number
        bossBreathCasts: number
        bossBreathTargets: number
        supportSkillCasts: number
      }> = []

      for (const seed of randomSeeds) {
        const result = await runDungeon(structuredClone(party), structuredClone(dungeon), { random: createSeededRandom(seed) })
        const initialHp = result.levelReports[0]?.rounds[0]?.stateBefore.heroes
          .reduce((sum, hero) => sum + hero.maxHp, 0) ?? 0
        expect(initialHp).toBeGreaterThan(0)
        const actions = result.levelReports.flatMap(floor => floor.rounds.flatMap(round => round.actions))
        const bossActions = actions.filter(action => action.actorName === 'Dragón Joven')
        const bossBreathActions = bossActions.filter(action => action.skillName === 'Aliento de Dragón')
        const bossBreathTargets = bossBreathActions.reduce((sum, action) =>
          sum + (action.targetResults?.length ?? (action.targetId ? 1 : 0)), 0)
        // Use the combat event journal: on_damage records HP actually removed,
        // unlike action damage breakdowns, which can include lethal overkill.
        const damageReceived = result.eventJournal.events.reduce((sum, envelope) => {
          const event = envelope.event
          if (event.type !== 'on_damage' || !heroIds.has(event.targetId) || heroIds.has(event.sourceId)) return sum
          return sum + (event.damage ?? 0)
        }, 0)
        const incomingAttackAttempts = actions.reduce((sum, action) => {
          if (heroIds.has(action.actorId)) return sum
          if (action.targetResults?.length) {
            return sum + action.targetResults.filter(target => heroIds.has(target.targetId)).length
          }
          return sum + (action.targetId && heroIds.has(action.targetId) ? 1 : 0)
        }, 0)
        const incomingAttackHits = actions.reduce((sum, action) => {
          if (heroIds.has(action.actorId)) return sum
          if (action.targetResults?.length) {
            return sum + action.targetResults.filter(target =>
              heroIds.has(target.targetId) && target.resultType !== 'failed'
            ).length
          }
          return sum + (action.targetId && heroIds.has(action.targetId) && action.resultType !== 'failed' ? 1 : 0)
        }, 0)
        const healingDone = actions.reduce((sum, action) => {
          if (action.healingResults) {
            return sum + action.healingResults
              .filter(target => heroIds.has(target.targetId))
              .reduce((targetSum, target) => targetSum + target.amount, 0)
          }
          if (action.targetId && heroIds.has(action.targetId)) return sum + (action.healAmount ?? 0)
          return sum
        }, 0)
        const finalHp = result.heroesFinalState.reduce((sum, hero) => sum + hero.hp, 0)
        const actionsByClass: Record<string, number> = {}
        for (const action of actions) {
          const classSlug = heroClassById.get(action.actorId)
          if (classSlug) actionsByClass[classSlug] = (actionsByClass[classSlug] ?? 0) + 1
        }

        runs.push({
          seed,
          victory: result.victory,
          levelsCleared: result.levelsCleared,
          totalRounds: result.totalRounds,
          deaths: result.heroesFinalState.filter(hero => hero.hp <= 0).length,
          hpRemainingPct: initialHp > 0 ? (finalHp / initialHp) * 100 : 0,
          damageReceived,
          damageReceivedPct: initialHp > 0 ? (damageReceived / initialHp) * 100 : 0,
          incomingAttackAttempts,
          incomingAttackHits,
          healingDone,
          actionsByClass,
          bossActions: bossActions.length,
          bossBreathCasts: bossBreathActions.length,
          bossBreathTargets,
          supportSkillCasts: actions.filter(action =>
            heroIds.has(action.actorId) && action.skillName === 'Escudo de Fe'
          ).length,
          roundsByLevel: result.levelResults.map(floor => ({
            level: floor.level,
            rounds: floor.rounds,
            victory: floor.victory,
          })),
        })

        expect(result.totalRounds).toBeGreaterThan(0)
        expect(result.heroesFinalState).toHaveLength(composition.classSlugs.length)
        expect(result.heroesFinalState.every(hero =>
          Number.isFinite(hero.hp) && Number.isFinite(hero.mp) && hero.hp >= 0 && hero.mp >= 0
        )).toBe(true)
        expect(result.levelResults.length).toBeGreaterThan(0)
      }

      const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
      const diagnostic = {
        dungeon: slug,
        level,
        composition: composition.label,
        partySize: composition.classSlugs.length,
        randomSeeds,
        victoryCount: runs.filter(run => run.victory).length,
        runCount: runs.length,
        averageRounds: mean(runs.map(run => run.totalRounds)),
        minRounds: Math.min(...runs.map(run => run.totalRounds)),
        maxRounds: Math.max(...runs.map(run => run.totalRounds)),
        averageDeaths: mean(runs.map(run => run.deaths)),
        averageHpRemainingPct: mean(runs.map(run => run.hpRemainingPct)),
        minHpRemainingPct: Math.min(...runs.map(run => run.hpRemainingPct)),
        averageDamageReceived: mean(runs.map(run => run.damageReceived)),
        averageDamageReceivedPct: mean(runs.map(run => run.damageReceivedPct)),
        averageIncomingAttackAttempts: mean(runs.map(run => run.incomingAttackAttempts)),
        averageIncomingAttackHits: mean(runs.map(run => run.incomingAttackHits)),
        averageHealingDone: mean(runs.map(run => run.healingDone)),
        averageBossActions: mean(runs.map(run => run.bossActions)),
        averageBossBreathCasts: mean(runs.map(run => run.bossBreathCasts)),
        averageBossBreathTargets: mean(runs.map(run => run.bossBreathTargets)),
        averageSupportSkillCasts: mean(runs.map(run => run.supportSkillCasts)),
        averageActionsByClass: Object.fromEntries([...new Set(composition.classSlugs)].map(classSlug => [
          classSlug,
          mean(runs.map(run => run.actionsByClass[classSlug] ?? 0)),
        ])),
        roundsByLevel: dungeon.levels.map(floor => ({
          level: floor.number,
          averageRounds: mean(runs.map(run =>
            run.roundsByLevel.find(result => result.level === floor.number)?.rounds ?? 0
          )),
          victoryCount: runs.filter(run =>
            run.roundsByLevel.some(result => result.level === floor.number && result.victory)
          ).length,
        })),
        enemyRoster,
        goldSpent: builds.reduce((sum, build) => sum + build.progression.goldSpent, 0),
        epSpent: builds.reduce((sum, build) => sum + build.progression.epSpent, 0),
      }
      process.stdout.write(`[wodos-progression-diagnostic] ${JSON.stringify(diagnostic)}\n`)

      if (slug === 'montana-dragon' && composition.label === 'solo-paladin' && runs.length > 0) {
        const traceSeed = runs.find(run => !run.victory)?.seed ?? randomSeeds[0]
        const traceRun = runs.find(run => run.seed === traceSeed)
        if (traceRun) {
          const traceResult = await runDungeon(structuredClone(party), structuredClone(dungeon), { random: createSeededRandom(traceSeed) })
          const bossFloor = traceResult.levelReports.find(floor => floor.levelNumber === 3)
          const bossTrace = {
            seed: traceSeed,
            victory: traceResult.victory,
            levelsCleared: traceResult.levelsCleared,
            hero: {
              ...traceResult.heroesFinalState[0],
              attrs: party[0].attrs,
              configuredHpMax: party[0].hpMax,
              effectiveHpMax: bossFloor?.rounds[0]?.stateBefore.heroes[0]?.maxHp,
              mpMax: party[0].mpMax,
              skills: party[0].skills.map(skill => ({
                slug: skill.slug,
                name: skill.name,
                effect: skill.effect,
                manaCost: skill.manaCost,
                cooldownRounds: skill.cooldownRounds,
              })),
            },
            bossFloor: bossFloor ? {
              victory: bossFloor.victory,
              rounds: bossFloor.rounds.map(round => ({
                round: round.roundNumber,
                heroesBefore: round.stateBefore.heroes.map(hero => ({ hp: hero.hp, maxHp: hero.maxHp, mp: hero.mp, maxMp: hero.maxMp })),
                heroesAfter: round.stateAfter.heroes.map(hero => ({ hp: hero.hp, maxHp: hero.maxHp, mp: hero.mp, maxMp: hero.maxMp })),
                enemiesBefore: round.stateBefore.enemies.map(enemy => ({ name: enemy.name, hp: enemy.hp, mp: enemy.mp })),
                enemiesAfter: round.stateAfter.enemies.map(enemy => ({ name: enemy.name, hp: enemy.hp, mp: enemy.mp })),
                actions: round.actions.map(action => ({
                  actorName: action.actorName,
                  skillName: action.skillName,
                  selectedSkillName: action.selectedSkillName,
                  skillFallback: action.skillFallback,
                  mpCost: action.mpCost,
                  attackRollBase: action.attackRollBase,
                  attackRollDice: action.attackRollDice,
                  attackRollTotal: action.attackRollTotal,
                  defenseValue: action.defenseValue,
                  defenseRoll: action.defenseRoll,
                  defenseSkill: action.defenseSkill,
                  defenseEffect: action.defenseEffect,
                  resultType: action.resultType,
                  damageBreakdown: action.damageBreakdown,
                  targetResults: action.targetResults?.map(target => ({
                    targetName: target.targetName,
                    resultType: target.resultType,
                    defenseValue: target.defenseValue,
                    defenseRoll: target.defenseRoll,
                    defenseSkill: target.defenseSkill,
                    defenseEffect: target.defenseEffect,
                    damageBreakdown: target.damageBreakdown,
                    absorbed: target.absorbed,
                  })),
                })),
              })),
            } : null,
          }
          process.stdout.write(`[wodos-paladin-boss-trace] ${JSON.stringify(bossTrace)}\\n`)
        }
      }
    }
  })
  it('uses the canonical character creation classes and races as the diagnostic source', () => {
    expect(HERO_CLASS_SEEDS.map(heroClass => heroClass.slug)).toEqual([
      'guerrero', 'mago', 'arquero', 'paladin', 'asesino', 'clerigo', 'barbaro', 'druida',
    ])
    expect(HERO_RACE_SEEDS.map(race => race.slug)).toEqual([
      'humano', 'elfo', 'enano', 'orco', 'gnomo', 'mediano', 'semielfo', 'tiefling',
    ])
    expect(HERO_CLASS_SEEDS.every(heroClass =>
      heroClass.baseAttrs[heroClass.primaryAttr as keyof typeof heroClass.baseAttrs] > 0 &&
      heroClass.baseAttrs[heroClass.secondaryAttr as keyof typeof heroClass.baseAttrs] > 0
    )).toBe(true)
    expect(HERO_RACE_SEEDS.find(race => race.slug === 'humano')?.attrMods)
      .toEqual({ st: 1, co: 1, dx: 1, ag: 1, in: 1, wi: 1, ch: 1, pe: 1 })
  })

  it('keeps Dragon Breath multi-die variance within a controlled range', () => {
    const breath = ENEMY_SKILL_SEEDS.find(skill => skill.slug === 'aliento-dragon')!
    expect(breath.formula).toMatchObject({
      damageType: 'fire',
      diceCount: 4,
      diceSides: 6,
      diceDivisor: 20,
    })
    expect(applyDiceMultiplier(100, 4, 4, 6, 20)).toBe(50)
    expect(applyDiceMultiplier(100, 24, 4, 6, 20)).toBe(150)
  })

  it('includes canonical defensive passives in production enemy diagnostics', () => {
    const scorpionSeed = EARLY_ENEMY_SEEDS.find(enemy => enemy.name === 'Escorpión de Arena')!
    const skeletonSeed = EARLY_ENEMY_SEEDS.find(enemy => enemy.name === 'Esqueleto Guerrero')!
    const scorpion = buildCanonicalEnemy(scorpionSeed)
    const skeleton = buildCanonicalEnemy(skeletonSeed)

    expect(scorpion.skills?.map(skill => skill.slug)).toContain('esquivar')
    expect(skeleton.skills?.map(skill => skill.slug)).toContain('bloquear')
    expect(skeleton.skills?.map(skill => skill.slug)).toContain('tajo-oseo')
    expect(skeleton.skills?.find(skill => skill.slug === 'tajo-oseo')).toMatchObject({
      type: 'active',
      effect: 'attack',
      attackCategory: 'melee',
    })
    expect(scorpion.skills?.find(skill => skill.slug === 'esquivar')).toMatchObject({
      type: 'passive',
      effect: 'defense',
      defenseCategory: 'ranged',
    })
  })

  it('executes the Skeleton Warrior signature attack in a real combat round', async () => {
    const skeletonSeed = EARLY_ENEMY_SEEDS.find(enemy => enemy.name === 'Esqueleto Guerrero')!
    const skeleton = { ...buildCanonicalEnemy(skeletonSeed), hp: 5000 }
    const hero: HeroData = {
      id: 'skeleton-skill-regression-hero',
      name: 'Skeleton Skill Regression Hero',
      level: 4,
      attrs: { st: 10, co: 10, in: 10, dx: 1, ch: 10, ag: 10, pe: 10, wi: 10 },
      hpMax: 10000,
      mpMax: 100,
      hpCurrent: 10000,
      mpCurrent: 100,
      gold: 0,
      combatProfile: {
        position: 'front',
        initiativeSkill: 'organization',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 1, targetPos: 'front', targetType: 'weakest' },
        }],
        defenseSkills: {},
      },
      skills: [{
        skillId: 1,
        slug: 'regression-strike',
        type: 'active',
        name: 'Regression Strike',
        multiplier: 1,
        manaCost: 0,
        effect: 'attack',
        rank: 1,
        formula: {
          attrCoeffs: { st: 0.1 },
          skillRankCoeff: 0,
          diceSides: 0,
          diceCount: 0,
          flatBonus: 0,
        },
        tags: ['melee'],
        cooldownRounds: 0,
      }],
      equipStats: {},
    }
    const dungeon: DungeonData = {
      id: 9903,
      name: 'Skeleton Skill Regression',
      levels: [{ number: 1, enemies: [skeleton], epReward: 0, goldReward: 0 }],
      epReward: 0,
      goldReward: 0,
      fameReward: 0,
      lootTable: [],
      recommendedLevel: 4,
      difficulty: 3,
    }

    const result = await runDungeon([hero], dungeon, { random: { next: () => 0.5 } })
    const actions = result.levelReports.flatMap(level => level.rounds.flatMap(round => round.actions))
    const signatureAttack = actions.find(action =>
      action.actorName === 'Esqueleto Guerrero' && action.skillName === 'Tajo Óseo'
    )

    expect(signatureAttack).toBeDefined()
    expect(['success', 'good_success', 'critical_success']).toContain(signatureAttack?.resultType)
    expect(signatureAttack?.damageBreakdown?.reduce((total, part) => total + part.value, 0)).toBeGreaterThan(0)
  })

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
      .toEqual([2, 3, 2])
    expect(mountain?.levels[2].enemies).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 12, count: 1, pos: 'front' }),
      expect.objectContaining({ id: 11, count: 1, pos: 'front', isBoss: true }),
    ]))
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

  it('keeps the dragon boss encounter supported by a second enemy action slot', () => {
    const mountain = LATE_GAME_DUNGEON_SEEDS.find(dungeon => dungeon.slug === 'montana-dragon')!
    const finalStageEnemyCount = mountain.levels[2].enemies.reduce((sum, enemy) => sum + enemy.count, 0)

    expect(finalStageEnemyCount).toBe(2)
    expect(mountain.levels[2].enemies.map(enemy => enemy.id)).toContain(11)
    expect(mountain.levels[2].enemies.map(enemy => enemy.id)).toContain(12)
  })

  it.each([1, 4, 5, 10])('executes the production Dragon Young AoE against all %i party members', async (partySize) => {
    const dragonSeed = LATE_GAME_ENEMY_SEEDS.find(enemy => enemy.name === 'Dragón Joven')!
    const breathSeed = ENEMY_SKILL_SEEDS.find(skill => skill.slug === 'aliento-dragon')!
    const dragon: EnemyData = {
      id: dragonSeed.id,
      name: dragonSeed.name,
      icon: dragonSeed.icon,
      hp: dragonSeed.hp,
      mp: dragonSeed.mp,
      atk: dragonSeed.atk,
      def: dragonSeed.def,
      dx: dragonSeed.dx,
      ag: dragonSeed.ag,
      pe: dragonSeed.pe ?? undefined,
      level: dragonSeed.level,
      baseLevel: dragonSeed.baseLevel ?? undefined,
      growthFactor: dragonSeed.growthFactor ?? undefined,
      position: dragonSeed.position,
      isBoss: true,
      damageType: dragonSeed.damageType as EnemyData['damageType'],
      skills: [{
        skillId: 9901,
        name: breathSeed.name,
        icon: breathSeed.icon,
        type: breathSeed.type,
        effect: breathSeed.effect,
        multiplier: breathSeed.multiplier,
        manaCost: breathSeed.manaCost,
        cooldownRounds: breathSeed.cooldownRounds,
        formula: normalizeEnemyCombatSkillFormula(dragonSeed, breathSeed),
        damageType: (breathSeed.formula.damageType ?? 'physical') as EnemyData['damageType'],
        attackCategory: breathSeed.attackCategory ?? undefined,
      }],
    }
    const dungeon: DungeonData = {
      id: 9901,
      name: 'Dragon AoE diagnostic',
      levels: [{ number: 1, enemies: [dragon], epReward: 0, goldReward: 0 }],
      epReward: 0,
      goldReward: 0,
      fameReward: 0,
      lootTable: [],
      recommendedLevel: 15,
      difficulty: 5,
    }
    const heroes: HeroData[] = Array.from({ length: partySize }, (_, index) => ({
      id: `diagnostic-hero-${index + 1}`,
      name: `Diagnostic Hero ${index + 1}`,
      level: 15,
      attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 1, pe: 1, wi: 10 },
      hpMax: 1000,
      mpMax: 100,
      hpCurrent: 1000,
      mpCurrent: 100,
      gold: 0,
      combatProfile: {
        position: 'front',
        initiativeSkill: 'organization',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 1, targetPos: 'front', targetType: 'weakest' },
        }],
        defenseSkills: {},
      },
      skills: [{
        skillId: 1,
        slug: 'diagnostic-strike',
        type: 'active',
        name: 'Diagnostic Strike',
        multiplier: 1,
        manaCost: 0,
        effect: 'attack',
        rank: 1,
        formula: {
          attrCoeffs: { st: 2, dx: 1 },
          skillRankCoeff: 0,
          diceSides: 0,
          diceCount: 0,
          flatBonus: 0,
        },
        tags: ['melee'],
        cooldownRounds: 0,
      }],
      equipStats: {},
    }))

    const result = await runDungeon(heroes, dungeon, { random: { next: () => 0.5 } })
    const actions = result.levelReports.flatMap(level => level.rounds.flatMap(round => round.actions))
    const breathAction = actions.find(action => action.actorName === 'Dragón Joven' && action.skillName === 'Aliento de Dragón')

    expect(breathAction).toBeDefined()
    expect(breathAction?.targetResults).toHaveLength(partySize)
    expect(breathAction?.targetResults?.every(target =>
      target.resultType !== 'failed' &&
      (target.damageBreakdown ?? []).some(damage => damage.value > 0)
    )).toBe(true)
  })

  it('uses the recommended-level party as the five-hero scaling reference', () => {
    for (const dungeon of LATE_GAME_DUNGEON_SEEDS) {
      expect(calculatePartyEffectiveLevel(
        dungeon.recommendedLevel,
        Array.from({ length: 5 }, () => dungeon.recommendedLevel)
      )).toBe(dungeon.recommendedLevel)
    }
  })

  it('applies seeded enemy defensive passives to incoming hero attacks', async () => {
    const hero: HeroData = {
      id: 'defense-regression-hero',
      name: 'Defense Regression Hero',
      level: 1,
      attrs: { st: 20, co: 20, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
      hpMax: 10000,
      mpMax: 100,
      hpCurrent: 10000,
      mpCurrent: 100,
      gold: 0,
      combatProfile: {
        position: 'front',
        initiativeSkill: 'organization',
        prelimRules: [],
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { skillId: 1, targetPos: 'front', targetType: 'weakest' },
        }],
        defenseSkills: {},
      },
      skills: [{
        skillId: 1,
        slug: 'regression-strike',
        type: 'active',
        name: 'Regression Strike',
        multiplier: 1,
        manaCost: 0,
        effect: 'attack',
        rank: 1,
        formula: {
          attrCoeffs: { st: 1 },
          skillRankCoeff: 0,
          diceSides: 0,
          diceCount: 0,
          flatBonus: 30,
        },
        tags: ['melee'],
        cooldownRounds: 0,
      }],
      equipStats: {},
    }
    const enemy: EnemyData = {
      id: 9902,
      name: 'Bloqueador de prueba',
      icon: '🛡️',
      hp: 100000,
      mp: 0,
      atk: 1,
      def: 1,
      dx: 10,
      ag: 1,
      pe: 1,
      level: 1,
      position: 'front',
      skills: [{
        skillId: 9902,
        slug: 'bloquear',
        name: 'Bloquear',
        icon: '🛡️',
        type: 'passive',
        effect: 'defense',
        multiplier: 1,
        manaCost: 0,
        defenseCategory: 'melee',
      }],
    }
    const dungeon: DungeonData = {
      id: 9902,
      name: 'Defensive reaction regression',
      levels: [{ number: 1, enemies: [enemy], epReward: 0, goldReward: 0 }],
      epReward: 0,
      goldReward: 0,
      fameReward: 0,
      lootTable: [],
      recommendedLevel: 1,
      difficulty: 3,
    }

    const result = await runDungeon([hero], dungeon, { random: { next: () => 0.5 } })
    const heroAttack = result.levelReports
      .flatMap(level => level.rounds.flatMap(round => round.actions))
      .find(action => action.actorId === hero.id && action.skillName === 'Regression Strike')

    expect(heroAttack).toBeDefined()
    expect(heroAttack?.defenseEffect).toBe('block')
    expect(heroAttack?.damageBreakdown?.[0]?.value).toBeGreaterThan(0)
  })



  it('compares single-support and two-support production dragon boss encounters', async () => {
    const mountainSeed = LATE_GAME_DUNGEON_SEEDS.find(candidate => candidate.slug === 'montana-dragon')
    expect(mountainSeed).toBeDefined()
    const diagnosticSeed = structuredClone(mountainSeed!)
    diagnosticSeed.levels[2].enemies = diagnosticSeed.levels[2].enemies.filter(enemy => enemy.id !== 12)
    const baselineDungeon = buildCanonicalProductionDungeon(diagnosticSeed)
    const darkKnightSeed = ENEMY_BY_ID.get(12)
    const necromancerSeed = ENEMY_BY_ID.get(10)
    expect(darkKnightSeed).toBeDefined()
    expect(necromancerSeed).toBeDefined()

    const variants = [
      { label: 'dragon-alone', supports: [] as EnemyData[] },
      { label: 'dragon-with-dark-knight', supports: [buildCanonicalEnemy(darkKnightSeed!)] },
      { label: 'dragon-with-necromancer', supports: [buildCanonicalEnemy(necromancerSeed!)] },
      { label: 'dragon-with-dark-knight-and-necromancer', supports: [buildCanonicalEnemy(darkKnightSeed!), buildCanonicalEnemy(necromancerSeed!)] },
    ]
    const compositions = [
      ['guerrero', 'clerigo', 'mago', 'arquero'],
      ['guerrero', 'paladin', 'clerigo', 'mago', 'arquero'],
      ['guerrero', 'paladin', 'clerigo', 'druida', 'mago', 'arquero', 'asesino', 'barbaro', 'guerrero', 'clerigo'],
    ] as const
    const seeds = [11, 17, 23, 29, 37, 41, 47, 53, 61, 67, 73, 79, 83, 89, 97, 101, 107, 113, 127, 131]
    const diagnostics = []

    for (const classSlugs of compositions) {
      const party = await Promise.all(classSlugs.map(async (classSlug, index) => {
        const heroClass = HERO_CLASS_SEEDS.find(candidate => candidate.slug === classSlug)
        if (!heroClass) throw new Error(`Missing canonical hero class ${classSlug}`)
        const freePoints = 15 * 5
        const primaryPoints = Math.floor(freePoints * 0.7)
        return (await buildCanonicalHero(heroClass, index + 1, {
          level: 15,
          skillSlugs: CLASS_PROGRESSION_SKILL_PATHS[heroClass.slug],
          itemSlugs: CLASS_PROGRESSION_ITEM_LOADOUTS[heroClass.slug],
          attributeAllocation: {
            [heroClass.primaryAttr]: primaryPoints,
            [heroClass.secondaryAttr]: freePoints - primaryPoints,
          },
          goldBudget: diagnosticGoldBudget(15),
        })).hero
      }))

      for (const variant of variants) {
        const dungeon = structuredClone(baselineDungeon)
        dungeon.levels[2].enemies.push(...structuredClone(variant.supports))
        const runs = []
        for (const seed of seeds) {
          const result = await runDungeon(structuredClone(party), structuredClone(dungeon), {
            random: createSeededRandom(seed),
          })
          const actions = result.levelReports
            .flatMap(floor => floor.rounds.flatMap(round => round.actions))
          const bossActions = actions.filter(action => action.actorName === 'Dragón Joven')
          runs.push({
            seed,
            victory: result.victory,
            totalRounds: result.totalRounds,
            bossActions: bossActions.length,
            bossBreathCasts: bossActions.filter(action => action.skillName === 'Aliento de Dragón').length,
            deaths: result.heroesFinalState.filter(hero => hero.hp <= 0).length,
            bossStageRounds: result.levelReports.find(floor => floor.levelNumber === 3)?.rounds.length ?? 0,
          })
        }
        diagnostics.push({
          partySize: party.length,
          composition: classSlugs,
          variant: variant.label,
          wins: runs.filter(run => run.victory).length,
          averageRounds: runs.reduce((sum, run) => sum + run.totalRounds, 0) / runs.length,
          averageBossActions: runs.reduce((sum, run) => sum + run.bossActions, 0) / runs.length,
          averageBreathCasts: runs.reduce((sum, run) => sum + run.bossBreathCasts, 0) / runs.length,
          averageDeaths: runs.reduce((sum, run) => sum + run.deaths, 0) / runs.length,
          runs,
        })
      }
    }

    expect(diagnostics).toHaveLength(compositions.length * variants.length)
    expect(diagnostics.every(entry => entry.runs.length === seeds.length)).toBe(true)

    const supportedFourHeroRun = diagnostics
      .find(entry => entry.partySize === 4 && entry.variant === 'dragon-with-dark-knight')
      ?.runs.find(run => run.seed === 17)
    const unsupportedFourHeroRun = diagnostics
      .find(entry => entry.partySize === 4 && entry.variant === 'dragon-alone')
      ?.runs.find(run => run.seed === 17)
    expect(unsupportedFourHeroRun).toMatchObject({ victory: true, bossActions: 0 })
    expect(supportedFourHeroRun).toMatchObject({ victory: true, bossActions: 1, bossBreathCasts: 1 })

    process.stdout.write(`[wodos-dragon-support-composition-diagnostic] ${JSON.stringify(diagnostics)}\\n`)
  })

})