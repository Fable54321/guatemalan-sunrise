const CANDIDATE_PHOTO_PURGE_CUTOFF_KEY = "vegibec:candidate-photo-purge-cutoff"
const TABLET_RESET_IN_PROGRESS_KEY = "vegibec:tablet-reset-in-progress"

export function tabletResetInProgress() {
  try {
    return localStorage.getItem(TABLET_RESET_IN_PROGRESS_KEY) === "true"
  } catch {
    return false
  }
}

export function setTabletResetInProgress(inProgress: boolean) {
  try {
    if (inProgress) localStorage.setItem(TABLET_RESET_IN_PROGRESS_KEY, "true")
    else localStorage.removeItem(TABLET_RESET_IN_PROGRESS_KEY)
  } catch {
    // The reset can still proceed using IndexedDB and native storage.
  }
}

export function getCandidateDataPurgeCutoff() {
  try {
    const value = localStorage.getItem(CANDIDATE_PHOTO_PURGE_CUTOFF_KEY)
    return value && Number.isFinite(Date.parse(value)) ? value : null
  } catch {
    return null
  }
}

export const candidateDataPurgeIsActive = () => getCandidateDataPurgeCutoff() !== null

export function photoPredatesLastPurge(createdAt: string) {
  const cutoffValue = getCandidateDataPurgeCutoff()
  if (!cutoffValue) return false
  const cutoff = Date.parse(cutoffValue)
  const created = Date.parse(createdAt)
  return !Number.isFinite(created) || created <= cutoff
}

export function markCandidatePhotosPurged() {
  const purgedAt = new Date().toISOString()
  try {
    localStorage.setItem(CANDIDATE_PHOTO_PURGE_CUTOFF_KEY, purgedAt)
  } catch {
    // IndexedDB and native storage can still be cleared when localStorage is unavailable.
  }
  return purgedAt
}
