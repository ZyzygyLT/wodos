"use client"

import { useEffect, useState, useMemo } from "react"
import { useParams, useRouter } from "next/navigation"
import { computeCombatStats, type HeroStats } from "@/lib/combat-report-stats"
import { LevelAccordion, StatsTable } from "@/components/combat"
import { ExpeditionHeader } from "@/components/report"
import type { LevelReport } from "@/lib/combat-engine/dungeon-runner"

interface ParticipantReward {
  heroId: string
  name: string
  rewards: { epGained: number; goldGained: number; fameGained: number } | null
}

interface RunReport {
  id: string; dungeonName: string; status: string
  result: string | null; levelsCleared: number | null
  epGained: number | null; goldGained: number | null; fameGained: number | null
  loot: any; hasOwnedLoot?: boolean; recentLog: string[] | null
  fullReport: any[] | null; levelReports: LevelReport[] | null
  groupRun?: boolean; totalHeroes?: number
  viewerProgression?: { heroId: string; name: string; epGained: number | null; levelUps: NonNullable<RunReport["levelUps"]> } | null
  participants?: { heroId: string; name: string }[]
  participantRewards?: ParticipantReward[]
  levelUps?: Array<{ heroId: string; name: string; levelsGained: number; newLevel: number | null; pointsAwarded: number; effectiveHpMax: number | null; effectiveMpMax: number | null }>
  finalResources?: Array<{
    heroId: string; name: string
    hpCurrent: number; hpMax: number
    mpCurrent: number; mpMax: number
  }>
}

function groupLootByHero(loot: { itemId: number; qty: number; name: string; heroId?: string; heroName?: string }[]) {
  const grouped = new Map<string, {
    heroName: string
    items: Map<number, { itemId: number; qty: number; name: string }>
  }>()

  for (const entry of loot) {
    const heroId = entry.heroId ?? ""
    let heroLoot = grouped.get(heroId)
    if (!heroLoot) {
      heroLoot = { heroName: entry.heroName ?? "—", items: new Map() }
      grouped.set(heroId, heroLoot)
    }

    const existing = heroLoot.items.get(entry.itemId)
    if (existing) existing.qty += entry.qty
    else heroLoot.items.set(entry.itemId, { itemId: entry.itemId, qty: entry.qty, name: entry.name })
  }

  return [...grouped.entries()].map(([heroId, heroLoot]) => ({
    heroId,
    heroName: heroLoot.heroName,
    items: [...heroLoot.items.values()],
  }))
}

