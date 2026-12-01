import { useEffect, useState } from "react"
import { Link, useLocation } from "react-router-dom"
import CandidatePicker from "../CandidatePicker"
import type { RosterCandidate } from "../../api/candidateRoster"
import { SignInRequired, signInForSync } from "../../api/recruitmentSession"
import { isNativeArchiveAvailable, listNativePackages, type NativePackageRecord } from "../../native/nativeArchive"
import { getPendingInterviews, subscribeToPendingInterviews, type InterviewDraft, type PendingInterview } from "../../offline/interviewDb"
import { deleteInterviewDraft, flushInterviewDrafts, listResumableInterviewDrafts } from "../../offline/interviewDrafts"
import { refreshCandidateRoster } from "../../offline/candidateRosterCache"
import { warmInterviewQuestionsCache } from "../../offline/interviewQuestionsCache"
import { syncRecruitment } from "../../offline/syncRecruitment"
import { findInterviewsNeedingCandidate, repairInterviewCandidate } from "../../offline/repairInterviewCandidate"
import { readPendingCandidateNotes } from "../../offline/candidateNoteDb"

const statusLabels: Record<string, string> = {
  pending: "En attente",
  syncing: "Synchronisation",
  synced: "Synchronisé",
  failed: "Échec — à réessayer",
}

