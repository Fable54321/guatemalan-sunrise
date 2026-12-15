const NOTES_KEY = "candidate-notes"
const PENDING_NOTES_KEY = "candidate-notes-pending"
const NOTES_MIGRATED_KEY = "candidate-notes-server-migrated"
const pendingNotesChanged = new EventTarget()

type CandidateNotes = Record<string, string>

export const candidateNoteKey = (candidateId: number | undefined, candidateNumber: string) =>
  candidateId === undefined ? `number:${candidateNumber}` : `id:${candidateId}`

function readNotes(key: string): CandidateNotes {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) || "{}")
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {}
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
  } catch {
    return {}
  }
}

export const readCandidateNotes = () => readNotes(NOTES_KEY)
export const readPendingCandidateNotes = () => readNotes(PENDING_NOTES_KEY)

export function cacheCandidateNotes(notes: CandidateNotes) {
  localStorage.setItem(NOTES_KEY, JSON.stringify(notes))
}

function writePendingNotes(notes: CandidateNotes) {
  localStorage.setItem(PENDING_NOTES_KEY, JSON.stringify(notes))
  pendingNotesChanged.dispatchEvent(new Event("change"))
}

export function migrateLegacyCandidateNotes() {
  try {
    if (localStorage.getItem(NOTES_MIGRATED_KEY)) return
    const legacyNotes = Object.entries(readCandidateNotes()).filter(([, note]) => note.trim())
    if (legacyNotes.length > 0) {
      const pending = { ...Object.fromEntries(legacyNotes), ...readPendingCandidateNotes() }
      localStorage.setItem(PENDING_NOTES_KEY, JSON.stringify(pending))
    }
    localStorage.setItem(NOTES_MIGRATED_KEY, "true")
    if (legacyNotes.length > 0) pendingNotesChanged.dispatchEvent(new Event("change"))
  } catch {
    // Keep the legacy notes available if local storage cannot be updated.
  }
}

export function queueCandidateNote(candidateKey: string, note: string) {
  writePendingNotes({ ...readPendingCandidateNotes(), [candidateKey]: note })
}

export function acknowledgeCandidateNote(candidateKey: string, note: string) {
  const pending = readPendingCandidateNotes()
  if (pending[candidateKey] !== note) return false
  delete pending[candidateKey]
  writePendingNotes(pending)
  return true
}

export function moveCandidateNotes(
  previousNumber: string,
  candidateNumber: string,
  candidateId?: number,
) {
  // Current notes are keyed by candidate ID, so changing a number does not
  // move them. Only migrate the legacy number-keyed format when no ID exists.
  if (candidateId !== undefined) return
  if (!previousNumber || previousNumber === candidateNumber) return
  const cached = readCandidateNotes()
  if (Object.hasOwn(cached, previousNumber)) {
    cached[candidateNumber] = cached[previousNumber]
    delete cached[previousNumber]
    cacheCandidateNotes(cached)
  }
  const pending = readPendingCandidateNotes()
  if (Object.hasOwn(pending, previousNumber)) {
    pending[candidateNumber] = pending[previousNumber]
    delete pending[previousNumber]
    writePendingNotes(pending)
  }
}

export function subscribeToPendingCandidateNotes(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === PENDING_NOTES_KEY || event.key === null) listener()
  }
  pendingNotesChanged.addEventListener("change", listener)
  window.addEventListener("storage", onStorage)
  return () => {
    pendingNotesChanged.removeEventListener("change", listener)
    window.removeEventListener("storage", onStorage)
  }
}

export function clearCandidateNotesForNumberReset() {
  try {
    localStorage.removeItem(NOTES_KEY)
    localStorage.removeItem(PENDING_NOTES_KEY)
    localStorage.removeItem(NOTES_MIGRATED_KEY)
  } finally {
    pendingNotesChanged.dispatchEvent(new Event("change"))
  }
}
