import { listPendingNativePackages, subscribeToPendingNativePackages } from "../native/nativeArchive"
import { readPendingCandidateNotes, subscribeToPendingCandidateNotes } from "./candidateNoteDb"
import { getPendingCandidatePhotos, subscribeToPendingCandidatePhotos } from "./candidatePhotoDb"
import { getPendingInterviews, subscribeToPendingInterviews } from "./interviewDb"
import { listCandidateDecisions, subscribeToCandidateDecisions } from "./candidateDecisionDb"
import {
  listPendingCandidateFacePhotoSelections,
  subscribeToPendingCandidateFacePhotoSelections,
} from "./candidateFacePhotoSelectionDb"
import {
  listPendingServerReadyNearbyInterviews,
  subscribeToNearbyInterviews,
} from "./nearbyInterviewDb"
import {
  listPendingCandidateNumberChanges,
  subscribeToPendingCandidateNumberChanges,
} from "./candidateNumberDb"

export async function getPendingRecruitmentSync() {
  const [localInterviews, nearbyInterviews, photos, archives, decisions] = await Promise.all([
    getPendingInterviews().catch(() => []),
    listPendingServerReadyNearbyInterviews().catch(() => []),
    getPendingCandidatePhotos().catch(() => []),
    listPendingNativePackages().catch(() => []),
    listCandidateDecisions().catch(() => []),
  ])
  const interviewIds = new Set<string>()
  for (const interview of [...localInterviews, ...nearbyInterviews]) {
    if (!interview.testOnly) interviewIds.add(interview.clientSubmissionId)
  }
  const photoIds = new Set(photos.map((upload) => upload.id))
  for (const record of archives) {
    if (record.kind === "candidate_photos") photoIds.add(record.id)
  }
  for (const selection of listPendingCandidateFacePhotoSelections()) {
    photoIds.add(`face:${selection.candidateId}`)
  }

  return {
    interviews: interviewIds.size,
    photos: photoIds.size,
    notes: Object.keys(readPendingCandidateNotes()).length,
    decisions: decisions.filter((decision) => decision.pendingServer).length,
    candidateNumbers: listPendingCandidateNumberChanges().length,
  }
}

export function subscribeToPendingRecruitmentSync(listener: () => void) {
  const subscriptions = [
    subscribeToPendingInterviews(listener),
    subscribeToPendingCandidatePhotos(listener),
    subscribeToPendingCandidateNotes(listener),
    subscribeToPendingNativePackages(listener),
    subscribeToCandidateDecisions(listener),
    subscribeToPendingCandidateFacePhotoSelections(listener),
    subscribeToNearbyInterviews(listener),
    subscribeToPendingCandidateNumberChanges(listener),
  ]
  return () => subscriptions.forEach((unsubscribe) => unsubscribe())
}
