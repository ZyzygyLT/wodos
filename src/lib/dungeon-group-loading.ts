export interface DungeonGroupSummary {
  id: string
  name: string
  members?: { heroId: string; name?: string }[]
  groupMembers?: { heroId: string; name?: string }[]
}

interface ClanResponse {
  groups?: DungeonGroupSummary[]
  upgrades?: { upgradeId: string; tier: number }[]
}

export async function fetchDungeonGroupData(fetcher: typeof fetch = fetch): Promise<{
  clanGroups: DungeonGroupSummary[]
  independentGroups: DungeonGroupSummary[]
  clanUpgrades: { upgradeId: string; tier: number }[] | undefined
}> {
  const [clanResponse, groupsResponse] = await Promise.all([
    fetcher("/api/clan"),
    fetcher("/api/groups"),
  ])

  if (!clanResponse.ok || !groupsResponse.ok) {
    throw new Error("No se pudieron cargar los grupos")
  }

  const [clanData, groupsData]: [ClanResponse | null, unknown] = await Promise.all([
    clanResponse.json(),
    groupsResponse.json(),
  ])

  if (!Array.isArray(groupsData)) {
    throw new Error("La respuesta de grupos no es válida")
  }
  if (clanData !== null && (!clanData || !Array.isArray(clanData.groups))) {
    throw new Error("La respuesta del clan no es válida")
  }

  return {
    clanGroups: clanData?.groups ?? [],
    independentGroups: groupsData as DungeonGroupSummary[],
    clanUpgrades: clanData?.upgrades,
  }
}

export function getHeroDungeonGroups(groups: DungeonGroupSummary[], heroId: string): DungeonGroupSummary[] {
  return groups.filter(group =>
    group.members?.some(member => member.heroId === heroId) ||
    group.groupMembers?.some(member => member.heroId === heroId)
  )
}
