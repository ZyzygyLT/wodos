import { describe, expect, it, vi } from "vitest"
import { lockAndValidateGroupComposition, snapshotConsumablesStillExist } from "@/services/dungeon-registration.service"
import type { HeroData } from "@/lib/combat-engine/dungeon-runner"

function makeTransaction(options: {
  clanId: string | null
  independentMembers?: string[]
  clanMembers?: string[]
}) {
  const tx = {
    $queryRaw: vi.fn(async () => [{ id: "group-1" }]),
    clanGroup: {
      findUnique: vi.fn(async () => ({ id: "group-1", clanId: options.clanId })),
    },
    groupMember: {
      findMany: vi.fn(async () => (options.independentMembers ?? []).map(heroId => ({ heroId }))),
    },
    clanMember: {
      findMany: vi.fn(async () => (options.clanMembers ?? []).map(heroId => ({ heroId }))),
    },
  }
  return tx
}

describe("lockAndValidateGroupComposition", () => {
  it("locks and validates an independent group's exact roster", async () => {
    const tx = makeTransaction({ clanId: null, independentMembers: ["hero-2", "hero-1"] })

    await expect(lockAndValidateGroupComposition(tx as never, "group-1", ["hero-1", "hero-2"])).resolves.toBe(true)

    expect(tx.$queryRaw).toHaveBeenCalledTimes(3)
    expect(tx.groupMember.findMany).toHaveBeenCalledWith({
      where: { groupId: "group-1" },
      select: { heroId: true },
      orderBy: { heroId: "asc" },
    })
  })

  it("rejects an independent group's changed roster", async () => {
    const tx = makeTransaction({ clanId: null, independentMembers: ["hero-1", "hero-3"] })

    await expect(lockAndValidateGroupComposition(tx as never, "group-1", ["hero-1", "hero-2"])).resolves.toBe(false)

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1)
  })

  it("locks clan membership rows and validates the exact clan-group roster", async () => {
    const tx = makeTransaction({ clanId: "clan-1", clanMembers: ["hero-1", "hero-2"] })

    await expect(lockAndValidateGroupComposition(tx as never, "group-1", ["hero-2", "hero-1"])).resolves.toBe(true)

    expect(tx.$queryRaw).toHaveBeenCalledTimes(4)
    expect(tx.clanMember.findMany).toHaveBeenCalledWith({
      where: { groupId: "group-1" },
      select: { heroId: true },
      orderBy: { heroId: "asc" },
    })
  })

  it("rejects a clan group's changed roster", async () => {
    const tx = makeTransaction({ clanId: "clan-1", clanMembers: ["hero-1"] })

    await expect(lockAndValidateGroupComposition(tx as never, "group-1", ["hero-1", "hero-2"])).resolves.toBe(false)

    expect(tx.$queryRaw).toHaveBeenCalledTimes(2)
  })
})

describe("snapshotConsumablesStillExist", () => {
  const heroesData = [{
    id: "hero-1",
    consumables: [{ heroItemId: "potion-1" }],
  }] as unknown as HeroData[]

  it("rejects a consumable already published in the active bazar", async () => {
    const tx = {
      heroItem: {
        findMany: vi.fn().mockResolvedValue([{ id: "potion-1", heroId: "hero-1" }]),
      },
      bazarListing: {
        findMany: vi.fn().mockResolvedValue([{ heroItemId: "potion-1" }]),
      },
    }

    await expect(snapshotConsumablesStillExist(tx as never, heroesData)).resolves.toBe(false)
    expect(tx.bazarListing.findMany).toHaveBeenCalledWith({
      where: { heroItemId: { in: ["potion-1"] }, status: "active" },
      select: { heroItemId: true },
    })
  })

  it("accepts an existing consumable that is not listed in the bazar", async () => {
    const tx = {
      heroItem: {
        findMany: vi.fn().mockResolvedValue([{ id: "potion-1", heroId: "hero-1" }]),
      },
      bazarListing: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    }

    await expect(snapshotConsumablesStillExist(tx as never, heroesData)).resolves.toBe(true)
    expect(tx.bazarListing.findMany).toHaveBeenCalledOnce()
  })
})
