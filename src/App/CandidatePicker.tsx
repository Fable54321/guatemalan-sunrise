import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { candidateFullName, type RosterCandidate } from "../api/candidateRoster"
import { SignInRequired, signInForSync } from "../api/recruitmentSession"
import { getPendingCandidatePhotos, subscribeToPendingCandidatePhotos } from "../offline/candidatePhotoDb"
import { refreshCandidateRoster } from "../offline/candidateRosterCache"
import { getCachedCandidateRoster } from "../offline/interviewDb"
import CandidateFacePhoto from "./CandidateFacePhoto"
import { getNearbyFacePhotoCandidateIds, subscribeToNearbyFacePhotos } from "../offline/nearbyPhotoDb"
import { subscribeToCandidateFacePhotos } from "../offline/candidateFacePhotos"
import { userFacingError } from "../utils/userFacingError"
import { getLocalBlacklistedCandidateIds, subscribeToCandidateDecisions } from "../offline/candidateDecisionDb"
import { listNearbyInterviewMarkers, subscribeToNearbyInterviews } from "../offline/nearbyInterviewDb"

const normalize = (text: string) =>
  text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase()

function ExistingPhotosBadge() {
  return (
    <span
      role="img"
      aria-label="Photos déjà enregistrées"
      title="Photos déjà enregistrées"
      className="grid size-7 shrink-0 place-items-center rounded-full bg-[#e3efd5] text-[#4f7818]"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M8.5 6 10 4h4l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.5Z" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="12" cy="13" r="3.5" />
      </svg>
    </span>
  )
}

const INTERVIEW_PROGRESS_BADGES = [
  { code: "pascal", letter: "P", label: "Section Pascal/Anne-Marie terminée" },
  { code: "giovanna", letter: "G", label: "Section Giovanna terminée" },
  { code: "walter", letter: "W", label: "Section Walter terminée" },
] as const

function InterviewProgressBadges({ completed }: { completed: Set<string> }) {
  const badges = INTERVIEW_PROGRESS_BADGES.filter(({ code }) => completed.has(code))
  if (badges.length === 0) return null
  return (
    <span className="flex shrink-0 flex-wrap items-center gap-1.5" aria-label={badges.map(({ label }) => label).join(", ")}>
      {badges.map(({ code, letter, label }) => (
        <span
          key={code}
          title={label}
          aria-hidden="true"
          className="inline-flex items-center gap-1 rounded-full bg-[#e3efd5] px-2 py-1 text-sm font-black text-[#416414]"
        >
          {letter} <span className="text-[#4f7818]">✓</span>
        </span>
      ))}
    </span>
  )
}

