export type CandidateDecision = "taken" | "not_taken" | "blacklisted"

export type CandidateDecisionRecord = {
  candidateId: number
  candidateNumber: string
  candidateName: string
  decision: CandidateDecision
  notTakenComment: string
  updatedAt: string
  pendingServer: boolean
}
