import { needsCandidateLink } from "../api/candidateInterviews"
import { listPendingNativePackages, subscribeToPendingNativePackages } from "../native/nativeArchive"
import { readPendingCandidateNotes, subscribeToPendingCandidateNotes } from "./candidateNoteDb"
import { getPendingCandidatePhotos, subscribeToPendingCandidatePhotos } from "./candidatePhotoDb"
import { getPendingInterviews, subscribeToPendingInterviews } from "./interviewDb"

export async function getPendingRecruitmentSync() {
  const [interviews, photos, archives] = await Promise.all([
    getPendingInterviews().catch(() => []),
    getPendingCandidatePhotos().catch(() => []),
    listPendingNativePackages().catch(() => []),
  ])
  const interviewIds = new Set(archives
    .filter((record) => record.kind === "interview" && !needsCandidateLink(record.lastError))
    .map((record) => record.id))
  for (const interview of interviews) {
    if (interview.testOnly || needsCandidateLink(interview.lastError)) {
      interviewIds.delete(interview.clientSubmissionId)
    }
    else interviewIds.add(interview.clientSubmissionId)
  }
  const photoIds = new Set(photos.map((upload) => upload.id))
  for (const record of archives) {
    if (record.kind === "candidate_photos") photoIds.add(record.id)
  }

  return {
    interviews: interviewIds.size,
    photos: photoIds.size,
    notes: Object.keys(readPendingCandidateNotes()).length,
  }
}

export function subscribeToPendingRecruitmentSync(listener: () => void) {
  const subscriptions = [
    subscribeToPendingInterviews(listener),
    subscribeToPendingCandidatePhotos(listener),
    subscribeToPendingCandidateNotes(listener),
    subscribeToPendingNativePackages(listener),
  ]
  return () => subscriptions.forEach((unsubscribe) => unsubscribe())
}
