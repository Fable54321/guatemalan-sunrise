import { useEffect, useState } from "react"
import { Link, Outlet } from "react-router-dom"
import { warmInterviewQuestionsCache } from "../../offline/interviewQuestionsCache"
import { initializeNearbyPhotoSync } from "../../offline/nearbyPhotoSync"
import { warmCompletedInterviewResultsCache } from "../../api/candidateInterviewResults"
import { App as CapacitorApp } from "@capacitor/app"
import { Capacitor, type PluginListenerHandle } from "@capacitor/core"
import { Network } from "@capacitor/network"
import { syncRecruitment } from "../../offline/syncRecruitment"
import { subscribeToNearbyInterviews } from "../../offline/nearbyInterviewDb"
import { subscribeToPendingRecruitmentSync } from "../../offline/pendingRecruitmentSync"
import { tabletResetInProgress } from "../../offline/candidatePhotoPurgeState"

let backgroundSyncTimer: ReturnType<typeof setTimeout> | undefined
let backgroundSyncRunning = false
let backgroundSyncNeedsFollowUp = false
let backgroundSyncCanFollowUp = true

async function runBackgroundSync(canFollowUp: boolean) {
  if (backgroundSyncRunning || !navigator.onLine || tabletResetInProgress()) return
  backgroundSyncRunning = true
  backgroundSyncCanFollowUp = canFollowUp
  backgroundSyncNeedsFollowUp = false
  try {
    void warmInterviewQuestionsCache()
    await syncRecruitment().catch(() => undefined)
    await warmCompletedInterviewResultsCache()
  } finally {
    const needsFollowUp = canFollowUp && backgroundSyncNeedsFollowUp
    backgroundSyncRunning = false
    backgroundSyncCanFollowUp = true
    backgroundSyncNeedsFollowUp = false
    if (needsFollowUp) {
      backgroundSyncTimer = setTimeout(() => {
        backgroundSyncTimer = undefined
        void runBackgroundSync(false)
      }, 500)
    }
  }
}

function syncInBackground() {
  if (!navigator.onLine || tabletResetInProgress()) return
  if (backgroundSyncRunning) {
    if (backgroundSyncCanFollowUp) backgroundSyncNeedsFollowUp = true
    return
  }
  if (backgroundSyncTimer) clearTimeout(backgroundSyncTimer)
  backgroundSyncTimer = setTimeout(() => {
    backgroundSyncTimer = undefined
    void runBackgroundSync(true)
  }, 250)
}

function App() {
  const [interviewHeader, setInterviewHeader] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    syncInBackground()
    void initializeNearbyPhotoSync().catch(() => undefined)
    const unsubscribeNearby = subscribeToNearbyInterviews(syncInBackground)
    const unsubscribePending = subscribeToPendingRecruitmentSync(syncInBackground)
    window.addEventListener("online", syncInBackground)
    return () => {
      unsubscribeNearby()
      unsubscribePending()
      window.removeEventListener("online", syncInBackground)
    }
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
