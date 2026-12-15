import { updateCandidateNumber } from "../api/candidatePhotos"
import { userFacingError } from "../utils/userFacingError"
import {
  listPendingCandidateNumberChanges,
  queueCandidateNumberChange,
  removePendingCandidateNumberChange,
} from "./candidateNumberDb"
import { rememberSyncedCandidateNumber } from "./candidateRosterCache"
import { moveCandidateNotes } from "./candidateNoteDb"

let activeSync: Promise<number> | undefined

export function syncPendingCandidateNumbers() {
  if (!navigator.onLine) return Promise.resolve(listPendingCandidateNumberChanges().length)
  if (activeSync) return activeSync

  activeSync = (async () => {
    for (const change of listPendingCandidateNumberChanges()
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))) {
      try {
        const result = await updateCandidateNumber(change.candidateId, change.candidateNumber)
        await rememberSyncedCandidateNumber(result.candidateId, result.candidateNumber)
        moveCandidateNotes(
          change.previousCandidateNumber ?? "",
          result.candidateNumber,
          result.candidateId,
        )
        removePendingCandidateNumberChange(change.candidateId, change.updatedAt)
      } catch (error) {
        queueCandidateNumberChange({
          ...change,
          lastError: userFacingError(error, "Impossible de modifier le numéro du candidat."),
        })
        break
      }
    }
    return listPendingCandidateNumberChanges().length
  })().finally(() => {
    activeSync = undefined
  })

  return activeSync
}
