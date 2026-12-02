import { ApiError, createInterview, needsCandidateLink } from "../api/candidateInterviews"
import { SignInRequired } from "../api/recruitmentSession"
import {
  getPendingInterviews,
  markPendingInterviewAttempt,
  removePendingInterview,
} from "./interviewDb"
import { updateNativePackageStatus } from "../native/nativeArchive"
import { getCompletedInterview } from "../api/candidateInterviewResults"

export type SyncResult = {
  synced: number
  remaining: number
}

let activeSync: Promise<SyncResult> | null = null

async function runSync(): Promise<SyncResult> {
  if (!navigator.onLine) {
    const pending = await getPendingInterviews()
    return { synced: 0, remaining: pending.length }
  }

  const pending = await getPendingInterviews()
  let synced = 0

  for (const interview of pending) {
    // Remove records created by the temporary local-test mode instead of uploading them.
    if (interview.testOnly) {
      await removePendingInterview(interview.clientSubmissionId)
      continue
    }
    if (needsCandidateLink(interview.lastError)) continue

    try {
      await updateNativePackageStatus(interview.clientSubmissionId, "syncing")
      const result = await createInterview(
        interview.candidate,
        interview.answers,
        interview.practicalTaskAnswers ?? {},
        interview.clientSubmissionId,
        interview.sectionCode,
        interview.generalInformationComment ?? "",
        interview.customPracticalTasks ?? [],
      )
      await updateNativePackageStatus(interview.clientSubmissionId, "synced", {
        serverId: result.interview.id,
      })
      await removePendingInterview(interview.clientSubmissionId)
      await getCompletedInterview(`candidate-${result.interview.candidate_id}`).catch(() => undefined)
      synced += 1
    } catch (error) {
      if (error instanceof SignInRequired) {
        await updateNativePackageStatus(interview.clientSubmissionId, "pending")
        throw error
      }
      const message = error instanceof Error ? error.message : "Synchronization failed."
      await updateNativePackageStatus(interview.clientSubmissionId, "failed", { error: message })
      await markPendingInterviewAttempt(interview, message)

      if (!(error instanceof ApiError) || error.status === 401 || error.status >= 500) {
        break
      }
    }
  }

  return {
    synced,
    remaining: (await getPendingInterviews()).length,
  }
}

export function syncPendingInterviews() {
  if (activeSync) return activeSync

  activeSync = runSync().finally(() => {
    activeSync = null
  })

  return activeSync
}
