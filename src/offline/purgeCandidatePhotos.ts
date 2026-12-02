import { deleteAllCandidatePhotos } from "../api/candidatePhotos"
import { clearNativeCandidateNumbers, deleteAllNativeCandidatePhotoArchives } from "../native/nativeArchive"
import { clearCandidateFacePhotos } from "./candidateFacePhotos"
import { clearPendingCandidatePhotos } from "./candidatePhotoDb"
import { clearNearbyFacePhotos } from "./nearbyPhotoDb"
import { markCandidatePhotosPurged } from "./candidatePhotoPurgeState"
import { clearLocalCandidateNumbers } from "./interviewDb"
import { clearNearbyCandidateNumbers } from "./nearbyInterviewDb"
import { clearCandidateDecisionNumbers } from "./candidateDecisionDb"
import { clearCandidateNotesForNumberReset } from "./candidateNoteDb"

const CANDIDATE_OPTIONS_CACHE_KEY = "candidate-photo-options"

async function clearCachedPhotoResponses() {
  if (!("caches" in window)) return
  for (const cacheName of await caches.keys()) {
    const cache = await caches.open(cacheName)
    const requests = await cache.keys()
    await Promise.all(requests
      .filter(({ url }) => url.includes("candidate-pictures") || url.includes("/candidate-interviews/roster/"))
      .map((request) => cache.delete(request)))
  }
}

export async function purgeAllCandidatePhotos(pin: string) {
  if (pin !== "13415") throw new Error("NIP invalide.")

  markCandidatePhotosPurged()
  await deleteAllNativeCandidatePhotoArchives()
  await clearCandidateFacePhotos()
  await clearLocalCandidateNumbers()
  await Promise.all([
    clearPendingCandidatePhotos(),
    clearNearbyFacePhotos(),
    clearNearbyCandidateNumbers(),
    clearCandidateDecisionNumbers(),
    clearNativeCandidateNumbers(),
    clearCachedPhotoResponses(),
  ])
  clearCandidateNotesForNumberReset()
  try {
    localStorage.removeItem(CANDIDATE_OPTIONS_CACHE_KEY)
  } catch {
    // The IndexedDB and native copies were still removed.
  }

  if (!navigator.onLine) return { serverDeleted: null, candidateNumbersCleared: null }
  const result = await deleteAllCandidatePhotos(pin)
  return {
    serverDeleted: result.deletedPhotos,
    candidateNumbersCleared: result.clearedCandidateNumbers,
  }
}
