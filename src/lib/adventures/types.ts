export interface AdventureStepEnemy {
  name: string
  icon: string
  hp: number
  mp: number
  atk: number
  def: number
  dx: number
  ag: number
  /** Optional explicit perception; otherwise derived from DX and AGI for combat initiative. */
  pe?: number
  level: number
  position?: string
  damageType?: string
}

export interface AdventureChoice {
  text: string
  nextStep: number
  flavor?: string
  skillCheck?: { attr: string; dc: number; passStep: number; failStep: number }
  costs?: { hp?: number; mp?: number }
  nextStepName?: string | null
  nextStepDescription?: string | null
  passStepName?: string | null
  passStepDescription?: string | null
  failStepName?: string | null
  failStepDescription?: string | null
  rewards?: StepRewards
}

export interface StepRewards {
  gold?: number
  ep?: number
  fame?: number
  items?: Array<{ itemId: number; qty: number }>
  materials?: Array<{ materialId: number; qty: number }>
}

export interface AdventureStep {
  type: 'narrative' | 'choice' | 'combat' | 'reward'
  name: string
  description: string
  /** Ends this route after the step is resolved, even when later branches exist. */
  endsAdventure?: boolean
  image?: string
  enemies?: AdventureStepEnemy[]
  choices?: AdventureChoice[]
  rewards?: StepRewards
}

export interface AdventureRewardTable {
  goldMin: number
  goldMax: number
  ep: number
  fame: number
  items?: Array<{ itemId: number; chance: number; qty: number }>
  materials?: Array<{ materialId: number; chance: number; qty: number }>
}

import type { RunResult } from '@/lib/combat-engine/dungeon-runner'

export interface CombatStepResult {
  type: 'combat'
  victory: boolean
  enemiesDefeated: number
  totalEnemies: number
  heroHpLost: number
  heroMpLost: number
  heroHpRemaining: number
  heroMpRemaining: number
  log: string[]
  replay?: Pick<RunResult, 'victory' | 'totalRounds' | 'epGained' | 'goldGained' | 'levelReports'>
}

export interface NarrativeStepResult {
  type: 'narrative'
  description: string
}

export interface ChoiceStepResult {
  type: 'choice'
  chosenIndex: number
  chosen: string
  nextStep: number
  nextStepName?: string | null
  nextStepDescription?: string | null
  flavor?: string
  skillCheck?: { attr: string; dc: number; value: number; passed: boolean }
  costs?: { hp: number; mp: number }
  rewards?: StepRewards
}

export interface RewardStepResult {
  type: 'reward'
  rewards: StepRewards
  /** Item rewards were added to inventory when this step was resolved. */
  itemsGranted?: boolean
}

export type StepResult = (CombatStepResult | NarrativeStepResult | ChoiceStepResult | RewardStepResult) & { stepName?: string }

export type StepAction = 'continue' | 'choose' | 'fight' | 'claim'

export const ENERGY_RECHARGE_INTERVAL_MINUTES = 5
export const ENERGY_PER_RECHARGE = 1
export const ENERGY_RECHARGE_COST_GOLD = 50
export const ENERGY_RECHARGE_AMOUNT_GOLD = 20
