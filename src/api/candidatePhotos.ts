import { recruitmentRequest } from "./recruitmentSession"
import { ApiError } from "./candidateInterviews"
import { candidateDataPurgeIsActive } from "../offline/candidatePhotoPurgeState"

export type CandidatePhotoUpload = {
  id: string
  candidateId?: number
  assignNumber?: boolean
  candidateNumber: string
  candidateName: string
  photos: Blob[]
  makePrimary?: boolean
}

export type CandidateOption = {
  candidateId?: number
  candidateNumber: string
  candidateName: string
  firstPhotoUrl?: string
  photoUrls: string[]
  note: string
}

export type SavedCandidatePhoto = {
  id: number
  client_submission_id: string | null
  url: string
}

export async function getCandidatePhotos(candidateId: number) {
  if (candidateDataPurgeIsActive()) return []
  const response = await recruitmentRequest(`/candidate-interviews/roster/${candidateId}/photos`, {
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error("Impossible de charger les photos du candidat.")
  const { photos } = await response.json() as { photos: SavedCandidatePhoto[] }
  return photos
}

export async function setCandidateFacePhoto(candidateId: number, photoId: number) {
  const response = await recruitmentRequest(`/candidate-interviews/roster/${candidateId}/photos/${photoId}/face`, {
    method: "PUT",
    signal: AbortSignal.timeout(15000),
  })
  const payload = await response.json().catch(() => ({})) as { error?: string }
  if (!response.ok) {
    throw new Error(payload.error || "Impossible de modifier la photo de face.")
  }
}

export async function deleteAllCandidatePhotos(pin: string) {
  const response = await recruitmentRequest("/candidate-interviews/photos/all", {
    method: "DELETE",
    signal: AbortSignal.timeout(30000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin }),
  })
  const payload = await response.json().catch(() => ({})) as {
    deleted?: number
    candidate_numbers_cleared?: number
    error?: string
  }
  if (!response.ok) {
    throw new Error(payload.error || "Impossible de supprimer toutes les photos.")
  }
  return {
    deletedPhotos: payload.deleted ?? 0,
    clearedCandidateNumbers: payload.candidate_numbers_cleared ?? 0,
  }
}

export async function getCandidateOptions() {
  const response = await recruitmentRequest("/candidate-interviews/candidates")
  if (!response.ok) throw new Error(`Candidate lookup failed (${response.status})`)

  const payload = await response.json() as {
    candidates: Array<{
      candidate_id?: number
      candidate_number: string
      first_name: string | null
      last_name: string | null
      first_photo_url?: string | null
      photo_url?: string | null
      photo_urls?: string[] | null
      note?: string | null
    }>
  }
  const hideServerWork = candidateDataPurgeIsActive()
  return payload.candidates.map((candidate) => ({
    candidateId: candidate.candidate_id,
    candidateNumber: hideServerWork ? "" : candidate.candidate_number,
    candidateName: [candidate.first_name, candidate.last_name].filter(Boolean).join(" "),
    firstPhotoUrl: hideServerWork ? undefined : candidate.first_photo_url || candidate.photo_url || undefined,
    photoUrls: hideServerWork ? [] : candidate.photo_urls || [],
    note: hideServerWork ? "" : candidate.note || "",
  })).filter((candidate) => candidate.candidateName && (!hideServerWork || candidate.candidateNumber))
}

export async function saveCandidateNote(candidateNumber: string, note: string) {
  const response = await recruitmentRequest(
    `/candidate-interviews/candidates/${encodeURIComponent(candidateNumber)}/note`,
    {
      method: "PUT",
      signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note }),
    },
  )

  if (!response.ok) throw new Error(`Candidate note save failed (${response.status})`)
}

export async function uploadCandidatePhotos(upload: CandidatePhotoUpload) {
  const body = new FormData()
  body.set("client_submission_id", upload.id)
  if (upload.candidateId !== undefined) body.set("candidate_id", String(upload.candidateId))
  if (upload.assignNumber) body.set("assign_candidate_number", "true")
  body.set("candidate_number", upload.candidateNumber)
  body.set("candidate_name", upload.candidateName)
  if (upload.makePrimary) body.set("make_primary", "true")
  upload.photos.forEach((photo, index) => {
    body.append("photos", photo, `${upload.candidateNumber}-${index + 1}.jpg`)
  })

  const response = await recruitmentRequest("/candidate-interviews/photos/append", {
    method: "POST",
    body,
  })

  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new ApiError(
      typeof error?.error === "string" ? error.error : `Impossible d’envoyer les photos (${response.status}).`,
      response.status,
    )
  }
}
