import { getCachedCandidateFacePhoto } from "./interviewDb"

const localPhotoUrls = new Map<number, string | null>()
const localPhotoRequests = new Map<number, Promise<string | undefined>>()
let cacheGeneration = 0

export function invalidateCandidateFacePhotoCache(candidateId?: number) {
  cacheGeneration += 1
  if (candidateId !== undefined) {
    const url = localPhotoUrls.get(candidateId)
    if (url) URL.revokeObjectURL(url)
    localPhotoUrls.delete(candidateId)
    localPhotoRequests.delete(candidateId)
    return
  }

  localPhotoUrls.forEach((url) => {
    if (url) URL.revokeObjectURL(url)
  })
  localPhotoUrls.clear()
  localPhotoRequests.clear()
}

export function cachedCandidateFacePhotoUrl(candidateId: number) {
  return localPhotoUrls.get(candidateId) ?? undefined
}

export function loadCachedCandidateFacePhoto(candidateId: number, refresh = false) {
  if (!refresh && localPhotoUrls.has(candidateId)) {
    return Promise.resolve(cachedCandidateFacePhotoUrl(candidateId))
  }

  const pending = localPhotoRequests.get(candidateId)
  if (!refresh && pending) return pending

  const requestGeneration = cacheGeneration
  const request = getCachedCandidateFacePhoto(candidateId)
    .then((photo) => {
      if (requestGeneration !== cacheGeneration) return undefined
      const previousUrl = localPhotoUrls.get(candidateId)
      const nextUrl = photo ? URL.createObjectURL(photo) : undefined
      if (previousUrl) URL.revokeObjectURL(previousUrl)
      localPhotoUrls.set(candidateId, nextUrl ?? null)
      return nextUrl
    })
    .catch(() => {
      if (!localPhotoUrls.has(candidateId)) localPhotoUrls.set(candidateId, null)
      return undefined
    })
    .finally(() => {
      if (localPhotoRequests.get(candidateId) === request) {
        localPhotoRequests.delete(candidateId)
      }
    })

  localPhotoRequests.set(candidateId, request)
  return request
}

export async function preloadCandidateFacePhotos(candidateIds: Iterable<number>) {
  await Promise.all(
    [...new Set(candidateIds)].map((candidateId) => loadCachedCandidateFacePhoto(candidateId)),
  )
}
