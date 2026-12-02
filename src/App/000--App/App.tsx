import { useEffect, useState } from "react"
import { Link, Outlet } from "react-router-dom"
import { warmInterviewQuestionsCache } from "../../offline/interviewQuestionsCache"
import { App as CapacitorApp } from "@capacitor/app"
import { Capacitor, type PluginListenerHandle } from "@capacitor/core"
import { Network } from "@capacitor/network"
import { syncRecruitment } from "../../offline/syncRecruitment"
import { initializeNearbyPhotoSync } from "../../offline/nearbyPhotoSync"
import { warmCompletedInterviewResultsCache } from "../../api/candidateInterviewResults"

function syncInBackground() {
  if (!navigator.onLine) return
  void warmInterviewQuestionsCache()
  void syncRecruitment()
    .catch(() => undefined)
    .then(() => warmCompletedInterviewResultsCache())
}

function App() {
  const [interviewHeader, setInterviewHeader] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    syncInBackground()
    void initializeNearbyPhotoSync().catch(() => undefined)
    window.addEventListener("online", syncInBackground)
    return () => window.removeEventListener("online", syncInBackground)
  }, [])

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    let active = true
    let networkListener: PluginListenerHandle | undefined
    let appListener: PluginListenerHandle | undefined

    const initializeNativeSync = async () => {
      networkListener = await Network.addListener("networkStatusChange", (status) => {
        if (status.connected) syncInBackground()
      })
      appListener = await CapacitorApp.addListener("appStateChange", (state) => {
        if (state.isActive) syncInBackground()
      })
      if (!active) {
        void networkListener.remove()
        void appListener.remove()
      }
    }
    void initializeNativeSync().catch(() => undefined)

    return () => {
      active = false
      void networkListener?.remove()
      void appListener?.remove()
    }
  }, [])

  return (
    <>
      <header className="sticky top-0 z-50 border-b border-[#dce7d3] bg-white/95 px-5 py-3 text-[#24351e] shadow-sm backdrop-blur sm:px-8">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <Link to="/" className="text-sm font-black tracking-tight transition hover:text-[#4f7818] sm:text-base">
            Recrutement
          </Link>
        </div>
        <div ref={setInterviewHeader} className="mx-auto max-w-5xl empty:hidden" />
      </header>
      <Outlet context={interviewHeader} />
    </>
  )
}

export default App