export default function CandidatePicker({
  online,
  selectedName,
  selectedCandidateId,
  showFacePhotos = false,
  showInterviewProgress = false,
  sectionCode,
  searchByNumber = false,
  selectionHeader,
  canClearSelection = true,
  onSelect,
  onClear,
}: {
  online: boolean
  selectedName?: string
  selectedCandidateId?: number
  showFacePhotos?: boolean
  showInterviewProgress?: boolean
  sectionCode?: string
  searchByNumber?: boolean
  selectionHeader?: HTMLElement | null
  canClearSelection?: boolean
  onSelect: (candidate: RosterCandidate) => void
  onClear: () => void
}) {
  const [candidates, setCandidates] = useState<RosterCandidate[]>([])
  const [pendingNumbers, setPendingNumbers] = useState<Map<number, string>>(() => new Map())
  const [pendingPhotoCandidateIds, setPendingPhotoCandidateIds] = useState<Set<number>>(() => new Set())
  const [blacklistedCandidateIds, setBlacklistedCandidateIds] = useState<Set<number>>(() => new Set())
  const [localCompletedSections, setLocalCompletedSections] = useState<Map<number, Set<string>>>(() => new Map())
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [highlightedId, setHighlightedId] = useState<number>()
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [showSignIn, setShowSignIn] = useState(false)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [signingIn, setSigningIn] = useState(false)
  const inputId = useId()
  const listId = `${inputId}-options`
  const dropdownRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const clearButtonRef = useRef<HTMLButtonElement>(null)
  const restoreKeyboardFocus = useRef(false)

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
        setLoadError(userFacingError(error, "Impossible de charger la liste des candidats.", { hideNetworkErrorWhenOffline: true }))
      }
    }
    void loadRoster()
    return () => { active = false }
  }, [online])

  useEffect(() => {
    let latestRead = 0
    function loadPendingNumbers() {
      const read = ++latestRead
      void Promise.all([getPendingCandidatePhotos(), getCachedCandidateRoster(), getNearbyFacePhotoCandidateIds()]).then(([uploads, cached, nearbyIds]) => {
        if (read !== latestRead) return
        const numbers = new Map<number, string>()
        const photoCandidateIds = new Set<number>(nearbyIds)
        for (const upload of uploads) {
          if (upload.candidateId !== undefined) photoCandidateIds.add(upload.candidateId)
          if (upload.assignNumber && upload.candidateId !== undefined) {
            numbers.set(upload.candidateId, upload.candidateNumber)
          }
        }
        if (cached) setCandidates(cached)
        setPendingNumbers(numbers)
        setPendingPhotoCandidateIds(photoCandidateIds)
      }).catch(() => undefined)
    }
    loadPendingNumbers()
    const unsubscribes = [
      subscribeToPendingCandidatePhotos(loadPendingNumbers),
      subscribeToNearbyFacePhotos(loadPendingNumbers),
      subscribeToCandidateFacePhotos(loadPendingNumbers),
    ]
    return () => {
      latestRead += 1
      unsubscribes.forEach((unsubscribe) => unsubscribe())
    }
  }, [])

  useEffect(() => {
    const refresh = () => void getLocalBlacklistedCandidateIds()
      .then(setBlacklistedCandidateIds)
      .catch(() => undefined)
    refresh()
    return subscribeToCandidateDecisions(refresh)
  }, [])

  useEffect(() => {
    if (!showInterviewProgress) return
    let active = true
    const refresh = () => void listNearbyInterviewMarkers().then((markers) => {
      if (!active) return
      const completed = new Map<number, Set<string>>()
      for (const marker of markers) {
        const codes = completed.get(marker.candidateId) ?? new Set<string>()
        codes.add(marker.sectionCode)
        completed.set(marker.candidateId, codes)
      }
      setLocalCompletedSections(completed)
    }).catch(() => undefined)
    refresh()
    const unsubscribe = subscribeToNearbyInterviews(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [showInterviewProgress])

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !dropdownRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener("pointerdown", closeOutside)
    return () => document.removeEventListener("pointerdown", closeOutside)
  }, [open])

  useEffect(() => {
    if (open && highlightedId !== undefined) {
      document.getElementById(`${listId}-${highlightedId}`)?.scrollIntoView({ block: "nearest" })
    }
  }, [open, highlightedId, listId])

  useEffect(() => {
    if (!restoreKeyboardFocus.current) return
    restoreKeyboardFocus.current = false
    const element = selectedName ? clearButtonRef.current : inputRef.current
    element?.focus()
  }, [selectedName])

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
      setLoadError(userFacingError(error, "Impossible de charger la liste des candidats.", { hideNetworkErrorWhenOffline: true }))
    } finally {
      setPassword("")
      setSigningIn(false)
    }
  }

  const availableCandidates = candidates.filter((candidate) => !blacklistedCandidateIds.has(candidate.id))
  const assignedNumbers = new Set(availableCandidates.map((candidate) => candidate.candidate_number))
  const roster = availableCandidates.map((candidate) => {
    const number = pendingNumbers.get(candidate.id)
    if (candidate.candidate_number || !number || assignedNumbers.has(number)) return candidate
    return { ...candidate, candidate_number: number }
  })
  const completedSectionsFor = (candidate: RosterCandidate) => new Set([
    ...(candidate.completed_section_codes ?? []),
    ...(localCompletedSections.get(candidate.id) ?? []),
  ])

  const searchText = normalize(query).trim()
  const searchTerms = searchText.split(/\s+/).filter(Boolean)
  const matches = (searchTerms.length === 0 ? [...roster] : roster.filter((candidate) => {
    const name = normalize(candidateFullName(candidate))
    const number = searchByNumber ? normalize(candidate.candidate_number ?? "") : ""
    return searchTerms.every((term) => name.includes(term) || number.includes(term))
  })).sort((left, right) => {
    if (showInterviewProgress && sectionCode) {
      const completionDifference = Number(completedSectionsFor(left).has(sectionCode))
        - Number(completedSectionsFor(right).has(sectionCode))
      if (completionDifference !== 0) return completionDifference
    }
    const leftHasPhoto = Boolean(left.first_photo_url) || pendingPhotoCandidateIds.has(left.id)
    const rightHasPhoto = Boolean(right.first_photo_url) || pendingPhotoCandidateIds.has(right.id)
    const photoDifference = Number(rightHasPhoto) - Number(leftHasPhoto)
    if (photoDifference !== 0) return photoDifference
    const numberDifference = Number(Boolean(right.candidate_number)) - Number(Boolean(left.candidate_number))
    if (numberDifference !== 0) return numberDifference
    return candidateFullName(left).localeCompare(candidateFullName(right), "fr", { sensitivity: "base" })
  })
  if (searchByNumber && searchText) {
    const exactMatch = matches.findIndex((candidate) => normalize(candidate.candidate_number ?? "") === searchText)
    if (exactMatch > 0) matches.unshift(...matches.splice(exactMatch, 1))
  }
  const highlightedIndex = matches.findIndex((candidate) => candidate.id === highlightedId)
  const listOpen = open && candidates.length > 0

  function selectCandidate(candidate: RosterCandidate) {
    setOpen(false)
    setHighlightedId(undefined)
    setQuery("")
    onSelect(candidate)
  }

  if (selectedName) {
    const selectedCandidate = roster.find((candidate) => candidate.id === selectedCandidateId)
    const selectedNumber = selectedCandidate?.candidate_number
    const selectedHasPhotos = Boolean(selectedCandidate?.first_photo_url)
      || (selectedCandidateId !== undefined && pendingPhotoCandidateIds.has(selectedCandidateId))
    const selectedCompletedSections = selectedCandidate
      ? completedSectionsFor(selectedCandidate)
      : new Set<string>()
    const selection = (
      <div
        role={selectionHeader ? "group" : undefined}
        aria-label={selectionHeader ? "Candidat sélectionné" : undefined}
        className={selectionHeader
          ? "mt-2 flex items-center justify-between gap-4 border-t border-[#dce7d3] pt-2"
          : "flex items-center justify-between gap-4 rounded-2xl border border-[#bfd49f] bg-[#eaf4db] px-4 py-3.5 sm:px-5"}
      >
        <div className="flex min-w-0 items-center gap-3">
          {showFacePhotos && (
            <CandidateFacePhoto
              candidateId={selectedCandidateId}
              photoUrl={selectedCandidate?.first_photo_url}
              online={online}
              className={selectionHeader ? "size-20 shrink-0 rounded-full sm:size-24" : "h-14 w-14 shrink-0 rounded-xl"}
            />
          )}
          <div className="min-w-0">
            {!selectionHeader && <p className="text-lg font-bold text-[#486718]">Candidat sélectionné</p>}
            <div className="flex items-center gap-2">
              <p className={selectionHeader
                ? "break-words text-2xl leading-tight font-black text-[#24351e] sm:text-3xl"
                : "mt-1 break-words text-2xl font-black leading-tight text-[#24351e] sm:text-3xl"}>{selectedName}</p>
              {selectedHasPhotos && <ExistingPhotosBadge />}
              {showInterviewProgress && <InterviewProgressBadges completed={selectedCompletedSections} />}
            </div>
            {selectedNumber && <p className="text-xl font-bold text-[#486718]">Nº {selectedNumber}</p>}
          </div>
        </div>
        {canClearSelection && <button
          ref={clearButtonRef}
          type="button"
          aria-label="Annuler la sélection du candidat"
          onClick={(event) => {
            restoreKeyboardFocus.current = event.detail === 0
            onClear()
          }}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[#bfd49f] bg-white text-[#486718] hover:bg-[#f5f9ef] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#668f20]"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>}
      </div>
    )
    return selectionHeader ? createPortal(selection, selectionHeader) : selection
  }

  return (
    <div className="space-y-3">
      <label htmlFor={inputId} className="block text-xl font-bold">Rechercher un candidat</label>
      <p className="flex items-start gap-2 rounded-lg bg-[#f3f6ef] px-3 py-2 text-sm font-medium leading-5 text-[#687565]">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0 text-[#668f20]" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" strokeLinecap="round" />
        </svg>
        <span>
          Un numéro ou une photo manquants viennent probablement d’une synchronisation Bluetooth incomplète. Rapprochez les tablettes et laissez-les se synchroniser.
        </span>
      </p>
      <div
        ref={dropdownRef}
        className="relative"
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
        }}
      >
        <div className="flex rounded-xl border border-[#d9e3d2] bg-[#fbfcfa] focus-within:border-[#668f20] focus-within:ring-2 focus-within:ring-[#668f20]/20">
          <input
            ref={inputRef}
            id={inputId}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={listOpen}
            aria-controls={listOpen ? listId : undefined}
            aria-activedescendant={listOpen && highlightedIndex >= 0 ? `${listId}-${highlightedId}` : undefined}
            autoComplete="off"
            value={query}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value)
              setHighlightedId(undefined)
              setOpen(true)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                setOpen(true)
                const direction = event.key === "ArrowDown" ? 1 : -1
                const index = highlightedIndex < 0
                  ? (direction === 1 ? 0 : matches.length - 1)
                  : Math.max(0, Math.min(highlightedIndex + direction, matches.length - 1))
                setHighlightedId(matches[index]?.id)
              }
              if (event.key === "Enter") {
                event.preventDefault()
                const candidate = matches[highlightedIndex] ?? (matches.length === 1 ? matches[0] : undefined)
                if (listOpen && candidate) {
                  restoreKeyboardFocus.current = true
                  selectCandidate(candidate)
                }
              }
              if (event.key === "Escape" && listOpen) {
                event.preventDefault()
                setOpen(false)
                setHighlightedId(undefined)
              }
            }}
            placeholder={searchByNumber ? "Prénom, nom ou numéro" : "Prénom ou nom"}
            className="min-w-0 flex-1 rounded-l-xl px-5 py-5 text-2xl outline-none"
          />
          <button
            type="button"
            aria-expanded={listOpen}
            aria-controls={listOpen ? listId : undefined}
            aria-label={listOpen ? "Fermer la liste des candidats" : "Afficher la liste des candidats"}
            disabled={candidates.length === 0}
            onClick={() => {
              if (listOpen) setOpen(false)
              else {
                setQuery("")
                setHighlightedId(undefined)
                setOpen(true)
                inputRef.current?.blur()
              }
            }}
            className="grid w-16 shrink-0 place-items-center rounded-r-xl border-l border-[#d9e3d2] text-[#486718] hover:bg-[#edf3e7] disabled:opacity-40"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className={`h-5 w-5 ${listOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        </div>
        {listOpen && (
          <div className="absolute top-full z-20 mt-1 w-full rounded-xl border border-[#d9e3d2] bg-white shadow-lg">
            <ul id={listId} role="listbox" aria-label="Liste des candidats" className="max-h-96 divide-y divide-[#dfe8d8] overflow-y-auto overscroll-contain rounded-xl">
              {matches.map((candidate, index) => (
                <li
                  key={candidate.id}
                  id={`${listId}-${candidate.id}`}
                  role="option"
                  aria-selected={index === highlightedIndex}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    selectCandidate(candidate)
                    inputRef.current?.blur()
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-3 px-5 py-4 text-xl hover:bg-[#edf3e7] ${index === highlightedIndex ? "bg-[#edf3e7]" : ""}`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {showFacePhotos && (
                      <CandidateFacePhoto
                        candidateId={candidate.id}
                        photoUrl={candidate.first_photo_url}
                        online={online}
                        className="h-14 w-14 shrink-0 rounded-lg"
                      />
                    )}
                    <span className="break-words">{candidateFullName(candidate)}</span>
                    {showInterviewProgress && (
                      <InterviewProgressBadges completed={completedSectionsFor(candidate)} />
                    )}
                    {(Boolean(candidate.first_photo_url) || pendingPhotoCandidateIds.has(candidate.id)) && (
                      <ExistingPhotosBadge />
                    )}
                  </div>
                  {candidate.candidate_number && <span className="text-xl font-bold text-[#64715f]">Nº {candidate.candidate_number}</span>}
                </li>
              ))}
            </ul>
            {matches.length === 0 && (
              <p role="status" className="px-5 py-4 text-xl text-[#64715f]">Aucun candidat trouvé.</p>
            )}
          </div>
        )}
      </div>
      {candidates.length === 0 && !online && (
        <p role="status" className="text-xl text-[#64715f]">Téléchargez la liste une première fois en ligne ou saisissez le candidat manuellement.</p>
      )}
      {online && needsSignIn && !showSignIn && (
        <button type="button" onClick={() => setShowSignIn(true)} className="text-xl font-bold text-[#486718] underline">
          Se connecter pour télécharger la liste
        </button>
      )}
      {online && loadError && (!needsSignIn || showSignIn) && (
        <p role="status" className="text-xl text-[#8a321c]">{loadError}</p>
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
          <legend className="px-1 text-xl font-bold">Compte du portail</legend>
          <label className="grid gap-1 text-xl font-semibold">
            Nom d’utilisateur
            <input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} className="min-w-0 rounded-lg border border-[#dfe8d8] px-4 py-3 text-xl" />
          </label>
          <label className="grid gap-1 text-xl font-semibold">
            Mot de passe
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="min-w-0 rounded-lg border border-[#dfe8d8] px-4 py-3 text-xl" />
          </label>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button type="button" disabled={signingIn || !username.trim() || !password} onClick={() => void downloadAfterSignIn()} className="rounded-lg bg-[#5d861b] px-5 py-3 text-xl font-bold text-white disabled:opacity-50">
              {signingIn ? "Téléchargement…" : "Se connecter"}
            </button>
            <button type="button" disabled={signingIn} onClick={() => {
              setPassword("")
              setShowSignIn(false)
            }} className="px-4 py-3 text-xl font-bold">
              Annuler
            </button>
          </div>
        </fieldset>
      )}
    </div>
  )
}
