/**
 * Canonical character creation data shared by Prisma seeding and combat diagnostics.
 * Keep class/race attributes here so tests never maintain a second, drifting copy.
 */
export const HERO_CLASS_SEEDS = [
  { name: 'Guerrero', slug: 'guerrero', icon: '⚔️', role: 'tank', position: 'front', difficulty: 'beginner', description: 'Especialista en combate cuerpo a cuerpo. Alta defensa y resistencia.', baseAttrs: { st: 12, co: 10, dx: 6, ag: 4, in: 3, wi: 3, ch: 3, pe: 4 }, primaryAttr: 'st', secondaryAttr: 'co' },
  { name: 'Mago', slug: 'mago', icon: '🔮', role: 'dps', position: 'rear', difficulty: 'intermediate', description: 'Maestro de las artes arcanas. Alto daño mágico pero poca defensa.', baseAttrs: { st: 2, co: 4, dx: 4, ag: 3, in: 12, wi: 8, ch: 3, pe: 5 }, primaryAttr: 'in', secondaryAttr: 'wi' },
  { name: 'Arquero', slug: 'arquero', icon: '🏹', role: 'dps', position: 'rear', difficulty: 'beginner', description: 'Atacante a distancia con gran precisión y agilidad.', baseAttrs: { st: 4, co: 5, dx: 10, ag: 8, in: 3, wi: 3, ch: 3, pe: 6 }, primaryAttr: 'dx', secondaryAttr: 'ag' },
  { name: 'Paladín', slug: 'paladin', icon: '🛡️', role: 'tank', position: 'front', difficulty: 'intermediate', description: 'Caballero sagrado que protege a sus aliados con fe y acero.', baseAttrs: { st: 10, co: 8, dx: 5, ag: 3, in: 4, wi: 8, ch: 6, pe: 4 }, primaryAttr: 'st', secondaryAttr: 'wi' },
  { name: 'Asesino', slug: 'asesino', icon: '🗡️', role: 'dps', position: 'center', difficulty: 'advanced', description: 'Luchador sigiloso que ataca desde las sombras con golpes críticos.', baseAttrs: { st: 4, co: 4, dx: 10, ag: 10, in: 3, wi: 2, ch: 4, pe: 6 }, primaryAttr: 'ag', secondaryAttr: 'dx' },
  { name: 'Clérigo', slug: 'clerigo', icon: '✨', role: 'healer', position: 'rear', difficulty: 'intermediate', description: 'Sanador divino que restaura la vida y purifica males.', baseAttrs: { st: 4, co: 6, dx: 4, ag: 3, in: 6, wi: 10, ch: 8, pe: 4 }, primaryAttr: 'wi', secondaryAttr: 'in' },
  { name: 'Bárbaro', slug: 'barbaro', icon: '🪓', role: 'dps', position: 'front', difficulty: 'beginner', description: 'Guerrero furioso que canaliza su ira en combate.', baseAttrs: { st: 12, co: 10, dx: 5, ag: 5, in: 2, wi: 2, ch: 3, pe: 3 }, primaryAttr: 'st', secondaryAttr: 'co' },
  { name: 'Druida', slug: 'druida', icon: '🌿', role: 'hybrid', position: 'center', difficulty: 'advanced', description: 'Guardián de la naturaleza con poder curativo y ofensivo.', baseAttrs: { st: 4, co: 6, dx: 5, ag: 4, in: 8, wi: 8, ch: 4, pe: 6 }, primaryAttr: 'wi', secondaryAttr: 'in' },
] as const

