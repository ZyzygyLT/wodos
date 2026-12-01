"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"

interface RunSummary {
  id: string; dungeonName: string; dungeonIcon: string
  status: string; result: string | null
  levelsCleared: number | null
  epGained: number | null; goldGained: number | null
  fameGained: number | null
  createdAt: string
}

export default function DungeonHistory() {
  const router = useRouter()
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadRuns = useCallback(async () => {
    try {
      const response = await fetch("/api/dungeon/history")
      if (response.status === 401) {
        router.push("/login")
        return
      }
      if (!response.ok) {
        throw new Error(response.status === 404
          ? "No se encontró un héroe activo. Crea o selecciona un héroe para consultar el historial."
          : "No se pudo cargar el historial de expediciones.")
      }

      const data: unknown = await response.json()
      if (!Array.isArray(data)) {
        throw new Error("La respuesta del historial no tiene un formato válido.")
      }

      setRuns(data as RunSummary[])
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ocurrió un error al cargar el historial.")
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadRuns()
    }, 0)

    return () => window.clearTimeout(timeoutId)
  }, [loadRuns])

  function retry() {
    setLoading(true)
    setError(null)
    void loadRuns()
  }

  if (loading) {
    return <div role="status" aria-label="Cargando historial" className="min-h-screen bg-gray-950 flex items-center justify-center text-gray-400"><div className="flex items-center gap-2"><div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse" /><div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse [animation-delay:0.2s]" /><div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse [animation-delay:0.4s]" /></div></div>
  }

  if (error) {
    return (
      <main className="min-h-screen bg-gray-950 flex items-center justify-center p-6 text-gray-200">
        <section role="alert" className="max-w-md rounded-xl border border-red-900/60 bg-gray-900 p-6 text-center">
          <h1 className="text-lg font-bold mb-2">No se pudo cargar el historial</h1>
          <p className="text-sm text-gray-400 mb-4">{error}</p>
          <button type="button" onClick={retry} disabled={loading} className="rounded-lg bg-yellow-700 px-4 py-2 text-sm font-semibold hover:bg-yellow-600 disabled:opacity-50">
            {loading ? "Reintentando..." : "Reintentar"}
          </button>
          <a href="/dungeon" className="ml-3 text-sm text-gray-300 underline">Volver a mazmorras</a>
        </section>
      </main>
    )
  }

  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-100">Historial de expediciones</h1>
          <p className="mt-1 text-sm text-gray-400">Consulta los resultados, las recompensas y los informes de tus últimas mazmorras.</p>
        </div>
        <a href="/dungeon"
          className="rounded-lg border border-gray-700 bg-gray-800 px-3 py-2 text-sm font-semibold text-gray-200 transition hover:bg-gray-700">
          Volver a mazmorras
        </a>
      </header>
      {runs.length === 0 ? (
        <div className="bg-gray-900 rounded-xl border border-gray-800 p-6 text-center">
          <p className="text-gray-400">Todavía no hay ejecuciones</p>
          <p className="mt-1 text-sm text-gray-500">Cuando completes una expedición, su resultado aparecerá aquí.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {runs.map(run => {
            const isVictory = run.result === "victory"
            const isDefeat = run.result === "defeat"
            const isCancelled = run.result === "cancelled"
            const isExecutionFailure = run.result === "execution_failed"
              || (run.status === "failed" && run.result == null)
            const resultLabel = isVictory ? "Victoria"
              : isDefeat ? "Derrota"
              : isCancelled ? "Cancelada"
              : isExecutionFailure ? "Ejecución fallida"
              : "Resultado pendiente"
            const resultColor = isVictory ? "text-green-400"
              : isExecutionFailure || isCancelled ? "text-amber-400"
              : isDefeat ? "text-red-400"
              : "text-gray-400"
            const borderColor = isVictory ? "border-green-800"
              : isExecutionFailure || isCancelled ? "border-amber-800"
              : isDefeat ? "border-red-800"
              : "border-gray-700"
            return (
              <a key={run.id} href={`/dungeon/report/${run.id}`}
                className={`block bg-gray-900 rounded-xl border p-4 transition hover:bg-gray-800 ${borderColor}`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="text-xl">{run.dungeonIcon}</span>
                    <div>
                      <span className="font-semibold">{run.dungeonName}</span>
                      <span className={`ml-2 text-xs ${resultColor}`}>
                        {resultLabel}
                      </span>
                    </div>
                  </div>
                  <span className="text-xs text-gray-500">
                    {new Date(run.createdAt).toLocaleDateString()} {new Date(run.createdAt).toLocaleTimeString()}
                  </span>
                </div>
                {isCancelled ? (
                  <p className="mt-2 text-sm text-amber-400">Inscripción cancelada antes del inicio</p>
                ) : (
                  <div className="flex flex-wrap gap-4 mt-2 text-sm text-gray-400">
                    <span>⭐ {run.epGained == null ? "—" : `+${run.epGained}`} PE</span>
                    <span>💰 {run.goldGained == null ? "—" : `+${run.goldGained}`} oro</span>
                    <span>🏅 {run.fameGained == null ? "—" : `+${run.fameGained}`} fama</span>
                    <span>🗡️ {run.levelsCleared ?? 0} niveles</span>
                  </div>
                )}
              </a>
            )
          })}
        </div>
      )}
    </div>
  )
}
