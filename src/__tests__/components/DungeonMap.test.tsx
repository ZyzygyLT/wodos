// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import DungeonMap from '@/components/game/DungeonMap'

const mockDungeons = [
  {
    id: 1, slug: 'cueva-aranyas', name: 'Cueva de Arañas', icon: '🕷️',
    description: 'Una cueva oscura', lore: 'Llena de telarañas',
    levelReq: 1, recommendedLevel: 2,
    difficulty: 1, difficultyLabel: 'Fácil', isInstant: true,
    isRegistered: false, nextScheduledTime: null,
    profiles: [{ id: 'p1', name: 'Estándar', position: 'front' }],
  },
  {
    id: 2, slug: 'ruinas-abandonadas', name: 'Ruinas Abandonadas', icon: '🏛️',
    description: 'Antiguas ruinas', lore: 'Guardan secretos',
    levelReq: 3, recommendedLevel: 5,
    difficulty: 3, difficultyLabel: 'Media', isInstant: false,
    isRegistered: true, nextScheduledTime: new Date(Date.now() + 3600000).toISOString(),
    profiles: [
      { id: 'p1', name: 'Estándar', position: 'front' },
      { id: 'p2', name: 'Agresivo', position: 'rear' },
    ],
  },
]

beforeEach(() => { cleanup() })

