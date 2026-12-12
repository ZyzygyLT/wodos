import { beforeEach, describe, expect, it, vi } from "vitest"

const { getActiveHeroMock, transactionMock } = vi.hoisted(() => ({
  getActiveHeroMock: vi.fn(),
  transactionMock: vi.fn(),
}))

vi.mock("@/lib/db", () => ({ default: { $transaction: transactionMock } }))
vi.mock("@/lib/hero-utils", () => ({ getActiveHeroByUserId: getActiveHeroMock }))
vi.mock("@/lib/analytics/events", () => ({ trackItemListed: vi.fn() }))

import { listItem } from "@/services/bazar.service"

function createTransactionMock() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    heroItem: {
      findFirst: vi.fn().mockResolvedValue({
        id: "potion-1",
        heroId: "hero-1",
        equipped: false,
        itemId: 12,
        item: { id: 12, name: "Potion", category: "consumable" },
      }),
    },
    dungeonRun: { findFirst: vi.fn().mockResolvedValue({ id: "run-1" }) },
    bazarListing: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: "listing-1" }),
      update: vi.fn(),
    },
  }
}

type TransactionMock = ReturnType<typeof createTransactionMock>

describe("listItem expedition consumable boundary", () => {
  let tx: TransactionMock

  beforeEach(() => {
    vi.clearAllMocks()
    getActiveHeroMock.mockResolvedValue({ id: "hero-1" })
    tx = createTransactionMock()
    transactionMock.mockImplementation(async (callback: (client: TransactionMock) => Promise<unknown>) => callback(tx))
  })

  it("rejects publishing a consumable while the hero has an active expedition", async () => {
    const result = await listItem("user-1", {
      heroItemId: "potion-1",
      price: 100,
      listingType: "fixed",
    })

    expect(result).toEqual({
      ok: false,
      error: "No podés publicar consumibles mientras participás en una expedición activa.",
      status: 409,
    })
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2)
    expect(tx.bazarListing.create).not.toHaveBeenCalled()
  })

  it("allows publishing a consumable when no expedition is active", async () => {
    tx.dungeonRun.findFirst.mockResolvedValue(null)

    const result = await listItem("user-1", {
      heroItemId: "potion-1",
      price: 100,
      listingType: "fixed",
    })

    expect(result.ok).toBe(true)
    expect(tx.bazarListing.create).toHaveBeenCalledOnce()
  })

  it("does not block ordinary equipment listings during an expedition", async () => {
    tx.heroItem.findFirst.mockResolvedValue({
      id: "weapon-1",
      heroId: "hero-1",
      equipped: false,
      itemId: 22,
      item: { id: 22, name: "Sword", category: "weapon" },
    })

    const result = await listItem("user-1", {
      heroItemId: "weapon-1",
      price: 100,
      listingType: "fixed",
    })

    expect(result.ok).toBe(true)
    expect(tx.dungeonRun.findFirst).not.toHaveBeenCalled()
    expect(tx.bazarListing.create).toHaveBeenCalledOnce()
  })
})
