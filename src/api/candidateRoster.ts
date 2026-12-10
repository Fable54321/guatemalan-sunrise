import { recruitmentRequest } from "./recruitmentSession"

export type RosterCandidate = {
  id: number
  name: string
  surname: string
  candidate_number?: string | null
  first_photo_url?: string | null
  is_taken?: boolean | null
  completed_section_codes?: string[]
  phone_number_1: string | null
  phone_number_2: string | null
}

// This database follows the existing French convention used by the portal:
// `surname` stores the prénom and `name` stores the nom de famille.
export const candidateFirstName = (candidate: Pick<RosterCandidate, "surname">) =>
  candidate.surname.trim()

export const candidateLastName = (candidate: Pick<RosterCandidate, "name">) =>
  candidate.name.trim()

export const candidateFullName = (candidate: Pick<RosterCandidate, "name" | "surname">) =>
  [candidateFirstName(candidate), candidateLastName(candidate)].filter(Boolean).join(" ")

// Some API/database drivers serialize boolean columns as 1 or "1". Keep the
// roster checks consistent even when the runtime payload is not a JS boolean.
export const candidateIsTaken = (
  candidate: Pick<RosterCandidate, "is_taken">,
) => {
  const value: unknown = candidate.is_taken
  return value === true || value === 1 || value === "1" || value === "true"
}

export async function getCandidateRoster() {
  const response = await recruitmentRequest("/candidate-interviews/roster?view=picker", {
    signal: AbortSignal.timeout(15000),
  })
  if (response.status === 403) throw new Error("Votre compte n’a pas accès à la liste des candidats.")
  if (response.status === 404) throw new Error("La liste des candidats n’est pas disponible sur le serveur.")
  if (!response.ok) throw new Error("Impossible de charger la liste des candidats.")
  const payload = await response.json() as { candidates: RosterCandidate[] }
  return payload.candidates
}

export async function getCandidateResultsRoster() {
  const response = await recruitmentRequest("/candidate-interviews/roster?view=results", {
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error("Impossible de charger la liste des candidats.")
  const payload = await response.json() as { candidates: RosterCandidate[] }
  return payload.candidates
}
