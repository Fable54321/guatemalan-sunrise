import { cacheCandidateFacePhoto } from "./interviewDb"

export async function rememberCandidateFacePhoto(candidateId: number, photo: Blob) {
  const image = await createImageBitmap(photo)
  try {
    const canvas = document.createElement("canvas")
    const scale = Math.min(1, 384 / Math.max(image.width, image.height))
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext("2d")
    if (!context) return
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const thumbnail = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))
    if (thumbnail) await cacheCandidateFacePhoto(candidateId, thumbnail)
  } finally {
    image.close()
  }
}
