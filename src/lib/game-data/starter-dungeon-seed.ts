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


// Canonical second and third dungeons in the opening progression. Keep these
// encounters shared by Prisma seeding and deterministic combat diagnostics.
export const CUEVAS_OLVIDADAS_SEED = {
  slug: 'cuevas-olvidadas',
  name: 'Cuevas Olvidadas',
  icon: '🕳️',
  region: 'Valdheim',
  description: 'Cuevas profundas llenas de criaturas de las sombras.',
  lore: 'Antiguo refugio de bandidos.',
  levelReq: 2,
  recommendedLevel: 4,
  difficulty: 2,
  difficultyLabel: 'Normal',
  epReward: 35,
  goldReward: 80,
  fameReward: 3,
  levels: [
    { number: 1, locationName: 'Entrada de la Cueva', enemies: [{ id: 3, count: 2, pos: 'center' }], epReward: 10, goldReward: 25 },
    { number: 2, locationName: 'Cámaras Internas', enemies: [{ id: 3, count: 2, pos: 'center' }, { id: 4, count: 1, pos: 'front' }], epReward: 12, goldReward: 30 },
    { number: 3, locationName: 'Santuario Olvidado', enemies: [{ id: 4, count: 2, pos: 'front' }, { id: 3, count: 1, pos: 'center' }], epReward: 13, goldReward: 25 },
  ],
  lootTable: [
    { chance: 0.4, itemSlug: 'pocion-vida', minQty: 2, maxQty: 3 },
    { chance: 0.25, itemSlug: 'collar-huesos', minQty: 1, maxQty: 1 },
    { chance: 0.1, itemSlug: 'cinturon-cuero', minQty: 1, maxQty: 1 },
  ],
} as const

export const RUINAS_ANCESTRALES_SEED = {
  slug: 'ruinas-ancestrales',
  name: 'Ruinas Ancestrales',
  icon: '🏛️',
  region: 'Valdheim',
  description: 'Restos de una civilización antigua.',
  lore: 'Se dice que guarda tesoros inimaginables.',
  levelReq: 4,
  recommendedLevel: 6,
  difficulty: 3,
  difficultyLabel: 'Difícil',
  epReward: 50,
  goldReward: 120,
  fameReward: 5,
  levels: [
    { number: 1, locationName: 'Patio de las Ruinas', enemies: [{ id: 5, count: 2, pos: 'front' }, { id: 6, count: 1, pos: 'rear' }], epReward: 15, goldReward: 35 },
    { number: 2, locationName: 'Sala Principal', enemies: [{ id: 5, count: 2, pos: 'front' }, { id: 6, count: 2, pos: 'rear' }], epReward: 17, goldReward: 45 },
    { number: 3, locationName: 'Cripta del Rey', enemies: [{ id: 6, count: 2, pos: 'rear' }, { id: 5, count: 2, pos: 'front' }], epReward: 18, goldReward: 40 },
  ],
  lootTable: [
    { chance: 0.5, itemSlug: 'pocion-vida', minQty: 2, maxQty: 4 },
    { chance: 0.2, itemSlug: 'brazales-cuero', minQty: 1, maxQty: 1 },
    { chance: 0.1, itemSlug: 'cota-malla', minQty: 1, maxQty: 1 },
    { chance: 0.05, itemSlug: 'anillo-poder', minQty: 1, maxQty: 1 },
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
