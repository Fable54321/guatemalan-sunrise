export type PendingCandidateFacePhotoSelection = {
  candidateId: number
  photoId: number
  updatedAt: string
}

const STORAGE_KEY = "vegibec:pending-candidate-face-photos"
const selectionsChanged = new EventTarget()

function readSelections() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]") as unknown
    if (!Array.isArray(value)) return []
    return value.filter((selection): selection is PendingCandidateFacePhotoSelection => {
      if (!selection || typeof selection !== "object") return false
      const item = selection as Partial<PendingCandidateFacePhotoSelection>
      return Number.isInteger(item.candidateId)
        && Number.isInteger(item.photoId)
        && typeof item.updatedAt === "string"
    })
  } catch {
    return []
  }
}

function writeSelections(selections: PendingCandidateFacePhotoSelection[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(selections))
  selectionsChanged.dispatchEvent(new Event("change"))
}

export function listPendingCandidateFacePhotoSelections() {
  return readSelections()
}

export function queueCandidateFacePhotoSelection(candidateId: number, photoId: number) {
  const selection = { candidateId, photoId, updatedAt: new Date().toISOString() }
  const selections = readSelections().filter((item) => item.candidateId !== candidateId)
  writeSelections([...selections, selection])
  return selection
}

export function removePendingCandidateFacePhotoSelection(candidateId: number, photoId: number) {
  const selections = readSelections()
  const remaining = selections.filter((item) => item.candidateId !== candidateId || item.photoId !== photoId)
  if (remaining.length !== selections.length) writeSelections(remaining)
}

export function clearPendingCandidateFacePhotoSelections() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } finally {
    selectionsChanged.dispatchEvent(new Event("change"))
  }
}

export function subscribeToPendingCandidateFacePhotoSelections(listener: () => void) {
  selectionsChanged.addEventListener("change", listener)
  return () => selectionsChanged.removeEventListener("change", listener)
}
