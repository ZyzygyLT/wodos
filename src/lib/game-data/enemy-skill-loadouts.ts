/**
 * Canonical enemy skill loadouts, keyed by the enemy's seeded identity rather
 * than its database-generated numeric ID.
 *
 * Offensive skills are class-independent enemy abilities. Defensive skills
 * intentionally reuse the corresponding class passive, resolved by class ID
 * in the seed. Unspecified defenses retain the legacy position-based default.
 */
type EnemySkillLoadoutConfig = {
  offensiveSkillSlugs: readonly string[]
  defensiveSkillSlugs?: readonly string[]
  hasInitiativeSkill?: boolean
}

export const ENEMY_SKILL_LOADOUTS: Record<string, EnemySkillLoadoutConfig> = {
  'Lobo Hambriento': { offensiveSkillSlugs: ['garras-afiladas'], hasInitiativeSkill: true },
  'Oso Menor': { offensiveSkillSlugs: ['mordisco'] },
  'Murciélago Gigante': { offensiveSkillSlugs: ['ala-vengativa'], hasInitiativeSkill: true },
  'Escorpión de Arena': { offensiveSkillSlugs: [], defensiveSkillSlugs: ['esquivar'] },
  'Esqueleto Guerrero': { offensiveSkillSlugs: ['tajo-oseo'], defensiveSkillSlugs: ['bloquear'] },
  'Espectro Menor': { offensiveSkillSlugs: ['toque-espectral'], defensiveSkillSlugs: ['escudo-magico'] },
  'Troll del Pantano': { offensiveSkillSlugs: ['mordisco'], defensiveSkillSlugs: ['resistir'] },
  'Araña Sombría': { offensiveSkillSlugs: ['escupir-veneno'], defensiveSkillSlugs: ['esquivar'], hasInitiativeSkill: true },
  'Gólem de Piedra': { offensiveSkillSlugs: [], defensiveSkillSlugs: ['bloquear', 'resistir'] },
  'Nigromante': { offensiveSkillSlugs: ['toque-espectral'], defensiveSkillSlugs: ['escudo-magico', 'bendicion'] },
  'Dragón Joven': { offensiveSkillSlugs: ['aliento-dragon'], defensiveSkillSlugs: ['resistir', 'interponer'] },
  'Caballero Oscuro': { offensiveSkillSlugs: ['toque-espectral'], defensiveSkillSlugs: ['bloquear', 'interponer'] },
  'Elemental de Hielo': { offensiveSkillSlugs: [] },
  'Trampa de Pinchos': { offensiveSkillSlugs: [] },
  'Trampa de Fuego': { offensiveSkillSlugs: [] },
  'Trampa de Veneno': { offensiveSkillSlugs: [] },
}

export const ENEMY_DEFENSE_SKILL_CLASS: Record<string, string> = {
  bloquear: 'guerrero',
  'escudo-magico': 'mago',
  esquivar: 'arquero',
  interponer: 'paladin',
  bendicion: 'clerigo',
  resistir: 'barbaro',
}

const POSITION_DEFENSE_SKILL: Record<string, string> = {
  front: 'bloquear',
  center: 'esquivar',
  rear: 'escudo-magico',
}

export function getEnemySkillLoadout(enemyName: string, level: number, position: string): {
  offensiveSkillSlugs: string[]
  defensiveSkillSlugs: string[]
  hasInitiativeSkill: boolean
} {
  const config = ENEMY_SKILL_LOADOUTS[enemyName]
  if (!config) throw new Error(`No skill loadout configured for seeded enemy "${enemyName}"`)
  const defensiveSkillSlugs = level < 3
    ? []
    : [...(config.defensiveSkillSlugs ?? [POSITION_DEFENSE_SKILL[position] ?? 'esquivar'])]
  return {
    offensiveSkillSlugs: [...config.offensiveSkillSlugs],
    defensiveSkillSlugs,
    hasInitiativeSkill: config.hasInitiativeSkill ?? false,
  }
}
