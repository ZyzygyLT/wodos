import { describe, expect, it, vi } from "vitest"
import { fetchDungeonGroupData, getHeroDungeonGroups } from "@/lib/dungeon-group-loading"

function response(ok: boolean, data: unknown) {
  return { ok, json: vi.fn().mockResolvedValue(data) } as unknown as Response
}

describe("fetchDungeonGroupData", () => {
  it("returns empty groups only when both services load successfully", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response(true, null))
      .mockResolvedValueOnce(response(true, []))

    await expect(fetchDungeonGroupData(fetcher)).resolves.toEqual({
      clanGroups: [],
      independentGroups: [],
      clanUpgrades: undefined,
    })
  })

  it("rejects when the clan service fails instead of hiding the error as no clan", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response(false, { error: "server error" }))
      .mockResolvedValueOnce(response(true, []))

    await expect(fetchDungeonGroupData(fetcher)).rejects.toThrow("No se pudieron cargar los grupos")
  })

  it("rejects when the independent-groups service fails instead of treating it as an empty list", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response(true, null))
      .mockResolvedValueOnce(response(false, { error: "server error" }))

    await expect(fetchDungeonGroupData(fetcher)).rejects.toThrow("No se pudieron cargar los grupos")
  })

  it("rejects malformed group responses", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response(true, null))
      .mockResolvedValueOnce(response(true, { groups: [] }))

    await expect(fetchDungeonGroupData(fetcher)).rejects.toThrow("La respuesta de grupos no es válida")
  })
})

describe("getHeroDungeonGroups", () => {
  it("keeps only clan and independent groups that contain the active hero", () => {
    const groups = [
      { id: "clan-own", name: "Clan own", members: [{ heroId: "hero-1" }] },
      { id: "clan-other", name: "Clan other", members: [{ heroId: "hero-2" }] },
      { id: "independent-own", name: "Independent own", groupMembers: [{ heroId: "hero-1" }] },
      { id: "independent-other", name: "Independent other", groupMembers: [{ heroId: "hero-3" }] },
    ]

    expect(getHeroDungeonGroups(groups, "hero-1").map(group => group.id)).toEqual([
      "clan-own",
      "independent-own",
    ])
  })

  it("returns no groups when the hero has no group membership", () => {
    expect(getHeroDungeonGroups([
      { id: "clan-other", name: "Clan other", members: [{ heroId: "hero-2" }] },
    ], "hero-1")).toEqual([])
  })
})
