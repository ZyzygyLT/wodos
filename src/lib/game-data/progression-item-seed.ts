/**
 * Canonical non-starter shop equipment shared by Prisma seeding and combat diagnostics.
 * Class restrictions use slugs so the data remains independent of database IDs.
 */
export const HERO_PROGRESSION_ITEM_SEEDS = [
    { slug: 'mazo-guerra', data: { name: 'Mazo de Guerra', icon: '🔨', category: 'weapon' as const, rarity: 'uncommon' as const, description: 'Mazo pesado de guerra.', stats: { st: 5, atk: 7 }, classReqSlugs: ['guerrero', 'barbaro'], levelReq: 3, price: 150, slot: 'mainHand' as const, twoHanded: true } },
    { slug: 'cota-malla', data: { name: 'Cota de Malla', icon: '🛡️', category: 'armor' as const, rarity: 'uncommon' as const, description: 'Armadura de anillos de acero.', stats: { co: 4, armor: 10 }, levelReq: 3, price: 150, slot: 'chest' as const } },
    { slug: 'collar-huesos', data: { name: 'Collar de Huesos', icon: '📿', category: 'accessory' as const, rarity: 'common' as const, description: 'Collar tribal.', stats: { wi: 2 }, levelReq: 1, price: 30, slot: 'neck' as const } },
    { slug: 'anillo-poder', data: { name: 'Anillo de Poder', icon: '💍', category: 'accessory' as const, rarity: 'rare' as const, description: 'Anillo imbuido de poder.', stats: { in: 4, wi: 2 }, levelReq: 5, price: 300, slot: 'neck' as const } },
    { slug: 'cinturon-cuero', data: { name: 'Cinturón de Cuero', icon: '🔗', category: 'armor' as const, rarity: 'common' as const, description: 'Cinturón resistente.', stats: { co: 1 }, levelReq: 1, price: 20, slot: 'belt' as const } },
    { slug: 'brazales-cuero', data: { name: 'Brazales de Cuero', icon: '🦾', category: 'armor' as const, rarity: 'common' as const, description: 'Protección para los brazos.', stats: { armor: 2 }, levelReq: 1, price: 25, slot: 'arms' as const } },
    { slug: 'yelmo-acero', data: { name: 'Yelmo de Acero', icon: '⛑️', category: 'armor' as const, rarity: 'uncommon' as const, description: 'Casco de acero forjado.', stats: { co: 2, armor: 3 }, levelReq: 3, price: 100, slot: 'head' as const } },
    { slug: 'escudo-roble', data: { name: 'Escudo de Roble', icon: '🛡️', category: 'armor' as const, rarity: 'common' as const, description: 'Escudo de madera de roble.', stats: { co: 3, armor: 5 }, classReqSlugs: ['guerrero', 'paladin'], levelReq: 1, price: 40, slot: 'offHand' as const } },
    { slug: 'pocion-mana', data: { name: 'Poción de Maná', icon: '💜', category: 'consumable' as const, rarity: 'common' as const, description: 'Recupera 30 MP.', stats: { mana: 30 }, levelReq: 1, price: 30 } },
] as const
