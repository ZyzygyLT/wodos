/**
 * Canonical production enemy and late-game dungeon seed content.
 *
 * Kept free of Prisma/database dependencies so combat diagnostics and the
 * database seed consume the exact same enemy stats, encounter rosters and
 * progression recommendations.
 */
export const EARLY_ENEMY_SEEDS = [
    { id: 3, name: 'Murciélago Gigante', icon: '🦇', hp: 25, mp: 0, atk: 9, def: 3, dx: 14, ag: 12, pe: 14, level: 2, baseLevel: 2, growthFactor: 1.2, position: 'center' as const, damageType: 'physical', ai: { type: 'weakest' }, lootTable: { goldMin: 8, goldMax: 20 }, faction: null, conditions: null },
    { id: 4, name: 'Escorpión de Arena', icon: '🦂', hp: 40, mp: 5, atk: 12, def: 8, dx: 8, ag: 6, pe: 7, level: 3, baseLevel: 3, growthFactor: 1.3, position: 'front' as const, damageType: 'physical', ai: { type: 'weakest' }, lootTable: { goldMin: 15, goldMax: 30 }, faction: null, conditions: null },
    { id: 5, name: 'Esqueleto Guerrero', icon: '💀', hp: 45, mp: 0, atk: 11, def: 10, dx: 6, ag: 4, pe: 5, level: 4, baseLevel: 4, growthFactor: 1.3, position: 'front' as const, damageType: 'physical', ai: { type: 'strongest' }, lootTable: { goldMin: 20, goldMax: 40 }, faction: null, conditions: null },
    { id: 6, name: 'Espectro Menor', icon: '👻', hp: 30, mp: 20, atk: 14, def: 5, dx: 10, ag: 8, pe: 10, level: 5, baseLevel: 5, growthFactor: 1.4, position: 'rear' as const, damageType: 'dark', ai: { type: 'weakest' }, lootTable: { goldMin: 25, goldMax: 50 }, faction: null, conditions: null },
  ]

export const LATE_GAME_ENEMY_SEEDS = [
    { id: 7, name: 'Troll del Pantano', icon: '🧌', hp: 120, mp: 0, atk: 18, def: 12, dx: 4, ag: 3, pe: 3, level: 8, baseLevel: 8, growthFactor: 1.4, position: 'front' as const, damageType: 'physical', ai: { type: 'strongest' }, lootTable: { goldMin: 40, goldMax: 80 }, faction: null, conditions: null },
    { id: 8, name: 'Araña Sombría', icon: '🕷️', hp: 60, mp: 15, atk: 16, def: 6, dx: 14, ag: 12, pe: 13, level: 7, baseLevel: 7, growthFactor: 1.3, position: 'center' as const, damageType: 'poison', ai: { type: 'weakest' }, lootTable: { goldMin: 35, goldMax: 70 }, faction: null, conditions: null },
    { id: 9, name: 'Gólem de Piedra', icon: '🗿', hp: 200, mp: 0, atk: 22, def: 20, dx: 2, ag: 2, pe: 2, level: 10, baseLevel: 10, growthFactor: 1.5, position: 'front' as const, damageType: 'physical', ai: { type: 'strongest' }, lootTable: { goldMin: 60, goldMax: 120 }, faction: null, conditions: null },
    { id: 10, name: 'Nigromante', icon: '🧙', hp: 80, mp: 50, atk: 20, def: 8, dx: 10, ag: 8, pe: 10, level: 10, baseLevel: 10, growthFactor: 1.5, position: 'rear' as const, damageType: 'dark', ai: { type: 'weakest' }, lootTable: { goldMin: 50, goldMax: 100 }, faction: null, conditions: null },
    { id: 11, name: 'Dragón Joven', icon: '🐉', hp: 300, mp: 40, atk: 28, def: 18, dx: 8, ag: 6, pe: 9, level: 15, baseLevel: 15, growthFactor: 1.6, position: 'front' as const, damageType: 'fire', ai: { type: 'strongest' }, lootTable: { goldMin: 100, goldMax: 200 }, faction: null, conditions: null },
    { id: 12, name: 'Caballero Oscuro', icon: '⚫', hp: 180, mp: 30, atk: 24, def: 16, dx: 8, ag: 6, pe: 7, level: 12, baseLevel: 12, growthFactor: 1.5, position: 'front' as const, damageType: 'dark', ai: { type: 'strongest' }, lootTable: { goldMin: 80, goldMax: 160 }, faction: null, conditions: null },
    { id: 13, name: 'Elemental de Hielo', icon: '❄️', hp: 100, mp: 40, atk: 22, def: 10, dx: 8, ag: 6, pe: 8, level: 9, baseLevel: 9, growthFactor: 1.4, position: 'rear' as const, damageType: 'ice', ai: { type: 'weakest' }, lootTable: { goldMin: 45, goldMax: 90 }, faction: null, conditions: null },
  ]

