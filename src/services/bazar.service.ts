import db from '@/lib/db'
import { getActiveHeroByUserId } from '@/lib/hero-utils'
import { trackItemListed } from '@/lib/analytics/events'
import type { ListingType } from '@/generated/prisma'

export interface ListItemResult {
  id: string
  sellerId: string
  heroItemId: string
  itemId: number
  listingType: ListingType
  price: number
  expiresAt: Date
}

export async function listItem(
  userId: string,
  params: { heroItemId: string; price: number; listingType: ListingType; expiresInHours?: number }
): Promise<{ ok: boolean; error?: string; status?: number; data?: ListItemResult }> {
  const hero = await getActiveHeroByUserId(userId, { select: { id: true } })
  if (!hero) return { ok: false, error: 'No tenés un héroe', status: 404 }

  const expiresAt = new Date(Date.now() + (params.expiresInHours ?? 72) * 3600000)
  const listingType = params.listingType

  try {
    const result = await db.$transaction(async tx => {
      // Match expedition registration's hero-first lock order. This serializes
      // listing against both scheduled snapshots and consumable use.
      await tx.$queryRaw`SELECT "id" FROM "heroes" WHERE "id" = ${hero.id} FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM hero_items WHERE id = ${params.heroItemId} FOR UPDATE`

      const heroItem = await tx.heroItem.findFirst({
        where: { id: params.heroItemId, heroId: hero.id },
        include: { item: true },
      })
      if (!heroItem) throw new Error('ITEM_NOT_FOUND')
      if (heroItem.equipped) throw new Error('ITEM_EQUIPPED')

      // A scheduled expedition freezes the consumables available to combat.
      // Do not let a player publish one after registration.
      if (heroItem.item.category === 'consumable') {
        const activeRun = await tx.dungeonRun.findFirst({
          where: {
            status: { in: ['registered', 'running'] },
            OR: [
              { heroId: hero.id },
              { participants: { some: { heroId: hero.id } } },
            ],
          },
          select: { id: true },
        })
        if (activeRun) throw new Error('CONSUMABLE_EXPEDITION_ACTIVE')
      }

      const existing = await tx.bazarListing.findUnique({
        where: { heroItemId: heroItem.id },
      })
      if (existing?.status === 'active') throw new Error('ALREADY_LISTED')

      const listingData = {
        sellerId: hero.id,
        itemId: heroItem.itemId,
        listingType,
        price: params.price,
        startPrice: listingType === 'auction' ? params.price : null,
        buyNowPrice: listingType === 'auction' ? Math.round(params.price * 1.5) : null,
        expiresAt,
        status: 'active' as const,
        cycle: existing ? existing.cycle + 1 : 1,
      }

      const listing = existing
        ? await tx.bazarListing.update({
            where: { id: existing.id },
            data: listingData,
          })
        : await tx.bazarListing.create({
            data: { ...listingData, heroItemId: heroItem.id },
          })

      return { listing, itemName: heroItem.item.name }
    })

    trackItemListed(userId, {
      itemName: result.itemName,
      price: params.price,
      type: listingType,
    })

    return { ok: true, data: result.listing }
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (code === 'ITEM_NOT_FOUND') return { ok: false, error: 'Item no encontrado', status: 404 }
    if (code === 'ITEM_EQUIPPED') return { ok: false, error: 'Deequipá el item antes de venderlo', status: 400 }
    if (code === 'ALREADY_LISTED') return { ok: false, error: 'Este item ya está en venta', status: 400 }
    if (code === 'CONSUMABLE_EXPEDITION_ACTIVE') {
      return { ok: false, error: 'No podés publicar consumibles mientras participás en una expedición activa.', status: 409 }
    }
    throw error
  }
}
