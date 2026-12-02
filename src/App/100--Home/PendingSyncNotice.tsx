import { useEffect, useState } from "react"
import { migrateLegacyCandidateNotes } from "../../offline/candidateNoteDb"
import {
  getPendingRecruitmentSync,
  subscribeToPendingRecruitmentSync,
} from "../../offline/pendingRecruitmentSync"
import {
  getLastSuccessfulRecruitmentSync,
  subscribeToSuccessfulRecruitmentSync,
} from "../../offline/syncRecruitment"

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
  const [pending, setPending] = useState({ interviews: 0, photos: 0, notes: 0 })
  const [lastSuccessfulSync, setLastSuccessfulSync] = useState(getLastSuccessfulRecruitmentSync)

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

  const hasPending = pending.interviews > 0 || pending.photos > 0 || pending.notes > 0
  const formattedTime = lastSuccessfulSync ? formatSyncTime(lastSuccessfulSync) : ""

  return (
    <section aria-label="Synchronisation avec le serveur" className="mt-5 w-full max-w-xl px-3 text-center text-sm text-[#64715f]">
      <p role="status" className="font-semibold">
        {hasPending || !formattedTime
          ? "Les données d’entrevues seront envoyées automatiquement au serveur dès qu’une connexion Internet sera disponible."
          : `Synchronisation avec le serveur réussie ${formattedTime}.`}
      </p>
      {hasPending && formattedTime && (
        <p className="mt-1 text-xs">Dernière synchronisation réussie {formattedTime}.</p>
      )}
    </section>
  )
}
