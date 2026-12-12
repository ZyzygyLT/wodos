import { describe, expect, it, vi } from "vitest"
import { runDungeon, type DungeonData, type HeroData, type RunResult } from "@/lib/combat-engine/dungeon-runner"
import { persistRunResult } from "@/services/dungeon-execution.service"
import { BOSQUE_OSCURO_SEED, STARTER_ENEMY_SEEDS } from '@/lib/game-data/starter-dungeon-seed'

describe("persistRunResult", () => {
  it("distributes group EP, gold, and fame as integer shares without losing rewards", async () => {
    const heroUpdateData: unknown[] = []
    const heroUpdate = vi.fn(async (args: { data: Record<string, unknown> }) => {
      heroUpdateData.push(args.data)
      return {}
    })
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: {
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
      hero: {
        update: heroUpdate,
        findFirst: vi.fn(async () => ({
          id: "hero-1", epTotal: 0, level: 1, hpMax: 100, mpMax: 40,
          attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
        })),
      },
      heroItem: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany: vi.fn(async () => ({ count: 0 })),
      },
    }

    const heroesFinalState = [
      { id: "hero-1", hp: 10, mp: 4 },
      { id: "hero-2", hp: 8, mp: 3 },
      { id: "hero-3", hp: 6, mp: 2 },
    ]
    const result = {
      victory: true,
      levelsCleared: 1,
      totalRounds: 3,
      epGained: 10,
      goldGained: 5,
      fameGained: 2,
      loot: [],
      heroesFinalState,
      consumedConsumables: [],
      log: [],
      levelResults: [],
      levelReports: [],
      eventJournal: { schemaVersion: 1, events: [] },
    } as unknown as RunResult

    await persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-1",
      result,
      heroesData: heroesFinalState.map(hero => ({ id: hero.id }) as HeroData),
      totalHeroes: 3,
      isGroup: true,
    })

    expect(tx.hero.findFirst).toHaveBeenCalledTimes(3)
    expect(heroUpdateData).toEqual([
      {
        epTotal: { increment: 4 },
        gold: { increment: 2 },
        fame: { increment: 1 },
        hpCurrent: 10,
        mpCurrent: 4,
        dungeonRegisteredId: null,
        lastResourceRegenerationAt: expect.any(Date),
      },
      {
        epTotal: { increment: 3 },
        gold: { increment: 2 },
        fame: { increment: 1 },
        hpCurrent: 8,
        mpCurrent: 3,
        dungeonRegisteredId: null,
        lastResourceRegenerationAt: expect.any(Date),
      },
      {
        epTotal: { increment: 3 },
        gold: { increment: 1 },
        fame: { increment: 0 },
        hpCurrent: 6,
        mpCurrent: 2,
        dungeonRegisteredId: null,
        lastResourceRegenerationAt: expect.any(Date),
      },
    ])
  })

  it("settles a defeated group run with partial rewards, final resources, and exact consumable ownership", async () => {
    const heroUpdates: Array<{ where: { id: string }; data: Record<string, unknown> }> = []
    const deleteMany = vi.fn(async () => ({ count: 1 }))
    const updateMany = vi.fn(async () => ({ count: 1 }))
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany },
      hero: {
        update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
          heroUpdates.push(args)
          return {}
        }),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          epTotal: 0,
          level: 1,
          hpMax: 100,
          mpMax: 40,
          attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
        })),
      },
      heroItem: {
        deleteMany,
        createMany: vi.fn(async () => ({ count: 0 })),
      },
    }
    const result = {
      victory: false,
      levelsCleared: 1,
      totalRounds: 4,
      epGained: 15,
      goldGained: 9,
      fameGained: 3,
      loot: [],
      heroesFinalState: [
        { id: "hero-1", hp: 0, mp: 3 },
        { id: "hero-2", hp: 12, mp: 7 },
      ],
      consumedConsumables: [
        { heroId: "hero-1", heroItemId: "hero-item-potion-1" },
      ],
      log: [{ type: "heal", message: "Hero 1 uses a potion" }],
      levelReports: [{ level: 1, result: "defeat" }],
    } as unknown as RunResult

    await persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-group-defeat",
      result,
      heroesData: [{ id: "hero-1" }, { id: "hero-2" }] as HeroData[],
      totalHeroes: 2,
      isGroup: true,
    })

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "run-group-defeat", status: "running" },
      data: expect.objectContaining({ status: "failed", result: "defeat", epGained: 15, goldGained: 9, fameGained: 3 }),
    }))
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["hero-item-potion-1"] }, heroId: "hero-1" },
    })
    expect(heroUpdates).toEqual([
      {
        where: { id: "hero-1" },
        data: {
          epTotal: { increment: 8 },
          gold: { increment: 5 },
          fame: { increment: 2 },
          hpCurrent: 0,
          mpCurrent: 3,
          dungeonRegisteredId: null,
          lastResourceRegenerationAt: expect.any(Date),
        },
      },
      {
        where: { id: "hero-2" },
        data: {
          epTotal: { increment: 7 },
          gold: { increment: 4 },
          fame: { increment: 1 },
          hpCurrent: 12,
          mpCurrent: 7,
          dungeonRegisteredId: null,
          lastResourceRegenerationAt: expect.any(Date),
        },
      },
    ])
  })

  it("rejects an incomplete participant roster before finalizing or granting rewards", async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }))
    const heroUpdate = vi.fn()
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany },
      hero: { update: heroUpdate },
      heroItem: { deleteMany: vi.fn(), createMany: vi.fn() },
    }
    const result = {
      victory: true,
      levelsCleared: 1,
      totalRounds: 1,
      epGained: 10,
      goldGained: 5,
      fameGained: 2,
      loot: [],
      heroesFinalState: [
        { id: "hero-1", hp: 80, mp: 10 },
        { id: "hero-2", hp: 70, mp: 8 },
      ],
      consumedConsumables: [],
      log: [],
      levelReports: [],
    } as unknown as RunResult

    await expect(persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-incomplete-roster",
      result,
      heroesData: [{ id: "hero-1" }] as HeroData[],
      totalHeroes: 2,
      isGroup: true,
    })).rejects.toThrow("DUNGEON_PARTICIPANT_ROSTER_MISMATCH")

    expect(updateMany).not.toHaveBeenCalled()
    expect(heroUpdate).not.toHaveBeenCalled()
  })

  it("does not assign unowned legacy loot to the first hero in a group expedition", async () => {
    const createMany = vi.fn(async () => ({ count: 0 }))
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany: vi.fn(async () => ({ count: 1 })) },
      hero: {
        update: vi.fn(async () => ({})),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id, epTotal: 0, level: 1, hpMax: 100, mpMax: 40,
          attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
        })),
      },
      heroItem: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany,
      },
    }
    const result = {
      victory: true, levelsCleared: 1, totalRounds: 1,
      epGained: 0, goldGained: 0, fameGained: 0,
      loot: [{ itemId: 101, qty: 1 }],
      heroesFinalState: [{ id: "hero-leader", hp: 80, mp: 15 }, { id: "hero-member", hp: 75, mp: 12 }],
      consumedConsumables: [], log: [], levelResults: [], levelReports: [],
      eventJournal: { schemaVersion: 1, events: [] },
    } as unknown as RunResult

    await persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-group-unassigned-loot",
      result,
      heroesData: [{ id: "hero-leader" }, { id: "hero-member" }] as HeroData[],
      totalHeroes: 2,
      isGroup: true,
    })

    expect(createMany).not.toHaveBeenCalled()
  })

  it("keeps the legacy unassigned-loot fallback for solo expeditions", async () => {
    const createMany = vi.fn(async () => ({ count: 1 }))
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany: vi.fn(async () => ({ count: 1 })) },
      hero: {
        update: vi.fn(async () => ({})),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id, epTotal: 0, level: 1, hpMax: 100, mpMax: 40,
          attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
        })),
      },
      heroItem: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany,
      },
    }
    const result = {
      victory: true, levelsCleared: 1, totalRounds: 1,
      epGained: 0, goldGained: 0, fameGained: 0,
      loot: [{ itemId: 101, qty: 1 }],
      heroesFinalState: [{ id: "hero-solo", hp: 80, mp: 15 }],
      consumedConsumables: [], log: [], levelResults: [], levelReports: [],
      eventJournal: { schemaVersion: 1, events: [] },
    } as unknown as RunResult

    await persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-solo-unassigned-loot",
      result,
      heroesData: [{ id: "hero-solo" }] as HeroData[],
      totalHeroes: 1,
      isGroup: false,
    })

    expect(createMany).toHaveBeenCalledWith({
      data: [{ heroId: "hero-solo", itemId: 101, equipped: false }],
    })
  })

  it("applies level progression inside the reward transaction", async () => {
    const updates: Record<string, unknown>[] = []
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany: vi.fn(async () => ({ count: 1 })) },
      hero: {
        update: vi.fn(async (args: { data: Record<string, unknown> }) => { updates.push(args.data); return {} }),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id, epTotal: 200, level: 1, hpMax: 100, mpMax: 40,
          attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
        })),
      },
      heroItem: { deleteMany: vi.fn(async () => ({ count: 0 })), createMany: vi.fn(async () => ({ count: 0 })) },
    }
    const heroesFinalState = [{ id: "hero-1", hp: 10, mp: 4 }]
    const result = {
      victory: true, levelsCleared: 1, totalRounds: 1, epGained: 200,
      goldGained: 0, fameGained: 0, loot: [], heroesFinalState,
      consumedConsumables: [], log: [], levelResults: [], levelReports: [],
      eventJournal: { schemaVersion: 1, events: [] },
    } as unknown as RunResult

    const settlement = await persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-level-up", result, heroesData: [{ id: "hero-1" } as HeroData], totalHeroes: 1, isGroup: false,
    })

    expect(settlement.levelUps).toEqual([{
      heroId: "hero-1",
      result: expect.objectContaining({ leveledUp: true, newLevel: 2, pointsAwarded: 5 }),
    }])
    expect(updates).toHaveLength(2)
    expect(updates[1]).toEqual(expect.objectContaining({ level: 2, freeAttrPoints: { increment: 5 } }))
  })

  it("runs a real two-hero dungeon simulation and settles its actual combat output", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5)
    const attrs = { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 }
    const makeCombatHero = (id: string, position: string, hpCurrent: number, consumables: HeroData["consumables"] = []): HeroData => ({
      id,
      name: id === "hero-1" ? "Front Hero" : "Rear Hero",
      level: 1,
      attrs: { ...attrs },
      hpMax: 100,
      mpMax: 40,
      hpCurrent,
      mpCurrent: 15,
      gold: 0,
      combatProfile: {
        position,
        prelimRules: id === "hero-1" ? [{ itemId: 42 }] : [],
        roundRules: [
          { priority: 1, condition: { type: "hp_self_lt", value: 1 }, action: { skillId: 1, targetPos: "front", targetType: "weakest" } },
          { priority: 2, condition: { type: "always" }, action: { skillId: 1, targetPos: "front", targetType: "weakest" } },
        ],
        defenseSkills: {},
      },
      skills: [{
        skillId: 1,
        name: "Basic strike",
        type: "basic",
        multiplier: 1,
        manaCost: 0,
        effect: "attack",
        rank: 1,
        formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 50 },
      }, {
        skillId: 99, name: "Tomar poción", type: "active", multiplier: 1, manaCost: 0, effect: "use_potion", rank: 1,
        formula: { attrCoeffs: { wi: 1 }, skillRankCoeff: 2, diceSides: 0, diceCount: 0, flatBonus: 0 },
      }],
      consumables,
    })
    const heroes = [
      makeCombatHero("hero-1", "front", 20, [{ heroItemId: "hero-item-potion-1", itemId: 42, healHp: 25 }]),
      makeCombatHero("hero-2", "rear", 70),
    ]
    const dungeon: DungeonData = {
      id: 1,
      name: "Integration Test Dungeon",
      levels: [{
        number: 1,
        enemies: [{ id: 1, name: "Training Slime", icon: "🟢", hp: 1, mp: 0, atk: 0, def: 0, dx: 1, ag: 1, level: 1, position: "front" }],
        epReward: 100,
        goldReward: 50,
      }],
      epReward: 100,
      goldReward: 50,
      fameReward: 10,
      lootTable: [],
    }

    const result = await runDungeon(heroes, dungeon)

    const tacticalAction = result.levelReports
      .flatMap(level => level.rounds.flatMap(round => round.actions))
      .find(action => action.actorId === "hero-1")
    expect(tacticalAction?.tacticRuleEvaluationTrace).toEqual([
      expect.objectContaining({ priority: 1, condition: { type: "hp_self_lt", value: 1 }, matched: false }),
      expect.objectContaining({ priority: 2, condition: { type: "always" }, matched: true }),
    ])

    expect(result.victory).toBe(true)
    expect(result.levelsCleared).toBe(1)
    expect(result.consumedConsumables).toEqual([
      { heroId: "hero-1", heroItemId: "hero-item-potion-1" },
    ])
    expect(result.heroesFinalState).toHaveLength(2)
    expect(result.heroesFinalState.find(hero => hero.id === "hero-1")?.hp).toBe(57)

    const heroUpdates: Array<{ where: { id: string }; data: Record<string, unknown> }> = []
    const deleteMany = vi.fn(async () => ({ count: 1 }))
    const updateMany = vi.fn(async () => ({ count: 1 }))
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany },
      hero: {
        update: vi.fn(async (args: { where: { id: string }; data: Record<string, unknown> }) => {
          heroUpdates.push(args)
          return {}
        }),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          epTotal: 0,
          level: 1,
          hpMax: 100,
          mpMax: 40,
          attrs,
        })),
      },
      heroItem: {
        deleteMany,
        createMany: vi.fn(async () => ({ count: 0 })),
      },
    }

    await persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-integrated-party",
      result,
      heroesData: heroes,
      totalHeroes: heroes.length,
      isGroup: true,
    })

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "run-integrated-party", status: "running" },
      data: expect.objectContaining({
        status: "done",
        result: "victory",
        epGained: result.epGained,
        goldGained: result.goldGained,
        fameGained: result.fameGained,
        report: result.log,
        levelReports: result.levelReports,
      }),
    }))
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["hero-item-potion-1"] }, heroId: "hero-1" },
    })
    expect(heroUpdates).toHaveLength(2)
    for (const finalState of result.heroesFinalState) {
      const persisted = heroUpdates.find(update => update.where.id === finalState.id)
      expect(persisted?.data).toEqual(expect.objectContaining({
        hpCurrent: finalState.hp,
        mpCurrent: finalState.mp,
        dungeonRegisteredId: null,
        lastResourceRegenerationAt: expect.any(Date),
      }))
    }
    expect(heroUpdates.reduce((total, update) => total + Number((update.data.epTotal as { increment: number }).increment), 0)).toBe(result.epGained)
    expect(heroUpdates.reduce((total, update) => total + Number((update.data.gold as { increment: number }).increment), 0)).toBe(result.goldGained)
    expect(heroUpdates.reduce((total, update) => total + Number((update.data.fame as { increment: number }).increment), 0)).toBe(result.fameGained)
  })

  it("runs and settles the canonical Bosque Oscuro seed with its real loot table", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0)

    const enemiesById = new Map(STARTER_ENEMY_SEEDS.map(enemy => [enemy.id, enemy]))
    const seededDungeon: DungeonData = {
      id: 1,
      name: BOSQUE_OSCURO_SEED.name,
      levels: BOSQUE_OSCURO_SEED.levels.map(level => ({
        number: level.number,
        locationName: level.locationName,
        enemies: level.enemies.flatMap(entry => {
          const enemy = enemiesById.get(entry.id)
          if (!enemy) return []
          return Array.from({ length: entry.count }, () => ({
            id: enemy.id,
            name: enemy.name,
            icon: enemy.icon,
            hp: enemy.hp,
            mp: enemy.mp,
            atk: enemy.atk,
            def: enemy.def,
            dx: enemy.dx,
            ag: enemy.ag,
            pe: enemy.pe,
            level: enemy.level,
            baseLevel: enemy.baseLevel,
            growthFactor: enemy.growthFactor,
            position: entry.pos,
            damageType: enemy.damageType,
            ai: enemy.ai,
          }))
        }),
        epReward: level.epReward,
        goldReward: level.goldReward,
      })),
      epReward: BOSQUE_OSCURO_SEED.epReward,
      goldReward: BOSQUE_OSCURO_SEED.goldReward,
      fameReward: BOSQUE_OSCURO_SEED.fameReward,
      recommendedLevel: BOSQUE_OSCURO_SEED.recommendedLevel,
      difficulty: BOSQUE_OSCURO_SEED.difficulty,
      // IDs stand in for the database IDs resolved from the three seeded item slugs.
      lootTable: BOSQUE_OSCURO_SEED.lootTable.map((drop, index) => ({
        itemId: 101 + index,
        chance: drop.chance,
        minQty: drop.minQty,
        maxQty: drop.maxQty,
      })),
    }

    const attrs = { st: 20, co: 20, in: 20, dx: 20, ch: 20, ag: 20, pe: 20, wi: 20 }
    const makeHero = (id: string): HeroData => ({
      id,
      name: id,
      level: 5,
      attrs,
      hpMax: 500,
      mpMax: 100,
      hpCurrent: 500,
      mpCurrent: 100,
      gold: 0,
      combatProfile: {
        position: "front",
        initiativeSkill: "organization",
        prelimRules: [],
        roundRules: [{ priority: 1, condition: { type: "always" }, action: { skillId: 1, targetPos: "front", targetType: "weakest" } }],
        defenseSkills: {},
      },
      skills: [{
        skillId: 1,
        name: "Seed verification strike",
        type: "basic",
        multiplier: 1,
        manaCost: 0,
        effect: "attack",
        rank: 1,
        formula: { attrCoeffs: {}, skillRankCoeff: 0, diceSides: 0, diceCount: 0, flatBonus: 1000 },
      }],
      consumables: [],
    })
    const heroes = [makeHero("hero-seed-1"), makeHero("hero-seed-2")]
    const result = await runDungeon(heroes, seededDungeon)

    expect(result.victory).toBe(true)
    expect(result.levelsCleared).toBe(BOSQUE_OSCURO_SEED.levels.length)
    expect(result.loot).toHaveLength(BOSQUE_OSCURO_SEED.levels.length * BOSQUE_OSCURO_SEED.lootTable.length)

    const persistedItems: Array<{ heroId: string; itemId: number; equipped: boolean }> = []
    const createMany = vi.fn(async ({ data }: { data: Array<{ heroId: string; itemId: number; equipped: boolean }> }) => {
      persistedItems.push(...data)
      return { count: data.length }
    })
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany: vi.fn(async () => ({ count: 1 })) },
      hero: {
        update: vi.fn(async () => ({})),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          epTotal: 0,
          level: 5,
          hpMax: 500,
          mpMax: 100,
          attrs,
        })),
      },
      heroItem: {
        deleteMany: vi.fn(async () => ({ count: 0 })),
        createMany,
      },
    }

    await persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-bosque-seed",
      result,
      heroesData: heroes,
      totalHeroes: heroes.length,
      isGroup: true,
    })

    const expectedInventory = result.loot.flatMap(drop =>
      Array.from({ length: drop.qty }, () => ({ heroId: drop.heroId, itemId: drop.itemId, equipped: false }))
    )
    expect(persistedItems).toHaveLength(expectedInventory.length)
    expect(persistedItems.sort((a, b) => a.itemId - b.itemId)).toEqual(
      expectedInventory.sort((a, b) => a.itemId - b.itemId)
    )
    expect(persistedItems.every(item => [101, 102, 103].includes(item.itemId))).toBe(true)
  })

  it("does not grant rewards or persist loot when another worker already finalized the run", async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }))
    const heroUpdate = vi.fn()
    const deleteMany = vi.fn()
    const createMany = vi.fn()
    const postProcessingCreate = vi.fn()
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: {
        updateMany,
        postProcessing: { create: postProcessingCreate },
      },
      hero: { update: heroUpdate },
      heroItem: { deleteMany, createMany },
    }
    const result = {
      victory: true,
      levelsCleared: 1,
      totalRounds: 1,
      epGained: 100,
      goldGained: 50,
      fameGained: 10,
      loot: [{ itemId: 101, qty: 1, heroId: "hero-1" }],
      heroesFinalState: [{ id: "hero-1", hp: 80, mp: 15 }],
      consumedConsumables: [{ heroId: "hero-1", heroItemId: "potion-1" }],
      log: [],
      levelReports: [],
    } as unknown as RunResult

    await expect(persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "already-finalized-run",
      result,
      heroesData: [{ id: "hero-1" } as HeroData],
      totalHeroes: 1,
      isGroup: false,
      dungeon: { id: 1, name: "Crypt", slug: "crypt" },
    })).rejects.toThrow("DUNGEON_RUN_ALREADY_FINALIZED")

    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "already-finalized-run", status: "running" },
    }))
    expect(heroUpdate).not.toHaveBeenCalled()
    expect(deleteMany).not.toHaveBeenCalled()
    expect(createMany).not.toHaveBeenCalled()
    expect(postProcessingCreate).not.toHaveBeenCalled()
  })

  it("rejects loot assigned to a hero outside the settled participant roster", async () => {
    const createMany = vi.fn(async () => ({ count: 1 }))
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany: vi.fn(async () => ({ count: 1 })) },
      hero: {
        update: vi.fn(async () => ({})),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id, epTotal: 0, level: 1, hpMax: 100, mpMax: 40,
          attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
        })),
      },
      heroItem: { deleteMany: vi.fn(async () => ({ count: 0 })), createMany },
    }
    const result = {
      victory: true, levelsCleared: 1, totalRounds: 1,
      epGained: 0, goldGained: 0, fameGained: 0,
      loot: [{ itemId: 101, qty: 1, heroId: "outsider-hero" }],
      heroesFinalState: [{ id: "hero-1", hp: 80, mp: 15 }],
      consumedConsumables: [], log: [], levelReports: [],
    } as unknown as RunResult

    await expect(persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-invalid-loot-owner", result,
      heroesData: [{ id: "hero-1" } as HeroData], totalHeroes: 1, isGroup: true,
    })).rejects.toThrow("DUNGEON_LOOT_OWNER_NOT_IN_PARTICIPANT_ROSTER")

    expect(createMany).not.toHaveBeenCalled()
  })

  it("aborts settlement when the inventory insert count differs from the loot quantity", async () => {
    const createMany = vi.fn(async () => ({ count: 1 }))
    const tx = {
      weeklyEvent: { findMany: vi.fn(async () => []) },
      dungeonRun: { updateMany: vi.fn(async () => ({ count: 1 })) },
      hero: {
        update: vi.fn(async () => ({})),
        findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id, epTotal: 0, level: 1, hpMax: 100, mpMax: 40,
          attrs: { st: 10, co: 10, in: 10, dx: 10, ch: 10, ag: 10, pe: 10, wi: 10 },
        })),
      },
      heroItem: { deleteMany: vi.fn(async () => ({ count: 0 })), createMany },
    }
    const result = {
      victory: true, levelsCleared: 1, totalRounds: 1,
      epGained: 0, goldGained: 0, fameGained: 0,
      loot: [{ itemId: 101, qty: 2, heroId: "hero-1" }],
      heroesFinalState: [{ id: "hero-1", hp: 80, mp: 15 }],
      consumedConsumables: [], log: [], levelReports: [],
    } as unknown as RunResult

    await expect(persistRunResult(tx as unknown as Parameters<typeof persistRunResult>[0], {
      runId: "run-inventory-count-mismatch", result,
      heroesData: [{ id: "hero-1" } as HeroData], totalHeroes: 1, isGroup: false,
    })).rejects.toThrow("DUNGEON_LOOT_INVENTORY_MISMATCH")

    expect(createMany).toHaveBeenCalledWith({
      data: [
        { heroId: "hero-1", itemId: 101, equipped: false },
        { heroId: "hero-1", itemId: 101, equipped: false },
      ],
    })
  })

})