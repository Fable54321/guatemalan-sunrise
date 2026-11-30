import { useEffect, useState } from "react"
import type { RosterCandidate } from "../api/candidateRoster"
import { SignInRequired, signInForSync } from "../api/recruitmentSession"
import { refreshCandidateRoster } from "../offline/candidateRosterCache"
import { getCachedCandidateRoster } from "../offline/interviewDb"

const normalize = (text: string) =>
  text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase()

export default function CandidatePicker({
  online,
  onSelect,
}: {
  online: boolean
  onSelect: (candidate: RosterCandidate) => void
}) {
  const [candidates, setCandidates] = useState<RosterCandidate[]>([])
  const [query, setQuery] = useState("")
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [showSignIn, setShowSignIn] = useState(false)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [signingIn, setSigningIn] = useState(false)

  useEffect(() => {
    let active = true
    async function loadRoster() {
      const cached = await getCachedCandidateRoster().catch(() => null)
      if (!active) return
      if (cached) setCandidates(cached)
      if (!online) return

      try {
        const roster = await refreshCandidateRoster()
        if (!active) return
        setCandidates(roster)
        setNeedsSignIn(false)
        setLoadError("")
      } catch (error) {
        if (!active) return
        setNeedsSignIn(error instanceof SignInRequired)
        setLoadError(error instanceof Error ? error.message : "Impossible de charger la liste des candidats.")
      }
    }
    void loadRoster()
    return () => { active = false }
  }, [online])

  async function downloadAfterSignIn() {
    if (!online || signingIn || !username.trim() || !password) return
    setSigningIn(true)
    setLoadError("")
    try {
      await signInForSync(username.trim(), password)
      setCandidates(await refreshCandidateRoster())
      setNeedsSignIn(false)
      setShowSignIn(false)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Impossible de charger la liste des candidats.")
    } finally {
      setPassword("")
      setSigningIn(false)
    }
  }

  const searchTerms = normalize(query).trim().split(/\s+/).filter(Boolean)
  const matches = searchTerms.length === 0 ? [] : candidates.filter((candidate) => {
    const searchable = normalize(`${candidate.name} ${candidate.surname} ${candidate.id}`)
    return searchTerms.every((term) => searchable.includes(term))
  })

  return (
    <div className="space-y-2">
      <label htmlFor="candidate-search" className="block text-sm font-bold">Rechercher un candidat</label>
      <input
        id="candidate-search"
        type="search"
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault()
          if (event.key === "Escape") setQuery("")
        }}
        placeholder="Nom, prénom ou numéro"
        className="w-full rounded-xl border border-[#d9e3d2] bg-[#fbfcfa] px-4 py-3"
      />
      {matches.length > 0 && (
        <ul aria-label="Résultats de la recherche" className="max-h-64 divide-y divide-[#dfe8d8] overflow-y-auto rounded-xl border border-[#dfe8d8]">
          {matches.slice(0, 12).map((candidate) => (
            <li key={candidate.id}>
              <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#edf3e7] focus-visible:bg-[#edf3e7]" onClick={() => {
                onSelect(candidate)
                setQuery("")
              }}>
                <span>{candidate.name} {candidate.surname}</span>
                <span className="text-sm font-bold text-[#64715f]">#{candidate.id}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {candidates.length > 0 && searchTerms.length > 0 && matches.length === 0 && (
        <p role="status" className="text-sm text-[#64715f]">Aucun candidat trouvé.</p>
      )}
      {candidates.length === 0 && !online && (
        <p role="status" className="text-sm text-[#64715f]">Téléchargez la liste une première fois en ligne ou saisissez le candidat manuellement.</p>
      )}
      {online && needsSignIn && !showSignIn && (
        <button type="button" onClick={() => setShowSignIn(true)} className="text-sm font-bold text-[#486718] underline">
          Se connecter pour télécharger la liste
        </button>
      )}
      {online && loadError && (!needsSignIn || showSignIn) && (
        <p role="status" className="text-sm text-[#8a321c]">{loadError}</p>
      )}
      {online && showSignIn && (
        <fieldset
          className="grid gap-3 rounded-xl border border-[#dfe8d8] p-4 sm:grid-cols-2"
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
              event.preventDefault()
              void downloadAfterSignIn()
            }
          }}
        >
          <legend className="px-1 text-sm font-bold">Compte du portail</legend>
          <label className="grid gap-1 text-sm font-semibold">
            Nom d’utilisateur
            <input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} className="min-w-0 rounded-lg border border-[#dfe8d8] px-3 py-2" />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            Mot de passe
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="min-w-0 rounded-lg border border-[#dfe8d8] px-3 py-2" />
          </label>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button type="button" disabled={signingIn || !username.trim() || !password} onClick={() => void downloadAfterSignIn()} className="rounded-lg bg-[#5d861b] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {signingIn ? "Téléchargement…" : "Se connecter"}
            </button>
            <button type="button" disabled={signingIn} onClick={() => {
              setPassword("")
              setShowSignIn(false)
            }} className="px-3 py-2 text-sm font-bold">
              Annuler
            </button>
          </div>
        </fieldset>
      )}
    </div>
  )
}
