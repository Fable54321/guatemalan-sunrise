import { setCandidateFacePhoto } from "../api/candidatePhotos"
import {
  listPendingCandidateFacePhotoSelections,
  removePendingCandidateFacePhotoSelection,
} from "./candidateFacePhotoSelectionDb"

export async function syncPendingCandidateFacePhotoSelections() {
  const pending = listPendingCandidateFacePhotoSelections()
    .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt))
  if (!navigator.onLine) return pending.length

  for (const selection of pending) {
    try {
      await setCandidateFacePhoto(selection.candidateId, selection.photoId)
      removePendingCandidateFacePhotoSelection(selection.candidateId, selection.photoId)
    } catch {
      break
    }
  }
  return listPendingCandidateFacePhotoSelections().length
}
