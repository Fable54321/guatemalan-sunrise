import { saveCandidateDecision } from "../api/candidateInterviewResults"
import { SignInRequired } from "../api/recruitmentSession"
import type { CandidateDecision } from "../types/candidateDecision"
import {
  listCandidateDecisions,
  rememberCandidateDecision,
} from "./candidateDecisionDb"
import { pumpNearbyPhotos } from "./nearbyPhotoSync"

let activeSync: Promise<number> | null = null

export async function saveCandidateDecisionOffline(input: {
  candidateId: number
  candidateNumber: string
  candidateName: string
  decision: CandidateDecision
  notTakenComment: string
}) {
  const record = {
    ...input,
    notTakenComment: input.decision === "not_taken" ? input.notTakenComment.trim() : "",
    updatedAt: new Date().toISOString(),
    pendingServer: true,
  }
  await rememberCandidateDecision(record)
  void pumpNearbyPhotos()
  return record
}

export function syncPendingCandidateDecisions() {
  if (activeSync) return activeSync
  activeSync = (async () => {
    if (!navigator.onLine) {
      return (await listCandidateDecisions()).filter((record) => record.pendingServer).length
    }

    const pending = (await listCandidateDecisions())
      .filter((record) => record.pendingServer)
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))
    for (const record of pending) {
      try {
        const saved = await saveCandidateDecision(
          record.candidateId,
          record.decision,
          record.notTakenComment,
          record.updatedAt,
        )
        await rememberCandidateDecision({
          ...record,
          decision: saved.decision,
          notTakenComment: saved.notTakenComment,
          updatedAt: saved.updatedAt,
          pendingServer: false,
        })
      } catch (error) {
        if (error instanceof SignInRequired) throw error
        break
      }
    }
    return (await listCandidateDecisions()).filter((record) => record.pendingServer).length
  })().finally(() => {
    activeSync = null
  })
  return activeSync
}
