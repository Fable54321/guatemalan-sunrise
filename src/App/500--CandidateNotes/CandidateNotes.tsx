import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import {
  getCandidateOptions,
  saveCandidateNote,
  type CandidateOption,
} from "../../api/candidatePhotos"
import { getPendingCandidatePhotos } from "../../offline/candidatePhotoDb"
import CandidateFacePhoto from "../CandidateFacePhoto"

const CANDIDATE_CACHE_KEY = "candidate-photo-options"
const CANDIDATE_NOTES_KEY = "candidate-notes"
const PENDING_NOTES_KEY = "candidate-notes-pending"
const NOTES_MIGRATED_KEY = "candidate-notes-server-migrated"

type CandidateNotes = Record<string, string>
type LocalPhotoUrls = Record<string, string>
type SaveStatus = Record<string, "saving" | "saved" | "pending" | "error">

function readJson<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "") as T
  } catch {
    return fallback
  }
}

const readCandidates = () => readJson<CandidateOption[]>(CANDIDATE_CACHE_KEY, [])
const readNotes = () => readJson<CandidateNotes>(CANDIDATE_NOTES_KEY, {})
const readPendingNotes = () => readJson<CandidateNotes>(PENDING_NOTES_KEY, {})

function writeNotes(key: string, notes: CandidateNotes) {
  localStorage.setItem(key, JSON.stringify(notes))
}

