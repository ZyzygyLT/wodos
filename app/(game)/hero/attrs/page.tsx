"use client"

import logger from "@/lib/logger"

import { Suspense, useEffect, useState, useCallback } from "react"
import { useRouter, useSearchParams } from "next/navigation"

const VALID_ATTRS = [
  { key: "st", label: "Fuerza", icon: "💪" },
  { key: "co", label: "Constitución", icon: "❤️" },
  { key: "in", label: "Inteligencia", icon: "🧠" },
  { key: "dx", label: "Destreza", icon: "🎯" },
  { key: "ch", label: "Carisma", icon: "🗣️" },
  { key: "ag", label: "Agilidad", icon: "💨" },
  { key: "pe", label: "Percepción", icon: "👁️" },
  { key: "wi", label: "Voluntad", icon: "🧿" },
]

const ATTR_DESC: Record<string, string> = {
  st: "Daño físico, fuerza bruta",
  co: "HP máximo, resistencia",
  in: "MP máximo, daño mágico",
  dx: "Precisión, crítico, iniciativa",
  ch: "Comercio, liderazgo",
  ag: "Defensa, esquivar",
  pe: "Detección, iniciativa",
  wi: "MP máximo, resistencia mágica",
}

function HeroAttrsContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const isOnboarding = searchParams.get("onboarding") === "1"
  const [hero, setHero] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [spending, setSpending] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 3000) }

  const loadHero = useCallback(async () => {
    const res = await fetch("/api/hero")
    if (res.status === 401) {
      router.push("/login")
      return null
    }
    if (res.status === 404) {
      router.push("/onboarding")
      return null
    }
    const data = await res.json().catch(() => null)
    if (!res.ok) throw new Error(data?.error || `No se pudo cargar el héroe (HTTP ${res.status})`)
    if (!data || typeof data.name !== "string" || !data.attrs) {
      throw new Error("El servidor devolvió datos de héroe incompletos.")
    }
    return data
  }, [router])

  useEffect(() => {
    let active = true
    loadHero()
      .then(data => { if (active && data) setHero(data) })
      .catch(error => {
        if (!active) return
        logger.error("game", "Failed to fetch hero attributes", error)
        setLoadError(error instanceof Error ? error.message : "No se pudieron cargar los atributos.")
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [loadHero])

  const retryLoad = useCallback(() => {
    setLoading(true)
    setLoadError(null)
    void loadHero()
      .then(data => { if (data) setHero(data) })
      .catch(error => {
        logger.error("game", "Failed to retry hero attributes", error)
        setLoadError(error instanceof Error ? error.message : "No se pudieron cargar los atributos.")
      })
      .finally(() => setLoading(false))
  }, [loadHero])

  const spendPoint = useCallback(async (attr: string) => {
    setSpending(attr)
    try {
      const res = await fetch("/api/hero/attrs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attr, amount: 1 }),
      })
      const data = await res.json()
      if (!res.ok) {
        showToast(data.error || "Error")
        return
      }
      setHero((prev: any) => {
        const ledger = prev.attrPointLedger && typeof prev.attrPointLedger === "object" && !Array.isArray(prev.attrPointLedger)
          ? prev.attrPointLedger
          : {}
        const entries = Array.isArray(ledger[attr]) ? ledger[attr] : []
        const investment = data.freeUsed > 0
          ? [{ source: "free" }]
          : data.epCost > 0
            ? [{ source: "ep", cost: data.epCost }]
            : []
        return {
          ...prev,
          attrs: data.attrs,
          freeAttrPoints: data.freeRemaining,
          hpMax: data.hpMax,
          mpMax: data.mpMax,
          epSpent: prev.epSpent + (data.epCost ?? 0),
          attrPointLedger: { ...ledger, [attr]: [...entries, ...investment] },
        }
      })
      if (data.freeUsed > 0) {
        showToast(`✅ +1 ${attr.toUpperCase()} (punto gratis)`)
      } else {
        showToast(`✅ +1 ${attr.toUpperCase()} (${data.epCost} EP)`)
      }
    } catch {
      showToast("❌ Error de conexión")
    } finally {
      setSpending(null)
    }
  }, [])

  const refundPoint = useCallback(async (attr: string) => {
    setSpending(attr)
    try {
      const res = await fetch("/api/hero/attrs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attr, amount: -1 }),
      })
      const data = await res.json()
      if (!res.ok) {
        showToast(data.error || "Error")
        return
      }
      setHero((prev: any) => {
        const ledger = prev.attrPointLedger && typeof prev.attrPointLedger === "object" && !Array.isArray(prev.attrPointLedger)
          ? { ...prev.attrPointLedger }
          : {}
        const entries = Array.isArray(ledger[attr]) ? ledger[attr] : []
        const remaining = entries.slice(0, -1)
        if (remaining.length > 0) ledger[attr] = remaining
        else delete ledger[attr]
        return {
          ...prev,
          attrs: data.attrs,
          hpMax: data.hpMax,
          mpMax: data.mpMax,
          freeAttrPoints: data.freeRemaining ?? prev.freeAttrPoints,
          epSpent: Math.max(0, prev.epSpent - (data.epRefund ?? 0)),
          attrPointLedger: ledger,
        }
      })
      showToast(`⬅️ -1 ${attr.toUpperCase()} · recuperaste ${data.freeRefund ?? 0} puntos gratis y ${data.epRefund ?? 0} EP`)
    } catch {
      showToast("❌ Error de conexión")
    } finally {
      setSpending(null)
    }
  }, [])

  if (loading) return <div role="status" className="min-h-screen bg-gray-950 flex items-center justify-center text-gray-400">Cargando atributos...</div>

  if (loadError) return <main className="min-h-screen bg-gray-950 flex items-center justify-center p-6 text-gray-200">
    <section role="alert" className="max-w-md rounded-xl border border-red-900/60 bg-gray-900 p-6 text-center">
      <h1 className="text-lg font-bold mb-2">No se pudieron cargar los atributos</h1>
      <p className="text-sm text-gray-400 mb-4">{loadError}</p>
      <button type="button" onClick={retryLoad} disabled={loading} className="rounded-lg bg-yellow-700 px-4 py-2 text-sm font-semibold hover:bg-yellow-600 disabled:opacity-50">Reintentar</button>
    </section>
  </main>

  if (!hero) return null

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      {toast && (
        <div className="fixed top-4 right-4 z-50 px-4 py-2 rounded-lg bg-gray-900 border border-amber-800/50 text-sm text-amber-300 shadow-lg">
          {toast}
        </div>
      )}

      {isOnboarding && (
        <section className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-5 space-y-2">
          <h1 className="text-lg font-bold text-amber-300">Prepará a tu héroe para su primera expedición</h1>
          <p className="text-sm text-gray-300">Tenés {hero.freeAttrPoints} puntos de atributo libres. Podés distribuirlos ahora según tu estilo de juego; no hace falta gastarlos todos para continuar.</p>
          <p className="text-xs text-gray-400">Constitución aumenta la supervivencia; Agilidad mejora la defensa y la evasión; Inteligencia favorece el poder mágico; Destreza ayuda con precisión, críticos e iniciativa. Revisá las descripciones de cada atributo antes de elegir.</p>
          {hero.class?.slug === "mago" && (
            <p className="text-xs text-amber-200/90">Como Mago, priorizá la supervivencia en tu primera expedición: Constitución o Agilidad son buenas opciones para tus puntos iniciales. Inteligencia potencia tu magia, pero invertir todos los puntos ahí no compensa por sí sola tu fragilidad inicial. La distribución es libre y podés continuar sin gastar todos los puntos.</p>
          )}
        </section>
      )}

      {/* Header */}
      <div className="bg-gray-900 rounded-xl border border-gray-800 p-6">
        <h2 className="text-xl font-bold">📊 Atributos de {hero.name}</h2>
        <div className="flex gap-4 mt-3 text-sm">
          <span className="text-amber-400">🎯 Puntos libres: <strong>{hero.freeAttrPoints}</strong></span>
          <span className="text-gray-500">⚡ EP disponibles: <strong>{hero.epTotal - hero.epSpent}</strong></span>
        </div>
      </div>

      {/* Attribute list */}
      <div className="space-y-2">
        {VALID_ATTRS.map(({ key, label, icon }) => {
          const val = (hero.attrs as Record<string, number>)?.[key] ?? 0
          return (
            <div key={key}
              className="flex items-center gap-4 bg-gray-900 rounded-xl border border-gray-800 p-4 hover:border-amber-800/30 transition">
              <span className="text-xl w-8 text-center">{icon}</span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-sm">{label}</span>
                  <span className="font-mono text-amber-400 font-bold">{val}</span>
                </div>
                <p className="text-xs text-gray-500 truncate">{ATTR_DESC[key]}</p>
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => refundPoint(key)}
                  disabled={spending !== null || val <= 0 || !Array.isArray(hero.attrPointLedger?.[key]) || hero.attrPointLedger[key].length === 0}
                  className="px-3 py-1.5 rounded-lg bg-red-800/30 hover:bg-red-700/40 text-red-400 text-sm font-bold transition disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  {spending === key ? "..." : "-1"}
                </button>
                <button
                  onClick={() => spendPoint(key)}
                  disabled={spending !== null}
                  className="px-3 py-1.5 rounded-lg bg-amber-800/40 hover:bg-amber-700/50 text-amber-300 text-sm font-bold transition disabled:opacity-40"
                >
                  {spending === key ? "..." : "+1"}
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* Info box */}
      <div className="bg-gray-900/50 rounded-xl border border-gray-800 p-4 text-xs text-gray-500 space-y-1">
        <p>💡 Los puntos gratis se gastan antes que los EP y se recuperan como puntos gratis al reasignar.</p>
        <p>⚡ Cuando se agotan los puntos gratis, cada mejora consume EP según el valor actual del atributo.</p>
        <p>⬅️ -1 retira primero la inversión más reciente y devuelve exactamente su origen: puntos gratis o EP.</p>
        <p>🔒 Los puntos anteriores al registro de inversiones no se reembolsan, porque no es posible verificar su procedencia.</p>
      </div>

      {isOnboarding && (
        <div className="flex justify-end">
          <button type="button" onClick={() => router.push("/dungeon")}
            className="rounded-lg bg-yellow-500 px-5 py-3 font-bold text-black transition hover:bg-yellow-400">
            Continuar al mapa de mazmorras →
          </button>
        </div>
      )}
    </div>
  )
}


export default function HeroAttrsPage() {
  return (
    <Suspense fallback={<div role="status" className="min-h-screen bg-gray-950 flex items-center justify-center text-gray-400">Cargando atributos...</div>}>
      <HeroAttrsContent />
    </Suspense>
  )
}
