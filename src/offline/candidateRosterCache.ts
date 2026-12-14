import { getCandidateRoster } from "../api/candidateRoster"
import { cacheCandidateRoster, updateCachedCandidateNumber } from "./interviewDb"
import { candidateDataPurgeIsActive } from "./candidatePhotoPurgeState"
import { getPendingCandidatePhotos } from "./candidatePhotoDb"

let refresh: ReturnType<typeof getCandidateRoster> | undefined

export function refreshCandidateRoster() {
  refresh ??= getCandidateRoster().then(async (candidates) => {
    const visibleCandidates = candidateDataPurgeIsActive()
      ? candidates.map((candidate) => ({
        ...candidate,
        candidate_number: null,
        first_photo_url: null,
        completed_section_codes: [],
      }))
      : candidates
    const pendingCandidateNumbers = new Map<number, string>()
    if (!candidateDataPurgeIsActive()) {
      const pendingUploads = await getPendingCandidatePhotos().catch(() => [])
      for (const upload of pendingUploads) {
        if (upload.assignNumber && upload.candidateId !== undefined) {
          pendingCandidateNumbers.set(upload.candidateId, upload.candidateNumber)
        }
      }
    }
    return cacheCandidateRoster(visibleCandidates, pendingCandidateNumbers).catch(() => visibleCandidates)
  }).finally(() => {
    refresh = undefined
  })
  return refresh
}

export async function rememberSyncedCandidateNumber(candidateId: number, candidateNumber: string) {
  // Apply the confirmed number after any roster download started before the upload finished.
  await refresh?.catch(() => undefined)
  await updateCachedCandidateNumber(candidateId, candidateNumber).catch(() => undefined)
}