export const LATE_GAME_DUNGEON_SEEDS = [
    {
      slug: 'torre-mago', name: 'Torre del Mago', icon: '🏰', region: 'Mystara',
      description: 'La torre de un poderoso mago llena de trampas y criaturas mágicas.', lore: 'Aquí vivió el archimago Valdus.',
      levelReq: 6, recommendedLevel: 8, difficulty: 4, difficultyLabel: 'Experto', epReward: 70, goldReward: 180, fameReward: 7,
      levels: [
        { number: 1, locationName: 'Planta Baja', enemies: [{ id: 6, count: 1, pos: 'rear' }, { id: 13, count: 1, pos: 'rear' }], epReward: 20, goldReward: 50 },
        { number: 2, locationName: 'Laboratorio', enemies: [{ id: 13, count: 1, pos: 'rear' }, { id: 10, count: 1, pos: 'rear' }], epReward: 25, goldReward: 60 },
        { number: 3, locationName: 'Azotea', enemies: [{ id: 10, count: 1, pos: 'rear' }, { id: 13, count: 1, pos: 'rear' }, { id: 12, count: 1, pos: 'front' }], epReward: 25, goldReward: 70 },
      ],
      lootTable: [
        { chance: 0.5, itemSlug: 'pocion-mana', minQty: 2, maxQty: 4 },
        { chance: 0.2, itemSlug: 'baston-runico', minQty: 1, maxQty: 1 },
        { chance: 0.1, itemSlug: 'tunica-lino', minQty: 1, maxQty: 1 },
      ],
    },
    {
      slug: 'montana-dragon', name: 'Montaña del Dragón', icon: '🗻', region: 'Drakkar',
      description: 'Una montaña donde un dragón guarda su tesoro.', lore: 'Nadie ha regresado con el tesoro.',
      levelReq: 12, recommendedLevel: 15, difficulty: 5, difficultyLabel: 'Jefe', epReward: 150, goldReward: 500, fameReward: 15,
      levels: [
        { number: 1, locationName: 'Faldas de la Montaña', enemies: [{ id: 7, count: 2, pos: 'front' }], epReward: 40, goldReward: 140 },
        { number: 2, locationName: 'Cueva del Dragón', enemies: [{ id: 9, count: 1, pos: 'front' }, { id: 12, count: 1, pos: 'front' }, { id: 7, count: 1, pos: 'front' }], epReward: 50, goldReward: 170 },
        { number: 3, locationName: 'Guarida del Dragón', enemies: [{ id: 12, count: 1, pos: 'front' }, { id: 11, count: 1, pos: 'front', isBoss: true }], epReward: 60, goldReward: 190 },
      ],
      lootTable: [
        { chance: 0.7, itemSlug: 'pocion-vida', minQty: 3, maxQty: 5 },
        { chance: 0.2, itemSlug: 'anillo-poder', minQty: 1, maxQty: 1 },
        { chance: 0.1, itemSlug: 'cota-malla', minQty: 1, maxQty: 1 },
      ],
    },
  ]
