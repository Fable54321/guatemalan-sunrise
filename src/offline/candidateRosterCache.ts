import { getCandidateRoster } from "../api/candidateRoster"
import { cacheCandidateRoster, updateCachedCandidateNumber } from "./interviewDb"

let refresh: ReturnType<typeof getCandidateRoster> | undefined

export function refreshCandidateRoster() {
  refresh ??= getCandidateRoster().then(async (candidates) => {
    await cacheCandidateRoster(candidates).catch(() => undefined)
    return candidates
  }).finally(() => {
    refresh = undefined
  })
  return refresh
}

export async function rememberSyncedCandidateNumber(candidateId: number, candidateNumber: string) {
  // Apply the confirmed number after any roster download started before the upload finished.
  await refresh?.catch(() => undefined)
  await updateCachedCandidateNumber(candidateId, candidateNumber).catch(() => undefined)
}
