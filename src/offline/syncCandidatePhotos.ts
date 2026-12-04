import { getCandidatePhotos, uploadCandidatePhotos } from "../api/candidatePhotos"
import { ApiError } from "../api/candidateInterviews"
import { SignInRequired } from "../api/recruitmentSession"
import {
  getPendingCandidatePhotos,
  markCandidatePhotoUploadServerSynced,
  queueCandidatePhotos,
  removePendingCandidatePhotos,
} from "./candidatePhotoDb"
import { rememberSyncedCandidateNumber } from "./candidateRosterCache"
import { updateNativePackageStatus } from "../native/nativeArchive"
import { photoPredatesLastPurge } from "./candidatePhotoPurgeState"
import { userFacingError } from "../utils/userFacingError"

let activeSync: Promise<number> | null = null

export function syncCandidatePhotos() {
  if (activeSync) return activeSync

  activeSync = (async () => {
    if (!navigator.onLine) return (await getPendingCandidatePhotos()).length

    for (const upload of await getPendingCandidatePhotos()) {
      if (photoPredatesLastPurge(upload.createdAt)) {
        await removePendingCandidatePhotos(upload.id)
        continue
      }
      try {
        await updateNativePackageStatus(upload.id, "syncing")
        await uploadCandidatePhotos(upload)
        if (upload.assignNumber && upload.candidateId !== undefined) {
          await rememberSyncedCandidateNumber(upload.candidateId, upload.candidateNumber)
        }
        markCandidatePhotoUploadServerSynced(upload.id)
        await updateNativePackageStatus(upload.id, "synced")
        await removePendingCandidatePhotos(upload.id)
      } catch (error) {
        if (error instanceof SignInRequired) {
          await updateNativePackageStatus(upload.id, "pending")
          throw error
        }
        if (error instanceof ApiError && error.status === 409 && upload.candidateId !== undefined) {
          const alreadySaved = await getCandidatePhotos(upload.candidateId)
            .then((photos) => photos.some((photo) => photo.client_submission_id === upload.id))
            .catch(() => false)
          if (alreadySaved) {
            if (upload.assignNumber) {
              await rememberSyncedCandidateNumber(upload.candidateId, upload.candidateNumber)
            }
            markCandidatePhotoUploadServerSynced(upload.id)
            await updateNativePackageStatus(upload.id, "synced")
            await removePendingCandidatePhotos(upload.id)
            continue
          }
        }
        const message = userFacingError(error, "Échec de la synchronisation des photos.")
        await updateNativePackageStatus(upload.id, "failed", { error: message })
        await queueCandidatePhotos({ ...upload, lastError: message })
        if (error instanceof ApiError && [400, 409, 422].includes(error.status)) continue
        // Keep this upload intact until the API is available or connectivity returns.
        break
      }
    }

    return (await getPendingCandidatePhotos()).length
  })().finally(() => {
    activeSync = null
  })

  return activeSync
}
