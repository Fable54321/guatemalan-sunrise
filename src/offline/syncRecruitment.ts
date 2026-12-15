import { isNativeArchiveAvailable } from "../native/nativeArchive"
import { syncNativeArchive } from "../native/syncNativeArchive"
import { getPendingInterviews } from "./interviewDb"
import { getPendingCandidatePhotos } from "./candidatePhotoDb"
import { syncPendingInterviews } from "./syncPendingInterviews"
import { syncCandidatePhotos } from "./syncCandidatePhotos"
import { syncPendingCandidateNotes } from "./syncCandidateNotes"
import { getPendingRecruitmentSync } from "./pendingRecruitmentSync"
import { syncPendingCandidateDecisions } from "./candidateDecisions"
import { syncPendingCandidateFacePhotoSelections } from "./syncCandidateFacePhotos"
import { syncPendingCandidateNumbers } from "./syncCandidateNumbers"

let activeSync: Promise<number> | undefined
const LAST_SUCCESSFUL_SYNC_KEY = "vegibec:last-successful-server-sync"
const successfulSyncChanged = new EventTarget()

function recordSuccessfulSync() {
  const syncedAt = new Date().toISOString()
  try {
    localStorage.setItem(LAST_SUCCESSFUL_SYNC_KEY, syncedAt)
  } catch {
    // The sync still succeeded if this display-only timestamp cannot be stored.
  }
  successfulSyncChanged.dispatchEvent(new CustomEvent("change", { detail: syncedAt }))
}

export function getLastSuccessfulRecruitmentSync() {
  try {
    return localStorage.getItem(LAST_SUCCESSFUL_SYNC_KEY)
  } catch {
    return null
  }
}

export function subscribeToSuccessfulRecruitmentSync(listener: (syncedAt: string) => void) {
  const handler = (event: Event) => listener((event as CustomEvent<string>).detail)
  successfulSyncChanged.addEventListener("change", handler)
  return () => successfulSyncChanged.removeEventListener("change", handler)
}

async function runSync() {
  await syncPendingCandidateNumbers()
  await syncPendingInterviews()

  if (isNativeArchiveAvailable()) {
    // SQLite provides recovery copies for records that aren't in the normal upload queues.
    const [interviews, photos] = await Promise.all([
      getPendingInterviews().catch(() => []),
      getPendingCandidatePhotos().catch(() => []),
    ])
    await syncNativeArchive(new Set([
      ...interviews.map((record) => record.clientSubmissionId),
      ...photos.map((record) => record.id),
    ]))
  }

  await syncCandidatePhotos()
  await syncPendingCandidateFacePhotoSelections()
  await syncPendingCandidateNotes()
  await syncPendingCandidateDecisions()
  const remaining = await getPendingRecruitmentSync()
  recordSuccessfulSync()
  return remaining.photos
}

export function syncRecruitment() {
  if (!navigator.onLine) return getPendingCandidatePhotos().then((photos) => photos.length)
  activeSync ??= runSync().finally(() => {
    activeSync = undefined
  })
  return activeSync
}
