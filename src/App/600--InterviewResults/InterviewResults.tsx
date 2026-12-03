import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { getCompletedInterviews, type CompletedInterviewSummary } from "../../api/candidateInterviewResults"
import { SignInRequired } from "../../api/recruitmentSession"
import { getCachedCandidateRoster } from "../../offline/interviewDb"
import { candidateFullName } from "../../api/candidateRoster"
import CandidateFacePhoto from "../CandidateFacePhoto"
import { subscribeToNearbyInterviews } from "../../offline/nearbyInterviewDb"
import { subscribeToCandidateDecisions } from "../../offline/candidateDecisionDb"
import { userFacingError } from "../../utils/userFacingError"

const normalize = (value: string) => value
  .normalize("NFD")
  .replace(/\p{Diacritic}/gu, "")
  .toLocaleLowerCase()

export default function InterviewResults() {
  const [interviews, setInterviews] = useState<CompletedInterviewSummary[]>([])
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const unsubscribes = [
      subscribeToNearbyInterviews(() => setReload((value) => value + 1)),
      subscribeToCandidateDecisions(() => setReload((value) => value + 1)),
    ]
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe())
  }, [])

  useEffect(() => {
    let active = true

    void Promise.all([
      getCompletedInterviews(),
      getCachedCandidateRoster().catch(() => null),
    ]).then(([results, roster]) => {
      if (!active) return
      const rosterById = new Map(roster?.map((candidate) => [candidate.id, candidate]) ?? [])
      setInterviews(results.map((interview) => {
        const candidate = interview.candidateId === undefined ? undefined : rosterById.get(interview.candidateId)
        return {
          ...interview,
          candidateNumber: interview.candidateNumber || candidate?.candidate_number || "",
          candidateName: interview.candidateName === "Candidat" && candidate
            ? candidateFullName(candidate)
            : interview.candidateName,
          photoUrl: interview.photoUrl || candidate?.first_photo_url || undefined,
        }
      }))
    }).catch((cause) => {
      if (!active) return
      setError(cause instanceof SignInRequired
        ? "Connectez-vous au portail pour consulter les résultats."
        : userFacingError(cause, "Impossible de charger les résultats.", { hideNetworkErrorWhenOffline: true }))
    }).finally(() => {
      if (active) setLoading(false)
    })

    return () => { active = false }
  }, [reload])

  const visibleInterviews = useMemo(() => {
    const query = normalize(search).trim()
    if (!query) return interviews
    return interviews.filter((interview) =>
      normalize(interview.candidateName).includes(query)
      || normalize(interview.candidateNumber).includes(query),
    )
  }, [interviews, search])

  return (
    <main className="min-h-screen bg-[#f3f6ef] px-4 py-7 text-[#24351e] sm:px-8 sm:py-10">
      <div className="mx-auto max-w-5xl">
        <Link to="/" className="text-sm font-black text-[#5d861b]">← Accueil</Link>
        <header className="mt-3 mb-7">
          <p className="text-sm font-black uppercase tracking-[0.14em] text-[#668f20]">Entrevues terminées</p>
          <h1 className="mt-1 text-3xl font-black tracking-tight sm:text-5xl">Résultats des entrevues</h1>
          <p className="mt-2 font-semibold text-[#64715f]">Sélectionnez un candidat pour consulter ses réponses.</p>
        </header>

        {!navigator.onLine && (
          <p role="status" className="mb-5 rounded-xl border border-[#c9d9bc] bg-[#edf3e7] px-4 py-3 font-bold text-[#486718]">
            Mode hors ligne : les résultats enregistrés sur cette tablette restent disponibles.
          </p>
        )}

        <label className="mb-7 block">
          <span className="sr-only">Rechercher par nom ou numéro</span>
          <div className="flex items-center gap-3 rounded-2xl border border-[#cfddc5] bg-white px-4 shadow-sm focus-within:border-[#668f20] focus-within:ring-4 focus-within:ring-[#668f20]/15">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-[#668f20]" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <path d="m16 16 4 4" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Rechercher par nom ou numéro…"
              className="min-w-0 flex-1 bg-transparent py-4 text-lg font-bold outline-none placeholder:font-semibold placeholder:text-[#8a9785]"
            />
          </div>
        </label>

        {loading ? (
          <div className="rounded-2xl border border-[#dbe5d4] bg-white p-8 text-center font-bold shadow-sm">
            Chargement des entrevues…
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 bg-white p-6 text-center shadow-sm">
            <p role="alert" className="font-bold text-red-800">{error}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true)
                setError("")
                setReload((value) => value + 1)
              }}
              className="mt-4 rounded-xl bg-[#4f7818] px-5 py-3 text-sm font-black text-white"
            >
              Réessayer
            </button>
          </div>
        ) : visibleInterviews.length === 0 ? (
          <p className="rounded-2xl border border-[#dbe5d4] bg-white p-8 text-center font-bold shadow-sm">
            {search ? "Aucune entrevue ne correspond à cette recherche." : "Aucune entrevue terminée."}
          </p>
        ) : (
          <section aria-label="Entrevues terminées" className="grid gap-3 sm:grid-cols-2">
            {visibleInterviews.map((interview) => (
              <Link
                key={interview.id}
                to={`/interview-results/${encodeURIComponent(interview.id)}`}
                state={{ interview }}
                className="group flex items-center gap-4 rounded-2xl border border-[#dbe5d4] bg-white p-4 shadow-[0_10px_30px_rgba(43,70,28,0.08)] transition hover:-translate-y-0.5 hover:border-[#b9cf9f] hover:shadow-[0_14px_34px_rgba(43,70,28,0.13)]"
              >
                <CandidateFacePhoto
                  candidateId={interview.candidateId}
                  photoUrl={interview.photoUrl}
                  online={navigator.onLine}
                  label={`Photo de ${interview.candidateName}`}
                  className="h-20 w-20 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <h2 className="break-words text-lg font-black leading-tight">{interview.candidateName}</h2>
                  <p className="mt-1 text-sm font-bold text-[#5d861b]">
                    {interview.candidateNumber ? `Nº ${interview.candidateNumber}` : "Numéro non disponible"}
                  </p>
                  {interview.completedAt && (
                    <p className="mt-1 text-xs font-semibold text-[#7b8677]">
                      Terminée le {new Date(interview.completedAt).toLocaleDateString("fr-CA")}
                    </p>
                  )}
                </div>
                <span aria-hidden="true" className="text-2xl font-black text-[#668f20] transition group-hover:translate-x-1">→</span>
              </Link>
            ))}
          </section>
        )}
      </div>
    </main>
  )
}
