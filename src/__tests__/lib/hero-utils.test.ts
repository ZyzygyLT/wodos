import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'

const { mergeAttrs, getActiveHeroByUserId, setActiveHeroForUser, selectStarterClassSkills } = await import('@/lib/hero-utils')
const { HERO_STARTER_LOADOUTS } = await import('@/lib/game-data/character-seed')
const { default: db } = await import('@/lib/db')
const { createHero } = await vi.importActual<typeof import('@/lib/hero-utils')>('@/lib/hero-utils')
type MockModel = {
  findUnique: Mock
  findFirst: Mock
  findMany: Mock
  count: Mock
  update: Mock
  updateMany: Mock
  create: Mock
  createMany: Mock
}
const prisma = db as unknown as {
  user: Pick<MockModel, 'findUnique' | 'updateMany' | 'update'>
  hero: Pick<MockModel, 'findFirst' | 'count' | 'create'>
  class: Pick<MockModel, 'findUnique'>
  race: Pick<MockModel, 'findUnique'>
  skill: Pick<MockModel, 'findMany' | 'findFirst'>
  item: Pick<MockModel, 'findMany'>
  heroSkill: Pick<MockModel, 'createMany'>
}

describe('mergeAttrs', () => {
  it('adds base attrs and mods', () => {
    const base = { st: 10, co: 8, in: 12, dx: 9, ch: 7, ag: 11, pe: 6, wi: 14 }
    const mods = { st: 2, ag: -1, wi: 0 }
    const result = mergeAttrs(base, mods)
    expect(result).toEqual({
      st: 12, co: 8, in: 12, dx: 9,
      ch: 7, ag: 10, pe: 6, wi: 14,
    })
  })

  it('uses defaults for missing keys', () => {
    const base = { st: 5 }
    const mods = { dx: 3 }
    const result = mergeAttrs(base, mods)
    expect(result).toEqual({
      st: 5, co: 0, in: 0, dx: 3,
      ch: 0, ag: 0, pe: 0, wi: 0,
    })
  })

  it('handles empty mods', () => {
    const base = { st: 10, co: 8, in: 12, dx: 9, ch: 7, ag: 11, pe: 6, wi: 14 }
    expect(mergeAttrs(base, {})).toEqual(base)
  })

  it('always has exactly 8 keys', () => {
    const result = mergeAttrs({}, {})
    expect(Object.keys(result).length).toBe(8)
  })
})

describe('selectStarterClassSkills', () => {
  it('includes tier-one and zero-gold skills but excludes paid higher tiers', () => {
    const skills = [
      { slug: 'tier-one', tier: 1, goldCost: 25 },
      { slug: 'free-tier-two', tier: 2, goldCost: 0 },
      { slug: 'paid-tier-two', tier: 2, goldCost: 50 },
      { slug: 'paid-tier-three', tier: 3, goldCost: 150 },
    ]

    expect(selectStarterClassSkills(skills).map(skill => skill.slug)).toEqual([
      'tier-one', 'free-tier-two',
    ])
  })
})

describe('getActiveHeroByUserId', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns the selected hero only when it belongs to the requesting user', async () => {
    prisma.user.findUnique.mockResolvedValue({ currentHeroId: 'hero-selected' })
    prisma.hero.findFirst.mockResolvedValue({ id: 'hero-selected', userId: 'user-1' })

    const hero = await getActiveHeroByUserId('user-1', { include: { class: true } })

    if (!hero) throw new Error('Expected selected hero')
    expect(hero.id).toBe('hero-selected')
    expect(prisma.hero.findFirst).toHaveBeenCalledWith({
      where: { id: 'hero-selected', userId: 'user-1' },
      include: { class: true },
    })
    expect(prisma.user.updateMany).not.toHaveBeenCalled()
  })

  it('repairs a missing active hero pointer using the oldest owned hero', async () => {
    prisma.user.findUnique.mockResolvedValue({ currentHeroId: 'deleted-hero' })
    prisma.hero.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'oldest-owned', userId: 'user-1' })
    prisma.user.updateMany.mockResolvedValue({ count: 1 })

    const hero = await getActiveHeroByUserId('user-1')

    if (!hero) throw new Error('Expected fallback hero')
    expect(hero.id).toBe('oldest-owned')
    expect(prisma.hero.findFirst).toHaveBeenNthCalledWith(2, {
      where: { userId: 'user-1' },
      orderBy: { createdAt: 'asc' },
    })
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', currentHeroId: 'deleted-hero' },
      data: { currentHeroId: 'oldest-owned' },
    })
  })

  it('does not resolve a hero when the user does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null)

    await expect(getActiveHeroByUserId('missing-user')).resolves.toBeNull()
    expect(prisma.hero.findFirst).not.toHaveBeenCalled()
  })

  it('does not replace a concurrently changed active hero pointer', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce({ currentHeroId: 'stale-hero' })
      .mockResolvedValueOnce({ currentHeroId: 'new-selection' })
    prisma.hero.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'fallback', userId: 'user-1' })
      .mockResolvedValueOnce({ id: 'new-selection', userId: 'user-1' })
    prisma.user.updateMany.mockResolvedValue({ count: 0 })

    const hero = await getActiveHeroByUserId('user-1')

    if (!hero) throw new Error('Expected concurrent selection')
    expect(hero.id).toBe('new-selection')
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', currentHeroId: 'stale-hero' },
      data: { currentHeroId: 'fallback' },
    })
  })
})