export const HERO_RACE_SEEDS = [
  { name: 'Humano', slug: 'humano', icon: '🧑', flavor: 'Versátil y adaptable', lore: 'La raza más diversa de Ironhold.', attrMods: { st: 1, co: 1, dx: 1, ag: 1, in: 1, wi: 1, ch: 1, pe: 1 }, racialTraits: [{ name: 'Versatilidad', desc: 'Facilidad para adaptarse a distintos estilos de vida y combate.' }], bestForClasses: [1, 2, 3] },
  { name: 'Elfo', slug: 'elfo', icon: '🧝', flavor: 'Ágil y sabio', lore: 'Habitantes de los bosques ancestrales.', attrMods: { st: -1, co: 0, dx: 2, ag: 2, in: 1, wi: 1, ch: 1, pe: 2 }, racialTraits: [{ name: 'Visión Nocturna', desc: 'Percibe con claridad en la penumbra de bosques y cavernas.' }], bestForClasses: [2, 3, 5] },
  { name: 'Enano', slug: 'enano', icon: '⛏️', flavor: 'Robusto y tenaz', lore: 'Maestros de la forja y la piedra.', attrMods: { st: 2, co: 2, dx: 0, ag: -1, in: 0, wi: 1, ch: -1, pe: 1 }, racialTraits: [{ name: 'Resistencia Enana', desc: 'Acostumbrado a soportar jornadas duras y condiciones extremas.' }], bestForClasses: [1, 4, 7] },
  { name: 'Orco', slug: 'orco', icon: '👹', flavor: 'Feroz y fuerte', lore: 'Guerreros nómadas de las tierras yermas.', attrMods: { st: 3, co: 2, dx: 0, ag: 0, in: -2, wi: -1, ch: -2, pe: 0 }, racialTraits: [{ name: 'Furia Orca', desc: 'Su cultura valora la determinación y la ferocidad en combate.' }], bestForClasses: [1, 7] },
  { name: 'Gnomo', slug: 'gnomo', icon: '🧙', flavor: 'Ingenioso y astuto', lore: 'Inventores y magos por naturaleza.', attrMods: { st: -2, co: 1, dx: 1, ag: 1, in: 2, wi: 0, ch: 0, pe: 1 }, racialTraits: [{ name: 'Mente Aguda', desc: 'Ingenio y curiosidad que impulsan a descubrir soluciones inesperadas.' }], bestForClasses: [2, 6, 8] },
  { name: 'Mediano', slug: 'mediano', icon: '🍀', flavor: 'Afortunado y resistente', lore: 'Pequeños pero de gran corazón.', attrMods: { st: -2, co: 1, dx: 2, ag: 1, in: 0, wi: 1, ch: 1, pe: 0 }, racialTraits: [{ name: 'Suerte Mediana', desc: 'Fama de encontrar una salida favorable incluso en situaciones difíciles.' }], bestForClasses: [3, 5, 6] },
  { name: 'Semielfo', slug: 'semielfo', icon: '🧝‍♂️', flavor: 'Carismático y versátil', lore: 'Puente entre dos mundos.', attrMods: { st: 0, co: 0, dx: 1, ag: 1, in: 1, wi: 0, ch: 2, pe: 1 }, racialTraits: [{ name: 'Diplomático', desc: 'Facilidad para tender puentes entre culturas y comunidades.' }], bestForClasses: [4, 6, 8] },
  { name: 'Tiefling', slug: 'tiefling', icon: '😈', flavor: 'Sombrío y poderoso', lore: 'Descendientes de antiguos pactos infernales.', attrMods: { st: 0, co: 0, dx: 0, ag: 1, in: 2, wi: 1, ch: 2, pe: -1 }, racialTraits: [{ name: 'Resistencia Infernal', desc: 'Su linaje conserva las huellas de antiguos pactos infernales.' }], bestForClasses: [2, 5, 8] },
]

/** Equipment and generic skills granted by createHero for a new level-one character. */
export const HERO_STARTER_LOADOUTS = {
  guerrero: { weaponSlug: 'espada-hierro', armorSlug: 'armadura-cuero' },
  mago: { weaponSlug: 'baston-runico', armorSlug: 'tunica-lino' },
  arquero: { weaponSlug: 'arco-corto', armorSlug: 'armadura-cuero' },
  paladin: { weaponSlug: 'espada-hierro', armorSlug: 'armadura-cuero' },
  asesino: { weaponSlug: 'daga-acero', armorSlug: 'armadura-cuero' },
  clerigo: { weaponSlug: 'daga-acero', armorSlug: 'tunica-lino' },
  barbaro: { weaponSlug: 'espada-hierro', armorSlug: 'armadura-cuero' },
  druida: { weaponSlug: 'baston-runico', armorSlug: 'tunica-lino' },
} as const satisfies Record<
  (typeof HERO_CLASS_SEEDS)[number]['slug'],
  { weaponSlug: string; armorSlug: string }
>

export const HERO_STARTER_GENERIC_SKILL_SLUGS = ['organization', 'tomar-pocion'] as const
