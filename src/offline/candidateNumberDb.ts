export type PendingCandidateNumberChange = {
  candidateId: number
  candidateNumber: string
  previousCandidateNumber?: string
  updatedAt: string
  lastError?: string
}

const STORAGE_KEY = "vegibec:pending-candidate-number-changes"
const changesUpdated = new EventTarget()

export function listPendingCandidateNumberChanges() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]") as unknown
    if (!Array.isArray(value)) return []
    return value.filter((item): item is PendingCandidateNumberChange => Boolean(
      item &&
      typeof item === "object" &&
      typeof (item as PendingCandidateNumberChange).candidateId === "number" &&
      typeof (item as PendingCandidateNumberChange).candidateNumber === "string" &&
      typeof (item as PendingCandidateNumberChange).updatedAt === "string",
    ))
  } catch {
    return []
  }
}

function writeChanges(changes: PendingCandidateNumberChange[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(changes))
  changesUpdated.dispatchEvent(new Event("change"))
}

export function queueCandidateNumberChange(change: PendingCandidateNumberChange) {
  writeChanges([
    ...listPendingCandidateNumberChanges().filter((item) => item.candidateId !== change.candidateId),
    change,
  ])
}

export function removePendingCandidateNumberChange(candidateId: number, updatedAt: string) {
  const current = listPendingCandidateNumberChanges()
  const next = current.filter((item) =>
    item.candidateId !== candidateId || item.updatedAt !== updatedAt,
  )
  if (next.length !== current.length) writeChanges(next)
}

export function clearPendingCandidateNumberChanges() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Other local work can still be cleared if localStorage is unavailable.
  }
  changesUpdated.dispatchEvent(new Event("change"))
}

export function subscribeToPendingCandidateNumberChanges(listener: () => void) {
  changesUpdated.addEventListener("change", listener)
  return () => changesUpdated.removeEventListener("change", listener)
}