describe('setActiveHeroForUser', () => {
  beforeEach(() => vi.clearAllMocks())

  it('changes the active hero only when the hero belongs to the user', async () => {
    prisma.hero.findFirst.mockResolvedValue({ id: 'hero-2' })
    prisma.user.update.mockResolvedValue({ id: 'user-1', currentHeroId: 'hero-2' })

    await expect(setActiveHeroForUser('user-1', 'hero-2')).resolves.toBe(true)

    expect(prisma.hero.findFirst).toHaveBeenCalledWith({
      where: { id: 'hero-2', userId: 'user-1' },
      select: { id: true },
    })
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { currentHeroId: 'hero-2' },
    })
  })

  it('rejects a hero that belongs to another user', async () => {
    prisma.hero.findFirst.mockResolvedValue(null)

    await expect(setActiveHeroForUser('user-1', 'foreign-hero')).resolves.toBe(false)
    expect(prisma.user.update).not.toHaveBeenCalled()
  })
})


describe('createHero starter loadout', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each(Object.entries(HERO_STARTER_LOADOUTS))(
    'requests the canonical starter equipment for %s',
    async (classSlug, loadout) => {
      const starterAttack = {
        id: 101,
        type: 'active',
        effect: 'attack',
        tier: 1,
        manaCost: 0,
        goldCost: 0,
        tags: ['melee'],
      }
      prisma.class.findUnique.mockResolvedValue({
        id: 1,
        slug: classSlug,
        position: 'front',
        primaryAttr: 'st',
        baseAttrs: { st: 10, co: 8, in: 4, dx: 6, ch: 3, ag: 4, pe: 4, wi: 3 },
        skills: [starterAttack],
      })
      prisma.race.findUnique.mockResolvedValue({
        id: 1,
        attrMods: { st: 1, co: 1, in: 1, dx: 1, ch: 1, ag: 1, pe: 1, wi: 1 },
      })
      prisma.user.findUnique.mockResolvedValue({ currentHeroId: null, maxHeroes: 3 })
      prisma.hero.count.mockResolvedValue(0)
      prisma.skill.findMany.mockResolvedValue([])
      prisma.skill.findFirst.mockResolvedValue(null)
      prisma.hero.create.mockResolvedValue({ id: 'hero-created' })
      prisma.item.findMany.mockResolvedValue([])
      prisma.heroSkill.createMany.mockResolvedValue({ count: 1 })

      await createHero('user-1', 'Test Hero', 1, 1)

      expect(prisma.item.findMany).toHaveBeenCalledWith({
        where: { slug: { in: [loadout.weaponSlug, loadout.armorSlug, 'pocion-vida'] } },
      })
    },
  )

  it('configures self-healing as a fallback for newly created solo healers', async () => {
    const healingSkill = {
      id: 121,
      type: 'active',
      effect: 'heal',
      tier: 1,
      manaCost: 8,
      goldCost: 0,
    }
    const attackSkill = {
      id: 122,
      type: 'active',
      effect: 'attack',
      tier: 1,
      manaCost: 0,
      goldCost: 0,
      tags: ['magic'],
    }
    prisma.class.findUnique.mockResolvedValue({
      id: 6,
      slug: 'clerigo',
      position: 'rear',
      primaryAttr: 'wi',
      baseAttrs: { st: 4, co: 6, in: 6, dx: 4, ch: 8, ag: 3, pe: 4, wi: 10 },
      skills: [healingSkill, attackSkill],
    })
    prisma.race.findUnique.mockResolvedValue({
      id: 1,
      attrMods: { st: 1, co: 1, in: 1, dx: 1, ch: 1, ag: 1, pe: 1, wi: 1 },
    })
    prisma.user.findUnique.mockResolvedValue({ currentHeroId: null, maxHeroes: 3 })
    prisma.hero.count.mockResolvedValue(0)
    prisma.skill.findMany.mockResolvedValue([])
    prisma.skill.findFirst.mockResolvedValue(null)
    prisma.hero.create.mockResolvedValue({ id: 'hero-created' })
    prisma.item.findMany.mockResolvedValue([])
    prisma.heroSkill.createMany.mockResolvedValue({ count: 2 })

    await createHero('user-1', 'Solo Healer', 6, 1)

    const profile = prisma.hero.create.mock.calls[0][0].data.combatProfiles.create
    expect(profile.roundRules).toEqual([
      {
        priority: 1,
        condition: { type: 'hp_ally_lt', value: 30 },
        action: { skillId: 121, targetPos: 'auto', targetType: 'most_injured_ally' },
      },
      {
        priority: 2,
        condition: { type: 'hp_self_lt', value: 30 },
        action: { skillId: 121, targetPos: 'auto', targetType: 'self' },
      },
      {
        priority: 3,
        condition: { type: 'always' },
        action: { skillId: 122, targetPos: 'front', targetType: 'weakest' },
      },
    ])
  })

  it('grants generic initiative and potion skills together with class starter skills', async () => {
    const starterAttack = {
      id: 101,
      type: 'active',
      effect: 'attack',
      tier: 1,
      manaCost: 0,
      goldCost: 0,
      tags: ['melee'],
    }
    const organizationSkill = { id: 908, effect: 'speed_up', slug: 'organization' }
    const potionSkill = { id: 909, effect: 'use_potion', slug: 'tomar-pocion' }
    const createdHero = { id: 'hero-created' }

    prisma.class.findUnique.mockResolvedValue({
      id: 1,
      slug: 'guerrero',
      position: 'front',
      primaryAttr: 'st',
      baseAttrs: { st: 10, co: 8, in: 4, dx: 6, ch: 3, ag: 4, pe: 4, wi: 3 },
      skills: [starterAttack],
    })
    prisma.race.findUnique.mockResolvedValue({
      id: 1,
      attrMods: { st: 1, co: 1, in: 1, dx: 1, ch: 1, ag: 1, pe: 1, wi: 1 },
    })
    prisma.user.findUnique.mockResolvedValue({ currentHeroId: 'existing-hero', maxHeroes: 3 })
    prisma.hero.count.mockResolvedValue(1)
    prisma.skill.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([organizationSkill, potionSkill])
    prisma.skill.findFirst.mockResolvedValue(null)
    prisma.hero.create.mockResolvedValue(createdHero)
    prisma.item.findMany.mockResolvedValue([])
    prisma.heroSkill.createMany.mockResolvedValue({ count: 3 })

    await createHero('user-1', 'Test Hero', 1, 1)

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { currentHeroId: 'hero-created' },
    })

    const initialSkills = prisma.heroSkill.createMany.mock.calls[0][0].data
    expect(initialSkills).toEqual([
      { heroId: 'hero-created', skillId: 101 },
      { heroId: 'hero-created', skillId: 908 },
      { heroId: 'hero-created', skillId: 909 },
    ])
    expect(prisma.skill.findMany).toHaveBeenNthCalledWith(2, {
      where: { classId: null, slug: { in: ['organization', 'tomar-pocion'] } },
    })
  })
  it('assigns the Paladin Interponerse skill to the default melee defense profile', async () => {
    const starterAttack = {
      id: 701,
      slug: 'golpe-basico',
      name: 'Golpe Básico',
      type: 'active',
      effect: 'attack',
      tier: 1,
      manaCost: 0,
      goldCost: 0,
      tags: ['melee'],
    }
    const interposeSkill = {
      id: 702,
      slug: 'interponer',
      name: 'Interponerse',
      type: 'passive',
      effect: 'defense',
      defenseCategory: 'melee',
      tier: 1,
      manaCost: 0,
      goldCost: 25,
      tags: ['defense'],
    }

    prisma.class.findUnique.mockResolvedValue({
      id: 4,
      slug: 'paladin',
      position: 'front',
      primaryAttr: 'co',
      baseAttrs: { st: 7, co: 10, in: 4, dx: 6, ch: 6, ag: 4, pe: 4, wi: 6 },
      skills: [starterAttack, interposeSkill],
    })
    prisma.race.findUnique.mockResolvedValue({
      id: 1,
      attrMods: { st: 0, co: 0, in: 0, dx: 0, ch: 0, ag: 0, pe: 0, wi: 0 },
    })
    prisma.user.findUnique.mockResolvedValue({ currentHeroId: null, maxHeroes: 3 })
    prisma.hero.count.mockResolvedValue(0)
    prisma.skill.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
    prisma.skill.findFirst.mockResolvedValue(interposeSkill)
    prisma.hero.create.mockResolvedValue({ id: 'paladin-created' })
    prisma.item.findMany.mockResolvedValue([])
    prisma.heroSkill.createMany.mockResolvedValue({ count: 2 })

    await createHero('user-1', 'Paladin', 4, 1)

    const profile = prisma.hero.create.mock.calls[0][0].data.combatProfiles.create
    expect(profile.defenseSkills).toEqual({
      melee: 702,
      ranged: null,
      magic: null,
    })
    expect(prisma.heroSkill.createMany).toHaveBeenCalledWith({
      data: [{ heroId: 'paladin-created', skillId: 702 }],
      skipDuplicates: true,
    })
  })

})
