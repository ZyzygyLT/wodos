"use client"

import { useEffect, useState } from "react"

type Achievement = {
  id: number
  name: string
  description: string
  category: string
  icon: string
  condition: { type: string; target?: number; count?: number; level?: number; enemyId?: number }
  rewards?: { gold?: number; fame?: number; ep?: number; items?: string[] }
  progress?: Record<string, number>
  completed: boolean
}

export default function AchievementsPage() {
  const [achievements, setAchievements] = useState<Achievement[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<string | null>(null)

  useEffect(() => {
    fetch("/api/achievements")
      .then(r => r.json())
      .then(data => { setAchievements(data.achievements ?? []); setLoading(false) })
      .catch(() => setLoading(false))
  }, [])

  const categories = [...new Set(achievements.map(a => a.category))]
  const filtered = filter ? achievements.filter(a => a.category === filter) : achievements

  if (loading) return <div className="min-h-screen bg-gray-950 flex items-center justify-center text-gray-400"><div className="flex items-center gap-2"><div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse" /><div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse [animation-delay:0.2s]" /><div className="w-2 h-2 bg-yellow-400 rounded-full animate-pulse [animation-delay:0.4s]" /></div></div>

  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6">
      <div className="flex gap-2 mb-6 flex-wrap">
        <button onClick={() => setFilter(null)}
          className={`px-3 py-1.5 rounded text-sm transition ${filter ? "bg-gray-800 text-gray-400 hover:text-white" : "bg-yellow-700 text-white"}`}>
          Todas
        </button>
        {categories.map(cat => (
          <button key={cat} onClick={() => setFilter(cat)}
            className={`px-3 py-1.5 rounded text-sm transition ${filter === cat ? "bg-yellow-700 text-white" : "bg-gray-800 text-gray-400 hover:text-white"}`}>
            {cat}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {filtered.map(a => {
          const target = Math.max(1, a.condition?.level ?? a.condition?.target ?? a.condition?.count ?? 1)
          const current = Math.min(target, Math.max(0, a.progress?.[a.condition?.type] ?? 0))
          const percentage = a.completed ? 100 : Math.round((current / target) * 100)

          return (
            <div key={a.id} className={`bg-gray-900 rounded-xl border p-4 flex items-center gap-4 ${a.completed ? "border-yellow-700" : "border-gray-800"}`}>
              <span className="text-3xl">{a.completed ? a.icon : "🔒"}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-bold">{a.name}</p>
                  {a.completed && <span className="text-[10px] text-green-400">✅ Completado</span>}
                </div>
                <p className="text-xs text-gray-400">{a.description}</p>
                {!a.completed && (
                  <div className="mt-2">
                    <div className="flex justify-between text-[10px] text-gray-500 mb-1">
                      <span>Progreso</span>
                      <span>{current} / {target}</span>
                    </div>
                    <div
                      className="h-1.5 rounded-full bg-gray-800 overflow-hidden"
                      role="progressbar"
                      aria-label={`Progreso de ${a.name}`}
                      aria-valuemin={0}
                      aria-valuemax={target}
                      aria-valuenow={current}
                    >
                      <div className="h-full rounded-full bg-yellow-600 transition-all" style={{ width: `${percentage}%` }} />
                    </div>
                  </div>
                )}
                <div className="flex gap-3 mt-2 text-[10px] text-gray-500 flex-wrap">
                  <span>🏆 +{a.rewards?.fame ?? 0} fama</span>
                  <span>💰 +{a.rewards?.gold ?? 0} oro</span>
                  <span>✨ +{a.rewards?.ep ?? 0} EP</span>
                  {(a.rewards?.items?.length ?? 0) > 0 && <span>🎁 {a.rewards?.items?.length} objeto(s)</span>}
                </div>
              </div>
            </div>
          )
        })}
        {filtered.length === 0 && (
          <div className="text-center py-12 text-gray-400">Sin logros</div>
        )}
      </div>
    </div>
  )
}
