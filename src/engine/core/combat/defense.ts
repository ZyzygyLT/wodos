export interface CombatSkillFormula {
  readonly attrCoeffs?: Readonly<Record<string, number>>
  readonly skillRankCoeff?: number
  readonly diceSides?: number
  readonly diceCount?: number
  readonly flatBonus?: number
}

export interface DefenseSkill {
  readonly skillId?: number
  readonly rank?: number
  readonly formula?: CombatSkillFormula | null
  readonly skill?: {
    readonly id?: number
    readonly formula?: CombatSkillFormula | null
  } | null
}

export interface DefenseProfile {
  readonly defenseSkills?: Readonly<Record<string, number | null>> | null
}

export interface DefenseCalculationInput {
  readonly attributes: Readonly<Record<string, number>>
  readonly baseAttributes?: Readonly<Record<string, number>>
  readonly profile?: DefenseProfile | null
  readonly skills?: readonly DefenseSkill[]
  readonly categories?: readonly string[]
}

export interface DefenseCalculationResult {
  readonly values: Readonly<Record<string, number>>
  readonly breakdown: Readonly<Record<string, readonly string[]>>
}

/** Selects the primary attribute for the kind of defense being resolved. */
export function getDefenseBaseValue(attributes: Readonly<Record<string, number>>, category: string): number {
  const attribute = category === 'ranged'
    ? 'ag'
    : category === 'magic'
      ? 'wi'
      : 'dx'
  // Some adapters materialize absent attributes as zero. Treat those as
  // unavailable so a hero with no AG/WI value falls back to their DX baseline.
  const categoryValue = attributes[attribute]
  const value = categoryValue !== undefined && categoryValue > 0
    ? categoryValue
    : attributes.dx > 0
      ? attributes.dx
      : 5
  return Math.max(1, Math.round(value * 2))
}

/** Maps a generic class defense passive to the reaction supported by the damage resolver. */
export function getDefenseReaction(effect: string | undefined, skillSlug: string | undefined): string | undefined {
  if (effect !== 'defense') return effect
  switch (skillSlug) {
    case 'bloquear':
    case 'resistir':
    case 'piel-corteza':
      return 'block'
    case 'esquivar':
    case 'esquivar-sombras':
      return 'dodge'
    case 'escudo-magico':
    case 'bendicion':
      return 'barrier'
    case 'interponer':
      return 'interpose'
    // Interponerse redirects eligible melee attacks instead of reducing damage.
    default:
      return undefined
  }
}

/** Pure expected defense calculation; combat-only random dice modifiers are applied during attack resolution. */
export function calculateDefense(input: DefenseCalculationInput): DefenseCalculationResult {
  const categories = input.categories ?? ['melee', 'ranged', 'magic']
  const defenseSkills = input.profile?.defenseSkills ?? {}
  const values: Record<string, number> = {}
  const breakdown: Record<string, string[]> = {}

  for (const category of categories) {
    const skillId = defenseSkills[category]
    const heroSkill = skillId
      ? input.skills?.find(skill => skill.skillId === skillId || skill.skill?.id === skillId)
      : undefined
    const formula = heroSkill?.skill?.formula ?? heroSkill?.formula
    const lines: string[] = []

    if (heroSkill && formula) {
      for (const [attribute, coefficient] of Object.entries(formula.attrCoeffs ?? {})) {
        const value = input.attributes[attribute] ?? 0
        const baseValue = input.baseAttributes?.[attribute] ?? 0
        const equipmentValue = value - baseValue
        lines.push(`${attribute}=${baseValue}${equipmentValue > 0 ? '+' + equipmentValue + '(eq)' : ''} × ${coefficient} = ${Math.round(value * coefficient)}`)
      }
      const rank = heroSkill.rank ?? 1
      const rankTerm = (formula.skillRankCoeff ?? 0) * rank
      if (rankTerm > 0) lines.push(`rango × ${formula.skillRankCoeff} = ${rankTerm}`)
      const flat = formula.flatBonus ?? 0
      if (flat > 0) lines.push(`base +${flat}`)

      let base = flat
      for (const [attribute, coefficient] of Object.entries(formula.attrCoeffs ?? {})) {
        base += (input.attributes[attribute] ?? 0) * coefficient
      }
      base += rankTerm
      // The combat runner applies a centered random dice multiplier when the attack is resolved.
      // The profile exposes the neutral (average-roll) base instead of rolling dice at page load.
      values[category] = Math.max(1, Math.round(Math.max(0, base)))
    } else {
      const attribute = category === 'ranged' ? 'ag' : category === 'magic' ? 'wi' : 'dx'
      const fallback = getDefenseBaseValue(input.attributes, category)
      const displayedAttribute = input.attributes[attribute] !== undefined && input.attributes[attribute] > 0
        ? input.attributes[attribute]
        : input.attributes.dx ?? 5
      lines.push(`${attribute}=${displayedAttribute} × 2 = ${fallback}`)
      values[category] = fallback
    }

    breakdown[category] = lines
  }

  return { values, breakdown }
}
