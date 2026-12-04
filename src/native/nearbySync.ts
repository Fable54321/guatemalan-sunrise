import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core"
import type { CandidateDecision } from "../types/candidateDecision"
import type {
  AnswerValue,
  CandidateDetails,
  PracticalTask,
  PracticalTaskAnswers,
} from "../api/candidateInterviews"

export type NearbyEndpoint = {
  id: string
  name: string
  connected: boolean
  authenticated: boolean
}

export type NearbySyncStatus = {
  active: boolean
  advertising: boolean
  discovering: boolean
  starting: boolean
  pairingConfigured: boolean
  groupCode?: string
  deviceName: string
  nearbyCount: number
  connectedCount: number
  authenticatedCount: number
  endpoints: NearbyEndpoint[]
  error?: string
}

export type NearbyFacePhotoRecord = {
  schema: 1
  type: "candidate_face_photo"
  id: string
  candidateId: number
  candidateNumber: string
  candidateName: string
  createdAt: string
  mimeType: string
  photoBase64: string
}

export type NearbyCandidatePhotoUploadRecord = {
  schema: 1
  type: "candidate_photo_upload"
  id: string
  candidateId?: number
  assignNumber?: boolean
  makePrimary?: boolean
  candidateNumber: string
  candidateName: string
  createdAt: string
  updatedAt: string
  photos: Array<{
    mimeType: string
    photoBase64: string
  }>
}

export type NearbyInterviewMarkerRecord = {
  schema: 1
  type: "interview_section_marker"
  id: string
  candidateId: number
  candidateNumber: string
  candidateName: string
  sectionCode: string
  sectionName: string
  createdAt: string
}

export type NearbyInterviewSectionRecord = Omit<NearbyInterviewMarkerRecord, "type"> & {
  type: "completed_interview_section"
  generalInformationComment: string
  serverSubmission?: {
    candidate: CandidateDetails
    answers: Record<number, AnswerValue>
    practicalTaskAnswers: PracticalTaskAnswers
    customPracticalTasks: PracticalTask[]
    testOnly?: boolean
  }
  answers: Array<{
    id: string
    section: string
    question: string
    value: unknown
  }>
}

export type NearbyCandidateDecisionRecord = {
  schema: 1
  type: "candidate_decision"
  id: string
  candidateId: number
  candidateNumber: string
  candidateName: string
  decision: CandidateDecision
  notTakenComment: string
  updatedAt: string
}

export type NearbySyncRecord = NearbyFacePhotoRecord | NearbyCandidatePhotoUploadRecord | NearbyInterviewMarkerRecord | NearbyInterviewSectionRecord | NearbyCandidateDecisionRecord

export type NearbyRecordReceived = {
  record: NearbySyncRecord
  sourceDeviceId: string
}

type NearbySyncPlugin = {
  start(): Promise<NearbySyncStatus>
  stop(): Promise<NearbySyncStatus>
  getStatus(): Promise<NearbySyncStatus>
  configure(options: { groupCode: string }): Promise<NearbySyncStatus>
  clearPairing(): Promise<NearbySyncStatus>
  broadcastRecord(options: { record: NearbySyncRecord }): Promise<{ recipientCount: number }>
  addListener(
    eventName: "statusChanged",
    listener: (status: NearbySyncStatus) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: "recordReceived",
    listener: (event: NearbyRecordReceived) => void,
  ): Promise<PluginListenerHandle>
}

const nearbySync = registerPlugin<NearbySyncPlugin>("NearbySync")

export const isNearbySyncAvailable = () => Capacitor.getPlatform() === "android"
export const startNearbySync = () => nearbySync.start()
export const getNearbySyncStatus = () => nearbySync.getStatus()
export const configureNearbySync = (groupCode: string) => nearbySync.configure({ groupCode })
export const clearNearbyPairing = () => nearbySync.clearPairing()
export const broadcastNearbyRecord = (record: NearbySyncRecord) => nearbySync.broadcastRecord({ record })
export const onNearbySyncStatus = (listener: (status: NearbySyncStatus) => void) =>
  nearbySync.addListener("statusChanged", listener)
export const onNearbyRecordReceived = (listener: (event: NearbyRecordReceived) => void) =>
  nearbySync.addListener("recordReceived", listener)