describe('DungeonMap', () => {
  it('renders SVG map', () => {
    const { container } = render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    expect(container.querySelector('svg')).toBeTruthy()
  })

  it('stacks the map and detail panel to avoid horizontal page overflow', () => {
    const { container } = render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )

    const map = container.querySelector('svg')
    const mapViewport = map?.parentElement
    const layout = mapViewport?.parentElement
    const detailPanel = screen.getByRole('heading', { name: 'Cueva de Arañas' }).parentElement

    expect(layout?.className).toContain('flex-col')
    expect(mapViewport?.className).toContain('overflow-auto')
    expect(mapViewport?.className).toContain('min-w-0')
    expect(detailPanel?.className).toContain('w-full')
  })

  it('renders dungeon nodes', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    expect(screen.getAllByText('🕷️').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('🏛️').length).toBeGreaterThanOrEqual(1)
  })

  it('prioritizes an available dungeon required by an active quest on first load', async () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
        questSlugs={new Set(['ruinas-abandonadas'])}
      />
    )

    expect(await screen.findByRole('heading', { name: 'Ruinas Abandonadas' })).toBeTruthy()
  })

  it('does not prioritize a quest dungeon while it is locked', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={1}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
        questSlugs={new Set(['ruinas-abandonadas'])}
      />
    )

    expect(screen.getByRole('heading', { name: 'Cueva de Arañas' })).toBeTruthy()
  })

  it('prioritizes the active expedition over an active quest on first load', () => {
    const activeDungeons = mockDungeons.map(dungeon => ({
      ...dungeon,
      isRegistered: dungeon.id === 2,
      activeRunDungeonId: dungeon.id === 2 ? 2 : null,
    }))
    render(
      <DungeonMap
        dungeons={activeDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
        questSlugs={new Set(['cueva-aranyas'])}
      />
    )

    expect(screen.getByRole('heading', { name: 'Ruinas Abandonadas' })).toBeTruthy()
  })

  it('automatically shows the first available dungeon when the map opens', async () => {
    const lockedDungeon = { ...mockDungeons[1], levelReq: 3, isRegistered: false }
    render(
      <DungeonMap
        dungeons={[lockedDungeon, mockDungeons[0]]}
        heroLevel={1}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )

    expect(await screen.findByRole('heading', { name: 'Cueva de Arañas' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Entrar ahora' })).toBeTruthy()
  })

  it('moves the detail panel to a visible dungeon when a filter hides the current selection', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Seleccionar mazmorra Ruinas Abandonadas' }))
    expect(screen.getByRole('heading', { name: 'Ruinas Abandonadas' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Fácil' }))

    expect(screen.getByRole('heading', { name: 'Cueva de Arañas' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Entrar ahora' })).toBeTruthy()
  })

  it('shows a clear-filters action when no dungeons match the selected filters', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )

    fireEvent.change(screen.getByPlaceholderText('min'), { target: { value: '99' } })

    expect(screen.getByText('No hay mazmorras que coincidan con los filtros seleccionados.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))

    expect(screen.getByRole('heading', { name: 'Cueva de Arañas' })).toBeTruthy()
  })

  it('allows dungeon nodes to be selected with the keyboard', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )

    const node = screen.getByRole('button', { name: 'Seleccionar mazmorra Ruinas Abandonadas' })
    expect(node.getAttribute('tabindex')).toBe('0')
    expect(node.getAttribute('aria-pressed')).toBe('false')
    expect(node.getAttribute('aria-keyshortcuts')).toBe('Enter Space')
    expect(node.querySelector('rect')?.getAttribute('class')).toContain('group-focus-visible:stroke-white')

    fireEvent.keyDown(node, { key: 'Enter' })

    expect(screen.getByRole('heading', { name: 'Ruinas Abandonadas' })).toBeTruthy()
    expect(node.getAttribute('aria-pressed')).toBe('true')
  })

  it('shows detail panel when a dungeon is clicked', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    fireEvent.click(screen.getAllByText('🏛️')[0])
    expect(screen.getByRole('heading', { name: 'Ruinas Abandonadas' })).toBeTruthy()
    expect(screen.getByText('Antiguas ruinas')).toBeTruthy()
  })

  it('shows locked indicator for high-level dungeons', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={1}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    // Ruinas requires level 3, hero is level 1
    const lockIcons = screen.getAllByText('🔒')
    expect(lockIcons.length).toBeGreaterThanOrEqual(1)
  })

  it('shows register button for non-registered dungeons', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    fireEvent.click(screen.getAllByText('🕷️')[0])
    expect(screen.getByText('Entrar ahora')).toBeTruthy()
  })

  it('blocks entry into a different dungeon while the hero is committed elsewhere', () => {
    const activeDungeons = mockDungeons.map(d => ({
      ...d,
      isRegistered: d.id === 2,
      activeRunDungeonId: 2,
      activeRunDungeonName: 'Ruinas Abandonadas',
    }))
    const onRegister = vi.fn()
    render(
      <DungeonMap
        dungeons={activeDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={onRegister}
      />
    )
    fireEvent.click(screen.getAllByText('🕷️')[0])
    expect(screen.getAllByText('Ruinas Abandonadas').length).toBeGreaterThanOrEqual(1)
    const button = screen.getByRole('button', { name: 'Comprometido' })
    expect(button.hasAttribute('disabled')).toBe(true)
    fireEvent.click(button)
    expect(onRegister).not.toHaveBeenCalled()
  })

  it('blocks entry into dungeons above the hero level', () => {
    const onRegister = vi.fn()
    const lockedDungeon = { ...mockDungeons[1], isRegistered: false }
    render(
      <DungeonMap
        dungeons={[mockDungeons[0], lockedDungeon]}
        heroLevel={1}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={onRegister}
      />
    )
    fireEvent.click(screen.getByText('🏛️'))
    expect(screen.getByText('Necesitás alcanzar el nivel 3 para entrar en esta mazmorra.')).toBeTruthy()
    const button = screen.getByRole('button', { name: 'Nivel insuficiente' })
    expect(button.hasAttribute('disabled')).toBe(true)
    fireEvent.click(button)
    expect(onRegister).not.toHaveBeenCalled()
  })

  it('shows registered status for registered dungeons', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    fireEvent.click(screen.getByText('🏛️'))
    expect(screen.getByText('Ya registrado')).toBeTruthy()
  })

  it('disables enter button when hero is dead', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={0}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    fireEvent.click(screen.getAllByText('🕷️')[0])
    const btn = screen.getByText('Entrar ahora')
    expect(btn.hasAttribute('disabled')).toBe(true)
  })

  it('calls onRegister when enter button is clicked', () => {
    const onRegister = vi.fn()
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={onRegister}
      />
    )
    fireEvent.click(screen.getAllByText('🕷️')[0])
    fireEvent.click(screen.getByText('Entrar ahora'))
    expect(onRegister).toHaveBeenCalledWith(1, true, null)
  })

  it('allows choosing individual mode even when groups are available', () => {
    const onRegister = vi.fn()
    const onSelectGroup = vi.fn()
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={onRegister}
        groups={[{ id: 'group-1', name: 'Grupo de prueba', members: [] }]}
        selectedGroupId="group-1"
        onSelectGroup={onSelectGroup}
      />
    )
    fireEvent.click(screen.getAllByText('🕷️')[0])
    fireEvent.click(screen.getByText(/Grupo de prueba/))
    fireEvent.click(screen.getByText('👤 Modo individual'))
    expect(onSelectGroup).toHaveBeenCalledWith(undefined)
  })

  it('shows profile selector', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    fireEvent.click(screen.getByText('🏛️'))
    fireEvent.click(screen.getByText(/Estándar/))
    expect(screen.getByText('Agresivo')).toBeTruthy()
  })

  it('calls onSelectProfile when a profile is chosen', () => {
    const onSelectProfile = vi.fn()
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={onSelectProfile}
        onRegister={vi.fn()}
      />
    )
    fireEvent.click(screen.getByText('🏛️'))
    fireEvent.click(screen.getByText(/Estándar/))
    fireEvent.click(screen.getByText('Agresivo'))
    expect(onSelectProfile).toHaveBeenCalledWith(2, 'p2')
  })

  it('shows scheduled time for non-instant dungeons', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    fireEvent.click(screen.getByText('🏛️'))
    expect(screen.getByText('Programado')).toBeTruthy()
  })

  it('renders region labels', () => {
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    expect(screen.getByText('Valdheim')).toBeTruthy()
  })

  it('renders path lines between dungeons', () => {
    const { container } = render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={vi.fn()}
      />
    )
    const lines = container.querySelectorAll('line')
    expect(lines.length).toBeGreaterThan(0)
  })
  it('keeps entry disabled until registration finishes and ignores repeated clicks', async () => {
    let finishRegistration!: () => void
    const onRegister = vi.fn(() => new Promise<void>(resolve => {
      finishRegistration = resolve
    }))
    render(
      <DungeonMap
        dungeons={mockDungeons}
        heroLevel={5}
        heroHp={100}
        selectedProfiles={{}}
        onSelectProfile={vi.fn()}
        onRegister={onRegister}
      />
    )
    fireEvent.click(screen.getAllByText('🕷️')[0])
    const button = screen.getByRole('button', { name: 'Entrar ahora' })

    fireEvent.click(button)

    expect(onRegister).toHaveBeenCalledTimes(1)
    expect(button.hasAttribute('disabled')).toBe(true)
    expect(button.textContent).toBe('...')

    fireEvent.click(button)
    expect(onRegister).toHaveBeenCalledTimes(1)

    finishRegistration()
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
    expect(button.textContent).toBe('Entrar ahora')
  })

})
