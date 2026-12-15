import { deleteAllNativeRecruitmentArchives } from "../native/nativeArchive"
import { clearAllCandidateDecisions } from "./candidateDecisionDb"
import { clearPendingCandidateFacePhotoSelections } from "./candidateFacePhotoSelectionDb"
import { clearCandidateFacePhotos } from "./candidateFacePhotos"
import { clearPendingCandidatePhotos, clearServerSyncedCandidatePhotoUploads } from "./candidatePhotoDb"
import { markCandidatePhotosPurged, setTabletResetInProgress } from "./candidatePhotoPurgeState"
import { clearCandidateNotesForNumberReset } from "./candidateNoteDb"
import { clearTabletInterviewWorkData } from "./interviewDb"
import { clearAllNearbyInterviews } from "./nearbyInterviewDb"
import { clearNearbyFacePhotos } from "./nearbyPhotoDb"
import { clearPendingCandidateNumberChanges } from "./candidateNumberDb"

const LOCAL_STORAGE_WORK_KEYS = [
  "candidate-photo-options",
  "vegibec:last-successful-server-sync",
  "vegibec:interview-section-backfill-v1",
]

async function clearCachedRecruitmentResponses() {
  if (!("caches" in window)) return
  for (const cacheName of await caches.keys()) {
    const cache = await caches.open(cacheName)
    const requests = await cache.keys()
    await Promise.all(requests
      .filter(({ url }) => url.includes("candidate-pictures")
        || url.includes("/candidate-interviews")
        || url.includes("/candidate-photos"))
      .map((request) => cache.delete(request)))
  }
}

export async function purgeAllTabletWork(pin: string) {
  if (pin !== "13415") throw new Error("NIP invalide.")

  setTabletResetInProgress(true)
  try {
    markCandidatePhotosPurged()
    clearServerSyncedCandidatePhotoUploads()
    await Promise.all([
      deleteAllNativeRecruitmentArchives(),
      clearTabletInterviewWorkData(),
      clearPendingCandidatePhotos(),
      clearCandidateFacePhotos(),
      clearNearbyFacePhotos(),
      clearAllNearbyInterviews(),
      clearAllCandidateDecisions(),
      clearCachedRecruitmentResponses(),
    ])
    clearCandidateNotesForNumberReset()
    clearPendingCandidateFacePhotoSelections()
    clearPendingCandidateNumberChanges()
    try {
      LOCAL_STORAGE_WORK_KEYS.forEach((key) => localStorage.removeItem(key))
    } catch {
      // IndexedDB, native archives, and Cache Storage were still cleared.
    }
    return { localCleared: true }
  } finally {
    setTabletResetInProgress(false)
  }
}