export default function CandidateNotesPage() {
  const [candidates, setCandidates] = useState<CandidateOption[]>(readCandidates)
  const [notes, setNotes] = useState<CandidateNotes>(readNotes)
  const [localPhotos, setLocalPhotos] = useState<LocalPhotoUrls>({})
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({})
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(() => navigator.onLine)
  const [online, setOnline] = useState(() => navigator.onLine)
  const saveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const syncNote = useCallback(async (candidateNumber: string, note: string) => {
    if (!navigator.onLine) {
      setSaveStatus((current) => ({ ...current, [candidateNumber]: "pending" }))
      return
    }

    setSaveStatus((current) => ({ ...current, [candidateNumber]: "saving" }))
    try {
      await saveCandidateNote(candidateNumber, note)
      const pending = readPendingNotes()
      if (pending[candidateNumber] === note) {
        delete pending[candidateNumber]
        writeNotes(PENDING_NOTES_KEY, pending)
        setSaveStatus((current) => ({ ...current, [candidateNumber]: "saved" }))
      } else {
        setSaveStatus((current) => ({ ...current, [candidateNumber]: "pending" }))
      }
    } catch {
      setSaveStatus((current) => ({ ...current, [candidateNumber]: "error" }))
    }
  }, [])

  const syncPendingNotes = useCallback(() => {
    for (const [candidateNumber, note] of Object.entries(readPendingNotes())) {
      void syncNote(candidateNumber, note)
    }
  }, [syncNote])

  useEffect(() => {
    const timers = saveTimers.current
    const existingNotes = readNotes()
    if (!localStorage.getItem(NOTES_MIGRATED_KEY)) {
      const pending = { ...readPendingNotes() }
      for (const [candidateNumber, note] of Object.entries(existingNotes)) {
        if (note.trim()) pending[candidateNumber] = note
      }
      writeNotes(PENDING_NOTES_KEY, pending)
      localStorage.setItem(NOTES_MIGRATED_KEY, "true")
    }

    let active = true
    const objectUrls: string[] = []

    void getPendingCandidatePhotos().then((uploads) => {
      if (!active) return
      const urls: LocalPhotoUrls = {}
      for (const upload of uploads.reverse()) {
        const key = upload.candidateId !== undefined ? `id:${upload.candidateId}` : `number:${upload.candidateNumber}`
        if (!urls[key] && upload.photos[0]) {
          const url = URL.createObjectURL(upload.photos[0])
          urls[key] = url
          objectUrls.push(url)
        }
      }
      setLocalPhotos(urls)
    }).catch(() => undefined)

    if (navigator.onLine) {
      void getCandidateOptions().then((options) => {
        if (!active) return
        const pending = readPendingNotes()
        const mergedNotes = Object.fromEntries(options.map((candidate) => [
          candidate.candidateNumber,
          pending[candidate.candidateNumber] ?? candidate.note,
        ]))
        setCandidates(options)
        setNotes(mergedNotes)
        localStorage.setItem(CANDIDATE_CACHE_KEY, JSON.stringify(options))
        writeNotes(CANDIDATE_NOTES_KEY, mergedNotes)
        syncPendingNotes()
      }).catch(() => undefined).finally(() => {
        if (active) setLoading(false)
      })
    }

    const handleOnline = () => {
      setOnline(true)
      syncPendingNotes()
    }
    const handleOffline = () => setOnline(false)
    window.addEventListener("online", handleOnline)
    window.addEventListener("offline", handleOffline)

    return () => {
      active = false
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("offline", handleOffline)
      objectUrls.forEach((url) => URL.revokeObjectURL(url))
      timers.forEach((timer) => clearTimeout(timer))
    }
  }, [syncPendingNotes])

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
      writeNotes(CANDIDATE_NOTES_KEY, updated)
      return updated
    })

    const pending = { ...readPendingNotes(), [candidateNumber]: note }
    writeNotes(PENDING_NOTES_KEY, pending)
    setSaveStatus((current) => ({ ...current, [candidateNumber]: "pending" }))

    const currentTimer = saveTimers.current.get(candidateNumber)
    if (currentTimer) clearTimeout(currentTimer)
    saveTimers.current.set(candidateNumber, setTimeout(() => {
      saveTimers.current.delete(candidateNumber)
      void syncNote(candidateNumber, note)
    }, 700))
  }

  return (
    <main className="min-h-screen bg-[#f3f6ef] px-4 py-7 text-[#24351e] sm:px-8 sm:py-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-7 flex items-center justify-between gap-4">
          <div>
            <Link to="/" className="mb-2 inline-block text-sm font-black text-[#5d861b]">← Accueil</Link>
            <h1 className="text-3xl font-black tracking-tight sm:text-5xl">Notes des candidats</h1>
            <p className="mt-2 font-semibold text-[#64715f]">Les notes et les photos sont synchronisées avec le serveur.</p>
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
              const localKey = candidate.candidateId !== undefined ? `id:${candidate.candidateId}` : `number:${candidate.candidateNumber}`
              const facePhotoUrl = candidate.firstPhotoUrl || candidate.photoUrls?.[0] || localPhotos[localKey]
              const extraPhotoUrls = candidate.photoUrls?.slice(1) ?? []
              const status = saveStatus[candidate.candidateNumber]
              return (
                <article key={candidate.candidateNumber} className="grid gap-5 rounded-[1.5rem] border border-[#dbe5d4] bg-white p-4 shadow-[0_10px_30px_rgba(43,70,28,0.10)] sm:grid-cols-[13rem_1fr] sm:p-5">
                  <div>
                    <CandidateFacePhoto
                      candidateId={candidate.candidateId}
                      photoUrl={facePhotoUrl}
                      online={online}
                      label={`Photo de face de ${candidate.candidateName}`}
                      className="aspect-[4/3] rounded-2xl"
                    />
                    {extraPhotoUrls.length > 0 && (
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        {extraPhotoUrls.map((photoUrl, index) => (
                          <img
                            key={photoUrl}
                            src={photoUrl}
                            alt={`Photo ${index + 2} de ${candidate.candidateName}`}
                            className="aspect-square w-full rounded-xl object-cover"
                          />
                        ))}
                      </div>
                    )}
                    <p className="mt-3 text-center text-4xl font-black leading-none text-[#4f7818]">#{candidate.candidateNumber}</p>
                    <p className="mt-2 text-center text-base font-extrabold">{candidate.candidateName}</p>
                  </div>

                  <label className="flex min-h-52 flex-col">
                    <span className="mb-2 flex items-center justify-between gap-3 text-sm font-black uppercase tracking-wide text-[#64715f]">
                      <span>Notes</span>
                      <span className="normal-case tracking-normal" aria-live="polite">
                        {status === "saving" && "Enregistrement…"}
                        {status === "saved" && "Enregistré"}
                        {status === "pending" && "En attente de synchronisation"}
                        {status === "error" && "Erreur — en attente d’une nouvelle tentative"}
                      </span>
                    </span>
                    <textarea
                      value={notes[candidate.candidateNumber] || ""}
                      maxLength={10000}
                      onChange={(event) => updateNote(candidate.candidateNumber, event.target.value)}
                      onBlur={() => {
                        const timer = saveTimers.current.get(candidate.candidateNumber)
                        if (timer) clearTimeout(timer)
                        saveTimers.current.delete(candidate.candidateNumber)
                        const note = notes[candidate.candidateNumber] || ""
                        void syncNote(candidate.candidateNumber, note)
                      }}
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
