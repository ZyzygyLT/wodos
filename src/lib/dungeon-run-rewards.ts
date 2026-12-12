import { splitIntegerReward } from "@/lib/reward-distribution"

export interface IndividualDungeonRewards {
  epGained: number
  goldGained: number
  fameGained: number
}

interface RewardRun {
  heroId: string | null
  groupId?: string | null
  epGained: number | null
  goldGained: number | null
  fameGained: number | null
  participants?: Array<{ heroId: string }>
  postProcessing?: { payload: unknown } | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function getSafeTotal(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null
}

/**
 * Reconstructs the exact settled share from the durable post-processing payload.
 * The order is the same heroesFinalState order used by persistRunResult.
 */
export function getIndividualDungeonRewards(
  run: RewardRun,
  heroId: string,
): IndividualDungeonRewards | null {
  const payload = run.postProcessing?.payload
  const payloadRecord = isRecord(payload) ? payload : null
  const result = payloadRecord && isRecord(payloadRecord.result) ? payloadRecord.result : null
  const finalStates = Array.isArray(result?.heroesFinalState) ? result.heroesFinalState : []
  const participantIds = finalStates.map(state =>
    isRecord(state) && typeof state.id === "string" ? state.id : null
  )
  const index = participantIds.indexOf(heroId)

  if (index >= 0 && participantIds.length > 0) {
    if (Array.isArray(payloadRecord?.rewardShares)) {
      const share = payloadRecord.rewardShares[index]
      if (!isRecord(share) || share.heroId !== heroId) return null
      const epGained = getSafeTotal(share.epGained)
      const goldGained = getSafeTotal(share.goldGained)
      const fameGained = getSafeTotal(share.fameGained)
      if (epGained === null || goldGained === null || fameGained === null) return null
      return { epGained, goldGained, fameGained }
    }

    // Compatibility for outbox records created before individual shares were persisted.
    const ep = getSafeTotal(result?.epGained)
    const gold = getSafeTotal(result?.goldGained)
    const fame = getSafeTotal(result?.fameGained)
    if (ep === null || gold === null || fame === null) return null
    return {
      epGained: splitIntegerReward(ep, participantIds.length)[index],
      goldGained: splitIntegerReward(gold, participantIds.length)[index],
      fameGained: splitIntegerReward(fame, participantIds.length)[index],
    }
  }

  // Older solo runs have no durable payload, but their stored totals are already
  // the hero's own rewards. Never attribute a legacy group total to one member.
  const participantCount = run.participants?.length ?? 0
  if (run.heroId === heroId && !run.groupId && participantCount <= 1) {
    const ep = getSafeTotal(run.epGained)
    const gold = getSafeTotal(run.goldGained)
    const fame = getSafeTotal(run.fameGained)
    if (ep === null || gold === null || fame === null) return null
    return { epGained: ep, goldGained: gold, fameGained: fame }
  }

  return null
}

export function getParticipantDungeonRewards(
  run: RewardRun,
): Array<{ heroId: string; rewards: IndividualDungeonRewards | null }> {
  return (run.participants ?? []).map(participant => ({
    heroId: participant.heroId,
    rewards: getIndividualDungeonRewards(run, participant.heroId),
  }))
}
