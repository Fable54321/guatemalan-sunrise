import { useEffect, useState } from "react"
import { migrateLegacyCandidateNotes } from "../../offline/candidateNoteDb"
import {
  getPendingRecruitmentSync,
  subscribeToPendingRecruitmentSync,
} from "../../offline/pendingRecruitmentSync"
import {
  getLastSuccessfulRecruitmentSync,
  subscribeToSuccessfulRecruitmentSync,
  syncRecruitment,
} from "../../offline/syncRecruitment"
import { userFacingError } from "../../utils/userFacingError"

function formatSyncTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const now = new Date()
  const time = date.toLocaleTimeString("fr-CA", { hour: "2-digit", minute: "2-digit" })
  const isToday = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate()
  return isToday
    ? `aujourd’hui à ${time}`
    : `le ${date.toLocaleDateString("fr-CA", { year: "numeric", month: "short", day: "numeric" })} à ${time}`
}

export default function PendingSyncNotice() {
  const [pending, setPending] = useState({ interviews: 0, photos: 0, notes: 0, decisions: 0 })
  const [lastSuccessfulSync, setLastSuccessfulSync] = useState(getLastSuccessfulRecruitmentSync)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState("")

  useEffect(() => {
    let latestRead = 0
    const refresh = () => {
      const read = ++latestRead
      void getPendingRecruitmentSync().then((summary) => {
        if (read === latestRead) setPending(summary)
      })
    }
    migrateLegacyCandidateNotes()
    const unsubscribePending = subscribeToPendingRecruitmentSync(refresh)
    const unsubscribeSuccessfulSync = subscribeToSuccessfulRecruitmentSync(setLastSuccessfulSync)
    refresh()
    return () => {
      latestRead += 1
      unsubscribePending()
      unsubscribeSuccessfulSync()
    }
  }, [])

  const hasPending = pending.interviews > 0 || pending.photos > 0 || pending.notes > 0 || pending.decisions > 0
  const formattedTime = lastSuccessfulSync ? formatSyncTime(lastSuccessfulSync) : ""

  const manualSync = async () => {
    if (syncing) return
    if (!navigator.onLine) {
      setSyncError("Aucune connexion Internet. Réessayez lorsque la tablette sera connectée.")
      return
    }
    setSyncing(true)
    setSyncError("")
    try {
      await syncRecruitment()
      setPending(await getPendingRecruitmentSync())
      setLastSuccessfulSync(getLastSuccessfulRecruitmentSync())
    } catch (error) {
      setSyncError(userFacingError(error, "La synchronisation n’a pas pu être terminée.", { hideNetworkErrorWhenOffline: true }))
    } finally {
      setSyncing(false)
    }
  }

  const refreshButton = (
    <button
      type="button"
      disabled={syncing}
      onClick={() => void manualSync()}
      aria-label="Synchroniser maintenant avec le serveur"
      title="Synchroniser maintenant"
      className="inline-grid size-9 shrink-0 place-items-center rounded-full text-[#5d861b] transition hover:bg-[#edf3e7] hover:text-[#416414] disabled:opacity-50"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className={`size-5 ${syncing ? "animate-spin" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M20 6v5h-5" />
        <path d="M4 18v-5h5" />
        <path d="M18.5 9A7 7 0 0 0 6.2 6.2L4 8" />
        <path d="M5.5 15A7 7 0 0 0 17.8 17.8L20 16" />
      </svg>
    </button>
  )

  return (
    <section aria-label="Synchronisation avec le serveur" className="mt-5 w-full max-w-xl px-3 text-center text-sm text-[#64715f]">
      <div role="status" className="inline-flex items-center justify-center gap-1 font-semibold">
        <span>{hasPending
          ? "Des données sont en attente. Elles seront envoyées automatiquement dès qu’Internet sera disponible; l’icône permet aussi de synchroniser maintenant."
          : formattedTime
            ? `Dernière synchronisation avec le serveur ${formattedTime}.`
            : "La synchronisation se fera automatiquement dès qu’Internet sera disponible; l’icône permet aussi de la démarrer maintenant."}</span>
        {!(hasPending && formattedTime) && refreshButton}
      </div>
      {hasPending && formattedTime && (
        <div className="mt-1 inline-flex items-center justify-center gap-1 text-xs">
          <span>Dernière synchronisation {formattedTime}.</span>
          {refreshButton}
        </div>
      )}
      {syncError && <p role="alert" className="mt-1 text-xs font-semibold text-[#8a321c]">{syncError}</p>}
    </section>
  )
}
