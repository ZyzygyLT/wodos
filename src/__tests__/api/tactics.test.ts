import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'

const { authMock, activeHeroMock, findFirstMock, updateMock, createMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  activeHeroMock: vi.fn(),
  findFirstMock: vi.fn(),
  updateMock: vi.fn(),
  createMock: vi.fn(),
}))

vi.mock('@/auth', () => ({ auth: authMock }))
vi.mock('@/lib/hero-utils', () => ({ getActiveHeroByUserId: activeHeroMock }))
vi.mock('@/lib/db', () => ({
  default: { combatProfile: { findFirst: findFirstMock, update: updateMock, create: createMock } },
}))

import { PUT } from '@/app/api/tactics/route'

describe('PUT /api/tactics initiative skill', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.mockResolvedValue({ user: { id: 'user-1' } })
    activeHeroMock.mockResolvedValue({
      id: 'hero-1',
      skills: [{ skillId: 77, skill: { id: 77, slug: 'organization', type: 'passive', effect: 'speed_up', timing: 'passive' } }],
      items: [],
    })
    findFirstMock.mockResolvedValue({ id: 'profile-1' })
    updateMock.mockImplementation(async ({ data }) => ({ id: 'profile-1', ...data }))
    createMock.mockImplementation(async ({ data }) => ({ id: 'profile-new', ...data }))
  })

  it('rejects initiative passives the active hero has not unlocked', async () => {
    const response = await PUT(new Request('http://localhost/api/tactics', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initiativeSkill: 'shadow-step' }),
    }) as NextRequest)

    expect(response.status).toBe(400)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it('persists an owned passive initiative skill on the selected profile', async () => {
    const response = await PUT(new Request('http://localhost/api/tactics', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initiativeSkill: 'organization' }),
    }) as NextRequest)

    expect(response.status).toBe(200)
    expect(updateMock).toHaveBeenCalledWith({ where: { id: 'profile-1' }, data: { initiativeSkill: 'organization' } })
  })
})


describe('PUT /api/tactics default combat skill', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.mockResolvedValue({ user: { id: 'user-1' } })
    activeHeroMock.mockResolvedValue({
      id: 'hero-1',
      skills: [
        { skillId: 77, skill: { id: 77, type: 'passive', effect: 'speed_up', manaCost: 0 } },
        { skillId: 12, skill: { id: 12, type: 'active', effect: 'attack', manaCost: 6 } },
      ],
      items: [],
    })
    findFirstMock.mockResolvedValue(null)
    createMock.mockImplementation(async ({ data }) => ({ id: 'profile-new', ...data }))
  })

  it('chooses an unlocked attack instead of the first passive skill when creating defaults', async () => {
    const response = await PUT(new Request('http://localhost/api/tactics', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }) as NextRequest)

    expect(response.status).toBe(200)
    const created = createMock.mock.calls[0][0]
    expect(created.data.roundRules).toHaveLength(2)
    expect(created.data.roundRules.map((rule: { action: { skillId: number } }) => rule.action.skillId))
      .toEqual([12, 12])
  })
})


describe('PUT /api/tactics consumable availability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMock.mockResolvedValue({ user: { id: 'user-1' } })
    activeHeroMock.mockResolvedValue({
      id: 'hero-1',
      skills: [],
      items: [{
        item: { id: 12, category: 'consumable' },
        bazarListing: { status: 'active' },
      }],
    })
  })

  it('rejects consumables that are currently listed on the bazar', async () => {
    const response = await PUT(new Request('http://localhost/api/tactics', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roundRules: [{
          priority: 1,
          condition: { type: 'always' },
          action: { itemId: 12, targetPos: 'auto', targetType: 'self' },
        }],
      }),
    }) as NextRequest)

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('no es un consumible disponible') })
    expect(updateMock).not.toHaveBeenCalled()
    expect(createMock).not.toHaveBeenCalled()
  })
})
