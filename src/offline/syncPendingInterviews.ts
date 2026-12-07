import { ApiError, createInterview } from "../api/candidateInterviews"
import { SignInRequired } from "../api/recruitmentSession"
import {
  getPendingInterviews,
  markPendingInterviewAttempt,
  removePendingInterview,
} from "./interviewDb"
import { updateNativePackageStatus } from "../native/nativeArchive"
import { getCompletedInterview } from "../api/candidateInterviewResults"
import {
  listPendingServerReadyNearbyInterviews,
  markNearbyInterviewSubmissionServerSynced,
} from "./nearbyInterviewDb"
import { userFacingError } from "../utils/userFacingError"

export type SyncResult = {
  synced: number
  remaining: number
}

let activeSync: Promise<SyncResult> | null = null

async function runSync(): Promise<SyncResult> {
  if (!navigator.onLine) {
    const [localPending, nearbyPending] = await Promise.all([
      getPendingInterviews(),
      listPendingServerReadyNearbyInterviews(),
    ])
    return {
      synced: 0,
      remaining: new Set([
        ...localPending.map((interview) => interview.clientSubmissionId),
        ...nearbyPending.map((interview) => interview.clientSubmissionId),
      ]).size,
    }
  }

  const localPending = await getPendingInterviews()
  for (const interview of localPending.filter((item) => item.testOnly)) {
    await removePendingInterview(interview.clientSubmissionId)
  }
  const localReady = localPending.filter((interview) => !interview.testOnly)
  const localIds = new Set(localReady.map((interview) => interview.clientSubmissionId))
  const nearbyPending = await listPendingServerReadyNearbyInterviews()
  const pending = [...new Map([
    ...nearbyPending,
    ...localReady,
  ].map((interview) => [interview.clientSubmissionId, interview])).values()]
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
  let synced = 0

  for (const interview of pending) {
    if (interview.testOnly) {
      if (localIds.has(interview.clientSubmissionId)) await removePendingInterview(interview.clientSubmissionId)
      markNearbyInterviewSubmissionServerSynced(interview.clientSubmissionId)
      continue
    }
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
      if (localIds.has(interview.clientSubmissionId)) await removePendingInterview(interview.clientSubmissionId)
      markNearbyInterviewSubmissionServerSynced(interview.clientSubmissionId)
      await getCompletedInterview(`candidate-${result.interview.candidate_id}`).catch(() => undefined)
      synced += 1
    } catch (error) {
      if (error instanceof SignInRequired) {
        await updateNativePackageStatus(interview.clientSubmissionId, "pending")
        throw error
      }
      const message = userFacingError(error, "La synchronisation de l’entrevue a échoué.")
      await updateNativePackageStatus(interview.clientSubmissionId, "failed", { error: message })
      if (localIds.has(interview.clientSubmissionId)) await markPendingInterviewAttempt(interview, message)

      if (!(error instanceof ApiError) || error.status === 401 || error.status >= 500) {
        break
      }
    }
  }

  const [remainingLocal, remainingNearby] = await Promise.all([
    getPendingInterviews(),
    listPendingServerReadyNearbyInterviews(),
  ])

  return {
    synced,
    remaining: new Set([
      ...remainingLocal.filter((interview) => !interview.testOnly).map((interview) => interview.clientSubmissionId),
      ...remainingNearby.filter((interview) => !interview.testOnly).map((interview) => interview.clientSubmissionId),
    ]).size,
  }
}

export function syncPendingInterviews() {
  if (activeSync) return activeSync

  activeSync = runSync().finally(() => {
    activeSync = null
  })

  return activeSync
}
