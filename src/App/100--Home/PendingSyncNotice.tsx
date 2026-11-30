import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { SignInRequired } from "../../api/recruitmentSession"
import { migrateLegacyCandidateNotes } from "../../offline/candidateNoteDb"
import { getPendingRecruitmentSync, subscribeToPendingRecruitmentSync } from "../../offline/pendingRecruitmentSync"
import { syncRecruitment } from "../../offline/syncRecruitment"

export default function PendingSyncNotice() {
  const [pending, setPending] = useState({ interviews: 0, photos: 0, notes: 0 })
  const [online, setOnline] = useState(() => navigator.onLine)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState("")
  const [needsSignIn, setNeedsSignIn] = useState(false)

  useEffect(() => {
    let latestRead = 0
    const refresh = () => {
      const read = ++latestRead
      void getPendingRecruitmentSync().then((summary) => {
        if (read === latestRead) setPending(summary)
      })
    }
    const updateOnline = () => setOnline(navigator.onLine)
    migrateLegacyCandidateNotes()
    const unsubscribe = subscribeToPendingRecruitmentSync(refresh)
    refresh()
    window.addEventListener("online", updateOnline)
    window.addEventListener("offline", updateOnline)
    return () => {
      latestRead += 1
      unsubscribe()
      window.removeEventListener("online", updateOnline)
      window.removeEventListener("offline", updateOnline)
    }
  }, [])

  async function synchronize() {
    if (syncing || !navigator.onLine) return
    setSyncing(true)
    setError("")
    setNeedsSignIn(false)
    try {
      await syncRecruitment()
      const remaining = await getPendingRecruitmentSync()
      if (remaining.interviews || remaining.photos || remaining.notes) {
        setError("Des éléments restent en attente.")
      }
    } catch (cause) {
      setNeedsSignIn(cause instanceof SignInRequired)
      setError(cause instanceof SignInRequired
        ? "Reconnectez-vous au portail pour synchroniser."
        : "La synchronisation n’a pas pu être terminée.")
    } finally {
      setSyncing(false)
    }
  }

  const waiting = [
    pending.interviews > 0 && `${pending.interviews} entrevue${pending.interviews > 1 ? "s" : ""}`,
    pending.photos > 0 && `${pending.photos} lot${pending.photos > 1 ? "s" : ""} de photos`,
    pending.notes > 0 && `${pending.notes} note${pending.notes > 1 ? "s" : ""}`,
  ].filter(Boolean).join(" · ")
  if (!waiting && !syncing) return null
  const notesOnly = pending.notes > 0 && !pending.interviews && !pending.photos

  return (
    <section aria-label="Synchronisation" className="mt-6 w-full max-w-lg rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-[#24351e]">
      <div className="flex items-center justify-between gap-3">
        <div role="status" className="min-w-0">
          <p className="text-sm font-black">En attente de synchronisation</p>
          {waiting && <p className="mt-0.5 text-sm text-[#53634e]">{waiting}</p>}
          {!online && <p className="mt-0.5 text-xs font-bold text-amber-900">Hors ligne</p>}
        </div>
        <button
          type="button"
          disabled={syncing || !online}
          onClick={() => void synchronize()}
          className="shrink-0 rounded-xl bg-[#4f7818] px-3 py-2.5 text-sm font-black text-white hover:bg-[#416414] disabled:opacity-50"
        >
          {syncing ? "Synchronisation…" : "Synchroniser"}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-amber-900">
          {error}{" "}
          <Link
            to={!needsSignIn && notesOnly ? "/candidate-notes" : "/local-archives"}
            state={needsSignIn ? { signInForSync: true } : undefined}
            className="font-bold underline"
          >
            {needsSignIn ? "Se connecter" : notesOnly ? "Voir les notes" : "Voir les archives"}
          </Link>
        </p>
      )}
    </section>
  )
}
