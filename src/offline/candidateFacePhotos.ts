import { cacheCandidateFacePhoto, clearCachedCandidatePhotos } from "./interviewDb"
import { invalidateCandidateFacePhotoCache } from "./candidateFacePhotoCache"

const candidateFacePhotosChanged = new EventTarget()

export async function storeCandidateFacePhoto(candidateId: number, photo: Blob) {
  await cacheCandidateFacePhoto(candidateId, photo)
  invalidateCandidateFacePhotoCache(candidateId)
  candidateFacePhotosChanged.dispatchEvent(new Event("change"))
}

export function subscribeToCandidateFacePhotos(listener: () => void) {
  candidateFacePhotosChanged.addEventListener("change", listener)
  return () => candidateFacePhotosChanged.removeEventListener("change", listener)
}

export async function rememberCandidateFacePhoto(candidateId: number, photo: Blob) {
  const image = await createImageBitmap(photo)
  try {
    const canvas = document.createElement("canvas")
    const scale = Math.min(1, 384 / Math.max(image.width, image.height))
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext("2d")
    if (!context) return null
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const thumbnail = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
    if (thumbnail) await storeCandidateFacePhoto(candidateId, thumbnail)
    return thumbnail
  } finally {
    image.close()
  }
}

export async function clearCandidateFacePhotos() {
  await clearCachedCandidatePhotos()
  invalidateCandidateFacePhotoCache()
  candidateFacePhotosChanged.dispatchEvent(new Event("change"))
}
