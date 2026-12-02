/**
 * Canonical starter inventory shared by Prisma seeding and combat diagnostics.
 * Class restrictions use slugs so this data stays independent of database IDs.
 */
export const HERO_STARTER_ITEM_SEEDS = [
  { slug: 'espada-hierro', classReqSlugs: ['guerrero', 'paladin', 'barbaro'], data: { name: 'Espada de Hierro', icon: '⚔️', category: 'weapon' as const, rarity: 'common' as const, description: 'Espada estándar de hierro.', stats: { st: 3, atk: 5 }, levelReq: 1, price: 50, slot: 'mainHand' as const, twoHanded: false } },
  { slug: 'arco-corto', classReqSlugs: ['arquero'], data: { name: 'Arco Corto', icon: '🏹', category: 'weapon' as const, rarity: 'common' as const, description: 'Arco ligero de madera.', stats: { dx: 3, atk: 4 }, levelReq: 1, price: 50, slot: 'mainHand' as const, twoHanded: true } },
  { slug: 'baston-runico', classReqSlugs: ['mago', 'druida'], data: { name: 'Bastón Rúnico', icon: '🪄', category: 'weapon' as const, rarity: 'common' as const, description: 'Bastón con runas mágicas.', stats: { in: 4, atk: 4 }, levelReq: 1, price: 60, slot: 'mainHand' as const, twoHanded: true } },
  { slug: 'daga-acero', classReqSlugs: ['asesino', 'clerigo'], data: { name: 'Daga de Acero', icon: '🗡️', category: 'weapon' as const, rarity: 'common' as const, description: 'Daga afilada de acero.', stats: { ag: 3, atk: 3 }, levelReq: 1, price: 45, slot: 'mainHand' as const, twoHanded: false } },
  { slug: 'armadura-cuero', classReqSlugs: [], data: { name: 'Armadura de Cuero', icon: '🧥', category: 'armor' as const, rarity: 'common' as const, description: 'Armadura ligera de cuero.', stats: { co: 2, armor: 5 }, levelReq: 1, price: 40, slot: 'chest' as const } },
  { slug: 'tunica-lino', classReqSlugs: ['mago', 'druida', 'clerigo'], data: { name: 'Túnica de Lino', icon: '👘', category: 'armor' as const, rarity: 'common' as const, description: 'Túnica ligera para magos.', stats: { in: 2, armor: 2 }, levelReq: 1, price: 35, slot: 'chest' as const } },
  { slug: 'pocion-vida', classReqSlugs: [], data: { name: 'Poción de Vida', icon: '🧪', category: 'consumable' as const, rarity: 'common' as const, description: 'Recupera 50 HP.', stats: { heal: 50 }, levelReq: 1, price: 25 } },
] as const
