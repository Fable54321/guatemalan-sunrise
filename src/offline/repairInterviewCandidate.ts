import { needsCandidateLink } from "../api/candidateInterviews"
import { candidateFirstName, candidateLastName, type RosterCandidate } from "../api/candidateRoster"
import { updateArchivedInterviewCandidate, type NativePackageRecord } from "../native/nativeArchive"
import { queueInterview, type PendingInterview } from "./interviewDb"

export function findInterviewsNeedingCandidate(pending: PendingInterview[], archives: NativePackageRecord[]) {
  const interviews = pending.filter((entry) => !entry.testOnly && needsCandidateLink(entry.lastError))
  const queuedIds = new Set(pending.map((entry) => entry.clientSubmissionId))

  for (const archive of archives) {
    if (archive.kind !== "interview" || archive.status !== "failed"
      || !needsCandidateLink(archive.lastError) || queuedIds.has(archive.id)) continue

    try {
      const payload = JSON.parse(archive.payloadJson) as Partial<PendingInterview>
      if (!payload.candidate || !payload.answers) continue
      interviews.push({
        ...payload,
        candidate: payload.candidate,
        answers: payload.answers,
        clientSubmissionId: archive.id,
        createdAt: archive.createdAt,
        attempts: 0,
        lastError: archive.lastError ?? undefined,
      })
    } catch {
      // The original archive remains visible even if its payload cannot be restored.
    }
  }
  return interviews
}

export async function repairInterviewCandidate(
  interview: PendingInterview,
  selection: RosterCandidate,
  archive?: NativePackageRecord,
) {
  const candidate = {
    ...interview.candidate,
    candidateId: selection.id,
    firstName: candidateFirstName(selection),
    lastName: candidateLastName(selection),
  }

  if (archive) await updateArchivedInterviewCandidate(archive, candidate)

  await queueInterview({ ...interview, candidate, lastError: undefined })
}
