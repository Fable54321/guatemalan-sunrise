import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { getCandidateOptions, type CandidateOption } from "../../api/candidatePhotos"
import { getPendingCandidatePhotos } from "../../offline/candidatePhotoDb"

const CANDIDATE_CACHE_KEY = "candidate-photo-options"
const CANDIDATE_NOTES_KEY = "candidate-notes"

type CandidateNotes = Record<string, string>
type LocalPhotoUrls = Record<string, string>

function readCandidates() {
  try {
    return JSON.parse(localStorage.getItem(CANDIDATE_CACHE_KEY) || "[]") as CandidateOption[]
  } catch {
    return []
  }
}

function readNotes() {
  try {
    return JSON.parse(localStorage.getItem(CANDIDATE_NOTES_KEY) || "{}") as CandidateNotes
  } catch {
    return {}
  }
}

export default function CandidateNotes() {
  const [candidates, setCandidates] = useState<CandidateOption[]>(readCandidates)
  const [notes, setNotes] = useState<CandidateNotes>(readNotes)
  const [localPhotos, setLocalPhotos] = useState<LocalPhotoUrls>({})
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    const objectUrls: string[] = []

    void getPendingCandidatePhotos().then((uploads) => {
      if (!active) return
      const urls: LocalPhotoUrls = {}
      for (const upload of uploads) {
        if (!urls[upload.candidateNumber] && upload.photos[0]) {
          const url = URL.createObjectURL(upload.photos[0])
          urls[upload.candidateNumber] = url
          objectUrls.push(url)
        }
      }
      setLocalPhotos(urls)
    }).catch(() => undefined)

    if (!navigator.onLine) {
      setLoading(false)
    } else {
      void getCandidateOptions().then((options) => {
        if (!active) return
        setCandidates(options)
        localStorage.setItem(CANDIDATE_CACHE_KEY, JSON.stringify(options))
      }).catch(() => undefined).finally(() => {
        if (active) setLoading(false)
      })
    }

    return () => {
      active = false
      objectUrls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  const visibleCandidates = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    if (!query) return candidates
    return candidates.filter((candidate) =>
      candidate.candidateNumber.toLocaleLowerCase().includes(query)
      || candidate.candidateName.toLocaleLowerCase().includes(query),
    )
  }, [candidates, search])

  const updateNote = (candidateNumber: string, note: string) => {
    setNotes((current) => {
      const updated = { ...current, [candidateNumber]: note }
      localStorage.setItem(CANDIDATE_NOTES_KEY, JSON.stringify(updated))
      return updated
    })
  }

  return (
    <main className="min-h-screen bg-[#f3f6ef] px-4 py-7 text-[#24351e] sm:px-8 sm:py-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-7 flex items-center justify-between gap-4">
          <div>
            <Link to="/" className="mb-2 inline-block text-sm font-black text-[#5d861b]">← Accueil</Link>
            <h1 className="text-3xl font-black tracking-tight sm:text-5xl">Notes des candidats</h1>
            <p className="mt-2 font-semibold text-[#64715f]">Les notes sont enregistrées automatiquement sur cet appareil.</p>
          </div>
        </div>

        <label className="mb-7 block">
          <span className="sr-only">Rechercher par nom ou numéro</span>
          <div className="flex items-center gap-3 rounded-2xl border border-[#cfddc5] bg-white px-4 shadow-sm focus-within:border-[#668f20] focus-within:ring-4 focus-within:ring-[#668f20]/15">
            <span aria-hidden="true" className="text-xl">⌕</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Rechercher par nom ou numéro…"
              className="min-w-0 flex-1 bg-transparent py-4 text-lg font-bold outline-none placeholder:font-semibold placeholder:text-[#8a9785]"
            />
          </div>
        </label>

        {loading && candidates.length === 0 ? (
          <p className="rounded-2xl bg-white p-6 text-center font-bold">Chargement des candidats…</p>
        ) : visibleCandidates.length === 0 ? (
          <p className="rounded-2xl bg-white p-6 text-center font-bold">
            {search ? "Aucun candidat ne correspond à cette recherche." : "Aucun candidat disponible."}
          </p>
        ) : (
          <section className="space-y-5" aria-label="Liste des candidats">
            {visibleCandidates.map((candidate) => {
              const photoUrl = candidate.firstPhotoUrl || localPhotos[candidate.candidateNumber]
              return (
                <article key={candidate.candidateNumber} className="grid gap-5 rounded-[1.5rem] border border-[#dbe5d4] bg-white p-4 shadow-[0_10px_30px_rgba(43,70,28,0.10)] sm:grid-cols-[13rem_1fr] sm:p-5">
                  <div>
                    <div className="aspect-[4/3] overflow-hidden rounded-2xl bg-[#e8eee3]">
                      {photoUrl ? (
                        <img src={photoUrl} alt={`Première photo de ${candidate.candidateName}`} className="h-full w-full object-cover" />
                      ) : (
                        <div className="grid h-full place-items-center px-4 text-center text-sm font-black text-[#7c8977]">Photo non disponible</div>
                      )}
                    </div>
                    <p className="mt-3 text-center text-4xl font-black leading-none text-[#4f7818]">#{candidate.candidateNumber}</p>
                    <p className="mt-2 text-center text-base font-extrabold">{candidate.candidateName}</p>
                  </div>

                  <label className="flex min-h-52 flex-col">
                    <span className="mb-2 text-sm font-black uppercase tracking-wide text-[#64715f]">Notes</span>
                    <textarea
                      value={notes[candidate.candidateNumber] || ""}
                      onChange={(event) => updateNote(candidate.candidateNumber, event.target.value)}
                      placeholder={`Écrire une note sur ${candidate.candidateName}…`}
                      className="min-h-44 flex-1 resize-y rounded-2xl border border-[#cfddc5] bg-[#fbfcfa] p-4 text-base font-semibold leading-relaxed outline-none transition focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/15"
                    />
                  </label>
                </article>
              )
            })}
          </section>
        )}
      </div>
    </main>
  )
}
