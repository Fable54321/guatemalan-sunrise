import { isNativeArchiveAvailable } from "../native/nativeArchive"
import { syncNativeArchive } from "../native/syncNativeArchive"
import { getPendingInterviews } from "./interviewDb"
import { getPendingCandidatePhotos } from "./candidatePhotoDb"
import { syncPendingInterviews } from "./syncPendingInterviews"
import { syncCandidatePhotos } from "./syncCandidatePhotos"
import { syncPendingCandidateNotes } from "./syncCandidateNotes"

let activeSync: Promise<number> | undefined

async function runSync() {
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

  const pendingPhotos = await syncCandidatePhotos()
  await syncPendingCandidateNotes()
  return pendingPhotos
}

export function syncRecruitment() {
  if (!navigator.onLine) return getPendingCandidatePhotos().then((photos) => photos.length)
  activeSync ??= runSync().finally(() => {
    activeSync = undefined
  })
  return activeSync
}