export default function DungeonReport() {
  const params = useParams()
  const router = useRouter()
  const [report, setReport] = useState<RunReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reportTab, setReportTab] = useState<"report" | "stats" | "loot">("report")
  const levelReports = report?.levelReports
  const heroStats: HeroStats[] = useMemo(() => levelReports ? computeCombatStats(levelReports) : [], [levelReports])

  useEffect(() => {
    let cancelled = false
    let id = params?.id as string | undefined
    if (!id && globalThis.window !== undefined) {
      const match = /\/dungeon\/report\/([^/]+)/.exec(globalThis.window.location.pathname)
      if (match) id = match[1]
    }
    if (!id) {
      Promise.resolve().then(() => {
        if (cancelled) return
        setError("ID de reporte no encontrado en la URL")
        setLoading(false)
      })
      return () => { cancelled = true }
    }

    fetch(`/api/dungeon/report/${id}`)
      .then(async response => {
        if (response.status === 401) {
          if (!cancelled) router.push("/login")
          return null
        }
        if (!response.ok) {
          const body = await response.json().catch(() => ({}))
          throw new Error(body.error || `Error ${response.status}`)
        }
        return response.json()
      })
      .then(data => {
        if (cancelled || !data) return
        if (data.error) {
          setError(data.error)
          setLoading(false)
          return
        }
        setReport(data)
        setLoading(false)
      })
      .catch(error => {
        if (cancelled) return
        setError(error instanceof Error ? error.message : "Error al cargar el reporte")
        setLoading(false)
      })

    return () => { cancelled = true }
  }, [params?.id, router])

  if (loading) {
    return <div className="min-h-screen bg-gray-950 flex items-center justify-center text-gray-400">Cargando...</div>
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-center max-w-md">
          <p className="text-red-400 mb-2">❌ {error}</p>
          <button onClick={() => router.push("/dashboard")}
            className="mt-4 px-4 py-2 rounded bg-gray-800 hover:bg-gray-700 text-sm transition">
            Volver al dashboard
          </button>
        </div>
      </div>
    )
  }

  if (!report) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="text-center">
          <p className="text-gray-400">Reporte no encontrado</p>
          <button onClick={() => router.push("/dashboard")}
            className="mt-4 px-4 py-2 rounded bg-gray-800 hover:bg-gray-700 text-sm transition">
            Volver al dashboard
          </button>
        </div>
      </div>
    )
  }

  const totalRounds = report.levelReports?.reduce((sum, level) => sum + (level.rounds?.length ?? 0), 0) ?? null
  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-6">
      {report.viewerProgression && ((report.viewerProgression.levelUps.length ?? 0) > 0 || (report.viewerProgression.epGained ?? 0) > 0) && (
        <section aria-label="Progresión del héroe" className="rounded-xl border border-emerald-800/50 bg-emerald-950/20 p-4">
          <h2 className="mb-3 text-sm font-bold text-emerald-300">
            {report.viewerProgression.levelUps.length > 0 ? "¡Progreso de nivel!" : "Tu héroe ha ganado experiencia"}
          </h2>
          {report.viewerProgression.levelUps.length > 0 ? (
            <div className="space-y-2">
              {report.viewerProgression.levelUps.map(levelUp => (
                <div key={levelUp.heroId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-gray-100">{levelUp.name}: nivel {levelUp.newLevel ?? "actualizado"}</span>
                  <span className="text-emerald-200">+{levelUp.pointsAwarded} puntos de atributo{levelUp.levelsGained > 1 ? ` · ${levelUp.levelsGained} niveles` : ""}</span>
                </div>
              ))}
              <p className="pt-1 text-xs text-gray-400">Podés distribuir los puntos desde la pantalla de atributos de tu héroe.</p>
            </div>
          ) : (
            <p className="text-xs text-gray-400">
              Ganaste {report.viewerProgression.epGained} EP. Podés invertir la experiencia disponible para mejorar los atributos de tu héroe.
            </p>
          )}
          <button type="button" onClick={() => router.push("/hero/attrs")}
            className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-600">
            {report.viewerProgression.levelUps.length > 0 ? "Distribuir puntos de atributo →" : "Mejorar atributos →"}
          </button>
        </section>
      )}

      <ExpeditionHeader
        dungeonName={report.dungeonName}
        result={report.result}
        levelsCleared={report.levelsCleared}
        totalRounds={totalRounds}
        epGained={report.epGained}
        goldGained={report.goldGained}
        fameGained={report.fameGained}
        groupRun={report.groupRun}
        totalHeroes={report.totalHeroes}
        participants={report.participants}
      />

      {report.groupRun && report.participantRewards && (
        <section aria-label="Recompensas por integrante" className="rounded-xl border border-gray-800 bg-gray-900/70 p-4">
          <div className="mb-3">
            <h2 className="text-sm font-bold text-gray-200">Recompensas individuales</h2>
            <p className="text-xs text-gray-500">El encabezado muestra el total del grupo; aquí aparece lo recibido por cada héroe.</p>
          </div>
          {report.participantRewards.some(entry => entry.rewards !== null) ? (
            <div className="space-y-2">
              {report.participantRewards.map(entry => (
                <div key={entry.heroId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-800/80 p-3">
                  <span className="text-sm font-semibold text-gray-200">{entry.name}</span>
                  <span className="text-xs text-gray-300">
                    ⭐ +{entry.rewards?.epGained ?? "—"} PE · 💰 +{entry.rewards?.goldGained ?? "—"} oro · 🏅 +{entry.rewards?.fameGained ?? "—"} fama
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-500">El reparto individual no está disponible en este registro antiguo.</p>
          )}
        </section>
      )}

      {report.finalResources && report.finalResources.length > 0 && (
        <section aria-label="Recursos al finalizar la expedición" className="rounded-xl border border-gray-800 bg-gray-900/70 p-4">
          <div className="mb-3">
            <h2 className="text-sm font-bold text-gray-200">Recursos al finalizar la expedición</h2>
            <p className="text-xs text-gray-500">Estado registrado al terminar el último combate, por participante</p>
          </div>
          <div className="space-y-4">
            {report.finalResources.map(participant => {
              const hpPercent = participant.hpMax > 0 ? Math.max(0, Math.min(100, participant.hpCurrent / participant.hpMax * 100)) : 0
              const mpPercent = participant.mpMax > 0 ? Math.max(0, Math.min(100, participant.mpCurrent / participant.mpMax * 100)) : 0
              return (
                <div key={participant.heroId} className="rounded-lg border border-gray-800/80 p-3">
                  <p className="mb-3 text-sm font-semibold text-gray-200">{participant.name}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <div className="mb-1 flex justify-between text-xs">
                        <span className="text-red-300">❤️ Vida</span>
                        <span className="tabular-nums text-gray-300">{participant.hpCurrent} / {participant.hpMax}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-gray-800">
                        <div className="h-full rounded-full bg-red-600" style={{ width: `${hpPercent}%` }} />
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-xs">
                        <span className="text-sky-300">💧 Maná</span>
                        <span className="tabular-nums text-gray-300">{participant.mpCurrent} / {participant.mpMax}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-gray-800">
                        <div className="h-full rounded-full bg-sky-600" style={{ width: `${mpPercent}%` }} />
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <div className="flex border-b border-amber-900/20">
        {[
          { key: "report" as const, label: "📋 Detalles" },
          { key: "stats" as const, label: "📊 Estadísticas" },
          { key: "loot" as const, label: "📦 Botín" },
        ].map(tab => (
          <button key={tab.key} onClick={() => setReportTab(tab.key)}
            className={`flex-1 py-3 text-center text-sm font-medium transition ${reportTab === tab.key ? "text-amber-400 border-b-2 border-amber-500" : "text-gray-600 hover:text-gray-300"}`}>
            {tab.label}
          </button>
        ))}
      </div>

      {reportTab === "report" && (
        <>
          {report.levelReports && report.levelReports.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-lg font-bold text-gray-200">🗺️ Reporte por niveles</h2>
              {report.levelReports.map((level, index) => (
                <LevelAccordion key={level.levelNumber} level={level} defaultOpen={index === 0} />
              ))}
            </div>
          )}
          {(!report.levelReports || report.levelReports.length === 0) && report.fullReport && report.fullReport.length > 0 && (
            <div className="bg-gray-900 rounded-xl border border-gray-800 p-6">
              <h2 className="text-lg font-bold mb-4">⚔️ Bitácora de batalla</h2>
              <div className="space-y-1 max-h-96 overflow-y-auto">
                {report.fullReport.map((entry: any, index: number) => {
                  const color = entry.type === "damage" ? "text-red-400"
                    : entry.type === "heal" ? "text-green-400"
                    : entry.type === "death" ? "text-red-600"
                    : entry.type === "round" ? "text-yellow-400 font-bold"
                    : "text-gray-400"
                  return <p key={`entry-${index}_${entry.message}`} className={`text-xs font-mono leading-relaxed ${color}`}>{entry.message}</p>
                })}
              </div>
            </div>
          )}
        </>
      )}

      {reportTab === "stats" && <StatsTable stats={heroStats} />}

      {reportTab === "loot" && (
        <div className="rounded-xl border border-amber-900/20 bg-gray-900/50 p-6">
          <h2 className="text-sm font-bold text-amber-400/80 mb-4 font-mono tracking-widest uppercase">Botín obtenido</h2>
          {report.loot && report.loot.length > 0 ? (
            <div className="space-y-3">
              {groupLootByHero(report.loot).map(heroLoot => (
                <div key={heroLoot.heroId}>
                  <p className="text-xs text-gray-400 font-medium mb-1">🎒 {heroLoot.heroName}</p>
                  <div className="flex flex-wrap gap-2">
                    {heroLoot.items.map(loot => (
                      <span key={loot.itemId} className="text-sm bg-gray-800/60 border border-amber-900/20 rounded-lg px-3 py-1.5 text-gray-300">
                        {loot.name}{loot.qty > 1 ? ` ×${loot.qty}` : ""}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-500 text-center py-8">No se obtuvo ningún objeto en esta run.</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap justify-between gap-3 border-t border-gray-800 pt-5">
        <button onClick={() => router.push("/dungeon/reports")}
          className="rounded-lg border border-gray-700 bg-gray-800 px-4 py-2.5 text-sm font-semibold text-gray-200 transition hover:bg-gray-700">
          ← Historial de expediciones
        </button>
        {report.hasOwnedLoot === true && (
          <button onClick={() => router.push("/inventory")}
            className="rounded-lg border border-amber-700/60 bg-amber-950/30 px-4 py-2.5 text-sm font-semibold text-amber-200 transition hover:bg-amber-900/50">
            Revisar tu botín en el inventario →
          </button>
        )}
        <button onClick={() => router.push("/dungeon")}
          className="rounded-lg bg-amber-600 px-5 py-2.5 text-sm font-semibold text-gray-950 transition hover:bg-amber-500">
          Volver al mapa de expediciones →
        </button>
      </div>
    </div>
  )
}
