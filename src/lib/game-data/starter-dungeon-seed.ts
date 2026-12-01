/**
 * Canonical early-game dungeon and enemy data shared by the database seed
 * and deterministic combat/settlement tests.
 *
 * Loot uses item slugs here because database item IDs are assigned at seed time.
 */
export const BOSQUE_OSCURO_SEED = {
  slug: 'bosque-oscuro',
  name: 'Bosque Oscuro',
  icon: '🌲',
  region: 'Valdheim',
  description: 'Un bosque espeso habitado por criaturas salvajes.',
  lore: 'Los árboles susurran secretos antiguos.',
  levelReq: 1,
  recommendedLevel: 2,
  difficulty: 1,
  difficultyLabel: 'Fácil',
  epReward: 20,
  goldReward: 50,
  fameReward: 2,
  levels: [
    {
      number: 1,
      locationName: 'Entrada del Bosque',
      enemies: [{ id: 1, count: 2, pos: 'front' }, { id: 2, count: 1, pos: 'front' }],
      epReward: 5,
      goldReward: 15,
    },
    {
      number: 2,
      locationName: 'Claro del Bosque',
      enemies: [{ id: 1, count: 2, pos: 'front' }, { id: 2, count: 1, pos: 'front' }],
      epReward: 7,
      goldReward: 20,
    },
    {
      number: 3,
      locationName: 'Guardia del Bosque',
      enemies: [{ id: 2, count: 2, pos: 'front' }],
      epReward: 8,
      goldReward: 15,
    },
  ],
  lootTable: [
    { chance: 0.5, itemSlug: 'pocion-vida', minQty: 1, maxQty: 2 },
    { chance: 0.3, itemSlug: 'pocion-mana', minQty: 1, maxQty: 1 },
    { chance: 0.1, itemSlug: 'espada-hierro', minQty: 1, maxQty: 1 },
  ],
} as const

export const STARTER_ENEMY_SEEDS = [
  {
    id: 1,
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
    lootTable: { goldMin: 5, goldMax: 15 },
    faction: null,
    conditions: null,
  },
  {
    id: 2,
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
    lootTable: { goldMin: 10, goldMax: 25 },
    faction: null,
    conditions: null,
  },
] as const
