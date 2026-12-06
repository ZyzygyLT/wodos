import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockDb } from "../setup"

const { createHero } = await vi.importActual<typeof import("@/lib/hero-utils")>("@/lib/hero-utils")

const warriorClass = {
  id: 1,
  slug: "guerrero",
  primaryAttr: "st",
  position: "front",
  baseAttrs: { st: 12, co: 10, in: 3, dx: 6, ch: 3, ag: 4, pe: 4, wi: 3 },
  skills: [
    { id: 10, tier: 1, goldCost: 0, type: "active", effect: "attack", manaCost: 0, tags: ["melee"] },
  ],
}

const humanRace = {
  id: 1,
  attrMods: { st: 1, co: 1, in: 1, dx: 1, ch: 1, ag: 1, pe: 1, wi: 1 },
}

function configureAvailableHeroCreation() {
  ;(mockDb.class.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(warriorClass)
  ;(mockDb.race.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(humanRace)
  ;(mockDb.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
    currentHeroId: "previous-hero",
    maxHeroes: 3,
  })
  ;(mockDb.hero.count as ReturnType<typeof vi.fn>).mockResolvedValue(1)
  ;(mockDb.skill.findMany as ReturnType<typeof vi.fn>)
    .mockResolvedValueOnce([
      { id: 2, defenseCategory: "melee" },
      { id: 3, defenseCategory: "ranged" },
      { id: 4, defenseCategory: "magic" },
    ])
    .mockResolvedValueOnce([
      { id: 20, slug: "organization" },
      { id: 21, slug: "tomar-pocion" },
    ])
  ;(mockDb.skill.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null)
  ;(mockDb.hero.create as ReturnType<typeof vi.fn>).mockResolvedValue({ id: "new-hero" })
  ;(mockDb.item.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
    { id: 101, slug: "espada-hierro", slot: "weapon" },
    { id: 102, slug: "armadura-cuero", slot: "armor" },
    { id: 103, slug: "pocion-vida", slot: null },
  ])
}

describe("createHero player onboarding", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    configureAvailableHeroCreation()
  })

  it("creates a playable starter hero and selects it as the active hero", async () => {
    await expect(createHero("user-1", "Aldric", 1, 1)).resolves.toEqual({ id: "new-hero" })

    expect(mockDb.$queryRaw).toHaveBeenCalledTimes(1)
    expect(mockDb.user.findUnique).toHaveBeenCalledWith({
      where: { id: "user-1" },
      select: { currentHeroId: true, maxHeroes: true },
    })
    expect(mockDb.hero.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "user-1",
        name: "Aldric",
        classId: 1,
        raceId: 1,
        attrs: { st: 13, co: 11, in: 4, dx: 7, ch: 4, ag: 5, pe: 5, wi: 4 },
        onboardingDone: true,
        freeAttrPoints: 5,
        combatProfiles: {
          create: expect.objectContaining({
            name: "Estándar",
            position: "front",
            roundRules: [
              {
                priority: 1,
                condition: { type: "always" },
                action: { skillId: 10, targetPos: "front", targetType: "weakest" },
              },
            ],
          }),
        },
      }),
    })
    expect(mockDb.heroSkill.createMany).toHaveBeenNthCalledWith(1, {
      data: [{ heroId: "new-hero", skillId: 10 }, { heroId: "new-hero", skillId: 20 }, { heroId: "new-hero", skillId: 21 }],
    })
    expect(mockDb.heroSkill.createMany).toHaveBeenNthCalledWith(2, {
      data: [
        { heroId: "new-hero", skillId: 2 },
        { heroId: "new-hero", skillId: 3 },
        { heroId: "new-hero", skillId: 4 },
      ],
      skipDuplicates: true,
    })
    expect(mockDb.heroItem.createMany).toHaveBeenCalledWith({
      data: [
        { heroId: "new-hero", itemId: 101, equipped: true, slot: "weapon" },
        { heroId: "new-hero", itemId: 102, equipped: true, slot: "armor" },
        { heroId: "new-hero", itemId: 103, equipped: false, slot: null },
      ],
    })
    expect(mockDb.user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { currentHeroId: "new-hero" },
    })
  })

  it("rejects creation at the account hero limit before writing a new hero", async () => {
    ;(mockDb.user.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
      currentHeroId: "existing-hero",
      maxHeroes: 1,
    })
    ;(mockDb.hero.count as ReturnType<typeof vi.fn>).mockResolvedValue(1)

    await expect(createHero("user-1", "Aldric", 1, 1)).rejects.toThrow("MAX_HEROES_REACHED")

    expect(mockDb.hero.create).not.toHaveBeenCalled()
    expect(mockDb.heroSkill.createMany).not.toHaveBeenCalled()
    expect(mockDb.heroItem.createMany).not.toHaveBeenCalled()
    expect(mockDb.user.update).not.toHaveBeenCalled()
  })

  it("configures starter healing before the default attack when the class has a usable heal", async () => {
    ;(mockDb.class.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...warriorClass,
      slug: "clerigo",
      primaryAttr: "wi",
      position: "rear",
      baseAttrs: { st: 4, co: 6, in: 6, dx: 4, ch: 8, ag: 3, pe: 4, wi: 10 },
      skills: [
        { id: 10, tier: 1, goldCost: 0, type: "active", effect: "attack", manaCost: 0, tags: ["magic"] },
        { id: 11, tier: 1, goldCost: 0, type: "active", effect: "heal", manaCost: 1, tags: ["magic"] },
      ],
    })

    await expect(createHero("user-1", "Aldric", 6, 1)).resolves.toEqual({ id: "new-hero" })

    expect(mockDb.hero.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        classId: 6,
        combatProfiles: {
          create: expect.objectContaining({
            name: "Estándar",
            position: "rear",
            roundRules: [
              {
                priority: 1,
                condition: { type: "hp_ally_lt", value: 30 },
                action: { skillId: 11, targetPos: "auto", targetType: "most_injured_ally" },
              },
              {
                priority: 2,
                condition: { type: "hp_self_lt", value: 30 },
                action: { skillId: 11, targetPos: "auto", targetType: "self" },
              },
              {
                priority: 3,
                condition: { type: "always" },
                action: { skillId: 10, targetPos: "front", targetType: "weakest" },
              },
            ],
          }),
        },
      }),
    })
  })

})
