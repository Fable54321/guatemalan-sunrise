const CANDIDATE_PHOTO_PURGE_CUTOFF_KEY = "vegibec:candidate-photo-purge-cutoff"

export function photoPredatesLastPurge(createdAt: string) {
  try {
    const cutoff = Date.parse(localStorage.getItem(CANDIDATE_PHOTO_PURGE_CUTOFF_KEY) ?? "")
    const created = Date.parse(createdAt)
    return Number.isFinite(cutoff) && Number.isFinite(created) && created <= cutoff
  } catch {
    return false
  }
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