export default function LocalArchives() {
  const location = useLocation()
  const [records, setRecords] = useState<NativePackageRecord[]>([])
  const [drafts, setDrafts] = useState<InterviewDraft[]>([])
  const [pending, setPending] = useState<PendingInterview[]>([])
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [online, setOnline] = useState(() => navigator.onLine)
  const [showSignIn, setShowSignIn] = useState(() => location.state?.signInForSync === true)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [repairId, setRepairId] = useState<string>()
  const [selectedCandidate, setSelectedCandidate] = useState<RosterCandidate>()
  const [deletingDraftId, setDeletingDraftId] = useState<string>()
  const native = isNativeArchiveAvailable()

  const refresh = async () => {
    await flushInterviewDrafts()
    const [archives, interviews] = await Promise.all([listNativePackages(), getPendingInterviews()])
    const finishedIds = new Set([
      ...archives.filter((record) => record.kind === "interview" && record.status !== "draft").map((record) => record.id),
      ...interviews.map((interview) => interview.clientSubmissionId),
    ])
    setDrafts(await listResumableInterviewDrafts(archives, finishedIds))
    setRecords(archives)
    setPending(interviews)
    return { archives, interviews }
  }

  useEffect(() => {
    const refreshArchives = () => void refresh().catch(() => setError("Impossible de lire les archives locales."))
    refreshArchives()
    return subscribeToPendingInterviews(refreshArchives)
  }, [])

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine)
    window.addEventListener("online", updateOnline)
    window.addEventListener("offline", updateOnline)
    return () => {
      window.removeEventListener("online", updateOnline)
      window.removeEventListener("offline", updateOnline)
    }
  }, [])

  const synchronize = async (signIn = false) => {
    setSyncing(true)
    setError("")
    setMessage("")
    try {
      if (signIn) {
        await signInForSync(username.trim(), password)
        setShowSignIn(false)
        void warmInterviewQuestionsCache()
      }
      const [pendingPhotos] = await Promise.all([
        syncRecruitment(),
        refreshCandidateRoster(),
      ])
      const { archives, interviews } = await refresh()
      setShowSignIn(false)
      const hasPending = pendingPhotos > 0 || interviews.length > 0
        || Object.keys(readPendingCandidateNotes()).length > 0
        || archives.some((record) => record.status !== "draft" && record.status !== "synced")
      setMessage(hasPending ? "Des données restent en attente de synchronisation." : "Synchronisation terminée.")
    } catch (cause) {
      if (cause instanceof SignInRequired) setShowSignIn(true)
      setError(cause instanceof Error ? cause.message : "La synchronisation n’a pas pu être terminée.")
    } finally {
      if (signIn) setPassword("")
      setSyncing(false)
    }
  }

  const repairs = findInterviewsNeedingCandidate(pending, records)
  const completedRecords = records.filter((record) => record.status !== "draft")

  async function saveCandidateLink(interview: PendingInterview, selection: RosterCandidate) {
    setSyncing(true)
    setError("")
    setMessage("")
    try {
      await repairInterviewCandidate(
        interview,
        selection,
        records.find((record) => record.id === interview.clientSubmissionId),
      )
      setRepairId(undefined)
      setSelectedCandidate(undefined)
      await refresh()
      setMessage("Candidat associé. L’entrevue est prête à être synchronisée.")
    } catch {
      setError("Impossible d’enregistrer le candidat associé à cette entrevue.")
    } finally {
      setSyncing(false)
    }
  }

  async function deleteDraft(draft: InterviewDraft) {
    const candidateName = `${draft.candidate.firstName ?? ""} ${draft.candidate.lastName ?? ""}`.trim()
    if (!window.confirm(`Supprimer définitivement le brouillon${candidateName ? ` de ${candidateName}` : ""}?`)) return

    setDeletingDraftId(draft.id)
    setError("")
    setMessage("")
    try {
      await deleteInterviewDraft(draft.id)
      await refresh()
      setMessage("Brouillon supprimé.")
    } catch {
      setError("Impossible de supprimer ce brouillon.")
    } finally {
      setDeletingDraftId(undefined)
    }
  }

  return (
    <main className="min-h-screen bg-[#f3f6ef] px-5 py-8 text-[#24351e] sm:px-8">
      <div className="mx-auto max-w-5xl">
        <Link to="/" className="text-sm font-bold text-[#5d861b]">← Accueil</Link>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-black sm:text-4xl">Archives locales</h1>
            <p className="mt-2 text-[#64715f]">Copies conservées sur cet appareil, indépendamment du serveur.</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={syncing || !online} onClick={() => void synchronize()} className="rounded-xl bg-[#5d861b] px-5 py-3 font-black text-white disabled:opacity-45">
              {syncing ? "Synchronisation…" : "Synchroniser maintenant"}
            </button>
          </div>
        </div>

        {!online && <p className="mt-4 text-sm font-semibold">La synchronisation sera disponible une fois en ligne.</p>}
        {showSignIn && (
          <form
            className="mt-6 grid max-w-md gap-3 rounded-2xl border border-[#dfe8d8] bg-white p-5"
            onSubmit={(event) => {
              event.preventDefault()
              void synchronize(true)
            }}
          >
            <label className="grid gap-1 font-semibold">
              Nom d’utilisateur du portail
              <input className="rounded-lg border border-[#dfe8d8] px-3 py-2" autoComplete="username" required value={username} onChange={(event) => setUsername(event.target.value)} />
            </label>
            <label className="grid gap-1 font-semibold">
              Mot de passe
              <input className="rounded-lg border border-[#dfe8d8] px-3 py-2" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <button disabled={syncing || !online} className="rounded-xl bg-[#5d861b] px-5 py-3 font-bold text-white disabled:opacity-45">
              Se connecter et synchroniser
            </button>
          </form>
        )}
        {!native && <p className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 font-semibold text-amber-900">Les archives natives seront disponibles dans l’application Android.</p>}
        {error && <p role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 font-semibold text-red-800">{error}</p>}
        {message && <p role="status" className="mt-4 font-semibold">{message}</p>}

        {drafts.length > 0 && (
          <section className="mt-7" aria-labelledby="interview-drafts-title">
            <h2 id="interview-drafts-title" className="mb-3 text-xl font-black">Brouillons d’entrevue</h2>
            <ul className="space-y-3">
              {drafts.map((draft) => {
                const name = `${draft.candidate.firstName ?? ""} ${draft.candidate.lastName ?? ""}`.trim()
                return (
                  <li key={draft.id} className="flex flex-col gap-3 rounded-2xl border border-[#dfe8d8] bg-white p-4 shadow-sm sm:flex-row sm:items-center">
                    <Link
                      to={`/interviews/drafts/${encodeURIComponent(draft.id)}`}
                      className="flex min-w-0 flex-1 items-center justify-between gap-4 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#668f20]"
                    >
                      <div className="min-w-0">
                        <p className="break-words font-black">{name || "Brouillon sans nom"}</p>
                        <p className="mt-1 text-sm text-[#64715f]">Étape {draft.step + 1} · {new Date(draft.updatedAt).toLocaleString("fr-CA")}</p>
                      </div>
                      <span className="shrink-0 rounded-lg bg-[#eaf4db] px-3 py-2 text-sm font-bold text-[#486718]">Reprendre →</span>
                    </Link>
                    <button
                      type="button"
                      disabled={deletingDraftId === draft.id}
                      onClick={() => void deleteDraft(draft)}
                      className="shrink-0 rounded-lg border border-red-200 px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {deletingDraftId === draft.id ? "Suppression…" : "Supprimer"}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {repairs.length > 0 && (
          <section className="mt-7 rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <h2 className="text-lg font-black">Entrevues à associer à un candidat</h2>
            <p className="mt-1 text-sm">Sélectionnez le candidat dans la liste pour envoyer l’entrevue enregistrée.</p>
            {repairs.map((entry) => (
              <div key={entry.clientSubmissionId} className="mt-4 rounded-xl bg-white p-4">
                <p className="font-bold">{entry.candidate.firstName} {entry.candidate.lastName}</p>
                <button type="button" disabled={syncing} className="my-2 text-sm font-bold text-[#486718] underline" onClick={() => {
                  setRepairId(repairId === entry.clientSubmissionId ? undefined : entry.clientSubmissionId)
                  setSelectedCandidate(undefined)
                }}>
                  {repairId === entry.clientSubmissionId ? "Annuler" : "Associer un candidat"}
                </button>
                {repairId === entry.clientSubmissionId && (
                  <>
                    <CandidatePicker
                      online={online}
                      selectedName={selectedCandidate ? `${selectedCandidate.name} ${selectedCandidate.surname}` : undefined}
                      onSelect={setSelectedCandidate}
                      onClear={() => setSelectedCandidate(undefined)}
                    />
                    {selectedCandidate && (
                      <button type="button" disabled={syncing} className="mt-3 rounded-lg bg-[#5d861b] px-4 py-2 font-bold text-white disabled:opacity-50" onClick={() => void saveCandidateLink(entry, selectedCandidate)}>
                        Confirmer l’association
                      </button>
                    )}
                  </>
                )}
              </div>
            ))}
          </section>
        )}

        <div className="mt-7 space-y-3">
          {native && completedRecords.length === 0 && drafts.length === 0 && <p className="rounded-2xl bg-white p-6 text-center font-semibold text-[#64715f]">Aucune archive locale pour le moment.</p>}
          {completedRecords.map((record) => {
            const photoCount = record.kind === "candidate_photos"
              ? (JSON.parse(record.filePathsJson) as string[]).length
              : 0
            return (
              <article key={record.id} className="rounded-2xl border border-[#dfe8d8] bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-black">{record.candidateName || "Candidat"}</h2>
                    <p className="text-sm font-semibold text-[#64715f]">
                      {record.kind === "interview" ? "Entrevue" : `Nº ${record.candidateNumber} · ${photoCount} photo${photoCount === 1 ? "" : "s"}`}
                    </p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-black ${record.status === "synced" ? "bg-green-100 text-green-800" : record.status === "failed" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>
                    {statusLabels[record.status] ?? record.status}
                  </span>
                </div>
                <p className="mt-3 text-xs text-[#7b8677]">{new Date(record.createdAt).toLocaleString("fr-CA")}</p>
                {record.lastError && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">{record.lastError}</p>}
                <p className="mt-3 break-all text-[11px] text-[#899184]">{record.id}</p>
              </article>
            )
          })}
        </div>
      </div>
    </main>
  )
}
