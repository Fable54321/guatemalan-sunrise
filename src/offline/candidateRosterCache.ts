import { getCandidateRoster } from "../api/candidateRoster"
import { cacheCandidateRoster } from "./interviewDb"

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
