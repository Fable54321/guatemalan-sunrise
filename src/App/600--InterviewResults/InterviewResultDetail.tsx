import { useEffect, useMemo, useState } from "react"
import { Link, useLocation, useParams } from "react-router-dom"
import { getCompletedInterview, type CompletedInterviewDetail, type CompletedInterviewSummary } from "../../api/candidateInterviewResults"
import { SignInRequired } from "../../api/recruitmentSession"
import CandidateFacePhoto from "../CandidateFacePhoto"

function displayValue(value: unknown): string {
  if (value === true) return "Oui"
  if (value === false) return "Non"
  if (value === null || value === undefined || value === "") return "—"
  if (Array.isArray(value)) return value.map(displayValue).join(", ")
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).map(displayValue).join(", ")
  return String(value)
}

export default function InterviewResultDetail() {
  const { interviewId = "" } = useParams()
  const location = useLocation()
  const summary = (location.state as { interview?: CompletedInterviewSummary } | null)?.interview
  const [interview, setInterview] = useState<CompletedInterviewDetail>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let active = true
    void getCompletedInterview(interviewId).then((result) => {
      if (active) setInterview(result)
    }).catch((cause) => {
      if (!active) return
      setError(cause instanceof SignInRequired
        ? "Connectez-vous au portail pour consulter cette entrevue."
        : cause instanceof Error ? cause.message : "Impossible de charger cette entrevue.")
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [interviewId, reload])

  const groups = useMemo(() => {
    const sections = new Map<string, CompletedInterviewDetail["answers"]>()
    for (const answer of interview?.answers ?? []) {
      const answers = sections.get(answer.section) ?? []
      answers.push(answer)
      sections.set(answer.section, answers)
    }
    return [...sections.entries()]
  }, [interview])

  const header = interview ?? summary

  return (
    <main className="min-h-screen bg-[#f3f6ef] px-4 py-7 text-[#24351e] sm:px-8 sm:py-10">
      <div className="mx-auto max-w-4xl">
        <Link to="/interview-results" className="text-sm font-black text-[#5d861b]">← Résultats</Link>

        {header && (
          <header className="mt-4 flex items-center gap-5 rounded-3xl border border-[#dbe5d4] bg-white p-5 shadow-sm sm:p-7">
            <CandidateFacePhoto
              candidateId={header.candidateId}
              photoUrl={header.photoUrl}
              online={navigator.onLine}
              label={`Photo de ${header.candidateName}`}
              className="h-24 w-24 shrink-0 rounded-2xl sm:h-32 sm:w-32"
            />
            <div className="min-w-0">
              <p className="text-sm font-black uppercase tracking-[0.12em] text-[#668f20]">Entrevue terminée</p>
              <h1 className="mt-1 break-words text-2xl font-black leading-tight sm:text-4xl">{header.candidateName}</h1>
              <p className="mt-2 font-bold text-[#64715f]">
                {header.candidateNumber ? `Nº ${header.candidateNumber}` : "Numéro non disponible"}
              </p>
              {header.completedAt && (
                <p className="mt-1 text-sm font-semibold text-[#7b8677]">
                  {new Date(header.completedAt).toLocaleString("fr-CA")}
                </p>
              )}
            </div>
          </header>
        )}

        {loading ? (
          <p className="mt-6 rounded-2xl bg-white p-8 text-center font-bold">Chargement des résultats…</p>
        ) : error ? (
          <div className="mt-6 rounded-2xl border border-red-200 bg-white p-6 text-center">
            <p role="alert" className="font-bold text-red-800">{error}</p>
            <button type="button" onClick={() => {
              setLoading(true)
              setError("")
              setReload((value) => value + 1)
            }} className="mt-4 rounded-xl bg-[#4f7818] px-5 py-3 text-sm font-black text-white">
              Réessayer
            </button>
          </div>
        ) : interview ? (
          <div className="mt-6 space-y-6">
            {interview.generalInformationComment && (
              <section className="rounded-2xl border border-[#cfdcc5] bg-[#f8fbf5] p-5 sm:p-6">
                <h2 className="text-lg font-black">Commentaire général</h2>
                <p className="mt-2 whitespace-pre-wrap leading-7 text-[#53634e]">{interview.generalInformationComment}</p>
              </section>
            )}

            {groups.map(([section, answers]) => (
              <section key={section}>
                <h2 className="mb-3 text-xl font-black">{section}</h2>
                <div className="space-y-3">
                  {answers.map((answer) => (
                    <article key={answer.id} className="rounded-2xl border border-[#dbe5d4] bg-white p-5 shadow-sm">
                      <h3 className="font-bold leading-6 text-[#53634e]">{answer.question}</h3>
                      <p className="mt-3 whitespace-pre-wrap text-lg font-black leading-7">{displayValue(answer.value)}</p>
                    </article>
                  ))}
                </div>
              </section>
            ))}

            {groups.length === 0 && !interview.generalInformationComment && (
              <p className="rounded-2xl border border-[#dbe5d4] bg-white p-8 text-center font-bold">Aucun résultat détaillé n’est disponible.</p>
            )}
          </div>
        ) : null}
      </div>
    </main>
  )
}
