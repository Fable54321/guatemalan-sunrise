import {
  broadcastNearbyRecord,
  isNearbySyncAvailable,
  onNearbyRecordReceived,
  onNearbySyncStatus,
  startNearbySync,
  type NearbyCandidatePhotoUploadRecord,
  type NearbyFacePhotoRecord,
  type NearbyInterviewMarkerRecord,
  type NearbyInterviewSectionRecord,
  type NearbyCandidateDecisionRecord,
  type NearbySyncRecord,
  type NearbySyncStatus,
} from "../native/nearbySync"
import { storeCandidateFacePhoto } from "./candidateFacePhotos"
import { rememberNearbyFacePhoto, listNearbyFacePhotos, subscribeToNearbyFacePhotos } from "./nearbyPhotoDb"
import { getPendingInterviews, updateCachedCandidateNumber, type PendingInterview } from "./interviewDb"
import { rememberCandidateFacePhoto } from "./candidateFacePhotos"
import { archiveCandidatePhotos, listNativePackages } from "../native/nativeArchive"
import { Directory, Filesystem } from "@capacitor/filesystem"
import {
  getRequiredInterviewSections,
  listNearbyInterviewMarkers,
  listNearbyInterviewSections,
  rememberLocalInterviewSection,
  rememberNearbyInterviewMarker,
  rememberNearbyInterviewSection,
  subscribeToNearbyInterviews,
} from "./nearbyInterviewDb"
import { photoPredatesLastPurge } from "./candidatePhotoPurgeState"
import { listCandidateDecisions, rememberCandidateDecision, subscribeToCandidateDecisions } from "./candidateDecisionDb"
import { userFacingError } from "../utils/userFacingError"
import {
  candidatePhotoUploadWasServerSynced,
  getPendingCandidatePhotos,
  queueCandidatePhotos,
  subscribeToPendingCandidatePhotos,
} from "./candidatePhotoDb"

let initialization: Promise<void> | null = null
let connectionSignature = ""
let sentInCurrentConnection = new Set<string>()
let pumping: Promise<NearbyPhotoSyncResult> | null = null
let pumpAgain = false
let currentStatus: NearbySyncStatus | undefined

export type NearbyPhotoSyncResult = {
  pairingConfigured: boolean
  connected: boolean
  totalRecords: number
  sentRecords: number
  alreadySyncedRecords: number
  failedRecords: number
  error?: string
}

function blobToBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "")
    reader.onerror = () => reject(reader.error ?? new Error("Unable to read photo"))
    reader.readAsDataURL(blob)
  })
}

function base64ToBlob(base64: string, mimeType: string) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: mimeType || "image/jpeg" })
}

function isFacePhotoRecord(record: NearbySyncRecord): record is NearbyFacePhotoRecord {
  return record?.schema === 1
    && record.type === "candidate_face_photo"
    && typeof record.id === "string"
    && Number.isInteger(record.candidateId)
    && typeof record.photoBase64 === "string"
    && record.photoBase64.length > 0
}

function isCandidatePhotoUploadRecord(record: NearbySyncRecord): record is NearbyCandidatePhotoUploadRecord {
  return record?.schema === 1
    && record.type === "candidate_photo_upload"
    && typeof record.id === "string"
    && record.id.length > 0
    && (record.candidateId === undefined || Number.isInteger(record.candidateId))
    && typeof record.candidateNumber === "string"
    && typeof record.candidateName === "string"
    && typeof record.createdAt === "string"
    && typeof record.updatedAt === "string"
    && Array.isArray(record.photos)
    && record.photos.length > 0
    && record.photos.every((photo) => photo
      && typeof photo.mimeType === "string"
      && typeof photo.photoBase64 === "string"
      && photo.photoBase64.length > 0)
}

function isInterviewMarkerRecord(record: NearbySyncRecord): record is NearbyInterviewMarkerRecord {
  return record?.schema === 1
    && record.type === "interview_section_marker"
    && typeof record.id === "string"
    && Number.isInteger(record.candidateId)
    && typeof record.sectionCode === "string"
    && Boolean(record.sectionCode)
}

function isInterviewSectionRecord(record: NearbySyncRecord): record is NearbyInterviewSectionRecord {
  return record?.schema === 1
    && record.type === "completed_interview_section"
    && typeof record.id === "string"
    && Number.isInteger(record.candidateId)
    && typeof record.sectionCode === "string"
    && Boolean(record.sectionCode)
    && Array.isArray(record.answers)
}

function isCandidateDecisionRecord(record: NearbySyncRecord): record is NearbyCandidateDecisionRecord {
  return record?.schema === 1
    && record.type === "candidate_decision"
    && typeof record.id === "string"
    && Number.isInteger(record.candidateId)
    && ["taken", "not_taken", "blacklisted"].includes(record.decision)
    && typeof record.notTakenComment === "string"
    && typeof record.updatedAt === "string"
}

function updateConnection(status: NearbySyncStatus) {
  currentStatus = status
  const signature = status.endpoints
    .filter((endpoint) => endpoint.authenticated)
    .map((endpoint) => endpoint.name)
    .sort()
    .join("|")
  if (signature !== connectionSignature) {
    connectionSignature = signature
    sentInCurrentConnection = new Set()
  }
  if (status.authenticatedCount > 0) void pumpNearbyPhotos()
}

async function receiveRecord(record: NearbySyncRecord) {
  if (isCandidatePhotoUploadRecord(record)) {
    if (photoPredatesLastPurge(record.createdAt) || candidatePhotoUploadWasServerSynced(record.id)) return
    const existing = (await getPendingCandidatePhotos()).find((upload) => upload.id === record.id)
    const existingUpdatedAt = existing?.updatedAt ?? existing?.createdAt
    if (existingUpdatedAt && existingUpdatedAt >= record.updatedAt) return

    const photos = record.photos.map((photo) => base64ToBlob(photo.photoBase64, photo.mimeType))
    const upload = {
      id: record.id,
      candidateId: record.candidateId,
      assignNumber: record.assignNumber,
      makePrimary: record.makePrimary,
      candidateNumber: record.candidateNumber,
      candidateName: record.candidateName,
      photos,
    }
    await archiveCandidatePhotos(upload)
    await queueCandidatePhotos({
      ...upload,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    })
    if (record.candidateId !== undefined) {
      if (record.candidateNumber) {
        await updateCachedCandidateNumber(record.candidateId, record.candidateNumber).catch(() => undefined)
      }
      const thumbnail = await rememberCandidateFacePhoto(record.candidateId, photos[0]).catch(() => null)
      if (thumbnail) {
        await rememberNearbyFacePhoto({
          id: record.id,
          candidateId: record.candidateId,
          candidateNumber: record.candidateNumber,
          candidateName: record.candidateName,
          createdAt: record.createdAt,
          photo: thumbnail,
        })
      }
    }
    return
  }
  if (isFacePhotoRecord(record)) {
    if (photoPredatesLastPurge(record.createdAt)) return
    const photo = base64ToBlob(record.photoBase64, record.mimeType)
    const added = await rememberNearbyFacePhoto({
      id: record.id,
      candidateId: record.candidateId,
      candidateNumber: record.candidateNumber,
      candidateName: record.candidateName,
      createdAt: record.createdAt,
      photo,
    })
    if (!added) return
    await storeCandidateFacePhoto(record.candidateId, photo)
    if (record.candidateNumber) {
      await updateCachedCandidateNumber(record.candidateId, record.candidateNumber).catch(() => undefined)
    }
    return
  }
  if (isInterviewMarkerRecord(record)) {
    if (photoPredatesLastPurge(record.createdAt)) return
    await rememberNearbyInterviewMarker({
      submissionId: record.id,
      candidateId: record.candidateId,
      candidateNumber: photoPredatesLastPurge(record.createdAt) ? "" : record.candidateNumber,
      candidateName: record.candidateName,
      sectionCode: record.sectionCode,
      sectionName: record.sectionName,
      createdAt: record.createdAt,
    })
    return
  }
  if (isInterviewSectionRecord(record)) {
    if (photoPredatesLastPurge(record.createdAt)) return
    await rememberNearbyInterviewSection({
      submissionId: record.id,
      candidateId: record.candidateId,
      candidateNumber: photoPredatesLastPurge(record.createdAt) ? "" : record.candidateNumber,
      candidateName: record.candidateName,
      sectionCode: record.sectionCode,
      sectionName: record.sectionName,
      createdAt: record.createdAt,
      generalInformationComment: record.generalInformationComment,
      serverSubmission: record.serverSubmission,
      answers: record.answers,
    })
    return
  }
  if (isCandidateDecisionRecord(record)) {
    if (photoPredatesLastPurge(record.updatedAt)) return
    await rememberCandidateDecision({
      candidateId: record.candidateId,
      candidateNumber: photoPredatesLastPurge(record.updatedAt) ? "" : record.candidateNumber,
      candidateName: record.candidateName,
      decision: record.decision,
      notTakenComment: record.notTakenComment,
      updatedAt: record.updatedAt,
      pendingServer: true,
    })
  }
}

export function pumpNearbyPhotos() {
  if (pumping) {
    pumpAgain = true
    return pumping
  }
  pumping = (async () => {
    const [photos, candidatePhotoUploads, markers, sections, requiredSections, decisions] = await Promise.all([
      listNearbyFacePhotos(),
      getPendingCandidatePhotos(),
      listNearbyInterviewMarkers(),
      listNearbyInterviewSections(),
      getRequiredInterviewSections(),
      listCandidateDecisions(),
    ])
    const requiredCodes = new Set(requiredSections.map((section) => section.code))
    const markersByCandidate = new Map<number, Set<string>>()
    markers.forEach((marker) => {
      const codes = markersByCandidate.get(marker.candidateId) ?? new Set<string>()
      codes.add(marker.sectionCode)
      markersByCandidate.set(marker.candidateId, codes)
    })
    const completeCandidateIds = new Set([...markersByCandidate]
      .filter(([, codes]) => [...requiredCodes].every((code) => codes.has(code)))
      .map(([candidateId]) => candidateId))
    // Each interviewer completes a section independently. Relay the full section
    // immediately so any connected online tablet can upload it to the server;
    // waiting for every section here leaves partial interviews stranded locally.
    const eligibleSections = sections
    const eligibleDecisions = decisions.filter((decision) => completeCandidateIds.has(decision.candidateId))
    const eligibleCandidatePhotoUploads = candidatePhotoUploads.filter((upload) => !photoPredatesLastPurge(upload.createdAt))
    const recordKeys = [
      ...photos.map((record) => `photo:${record.id}`),
      ...eligibleCandidatePhotoUploads.map((record) => `photo-upload:${record.id}:${record.updatedAt ?? record.createdAt}`),
      ...markers.map((record) => `marker:${record.submissionId}`),
      ...eligibleSections.map((record) => `section:${record.submissionId}`),
      ...eligibleDecisions.map((record) => `decision:${record.candidateId}:${record.updatedAt}`),
    ]
    const pairingConfigured = currentStatus?.pairingConfigured ?? false
    const connected = (currentStatus?.authenticatedCount ?? 0) > 0
    if (!pairingConfigured || !connected) {
      return {
        pairingConfigured,
        connected,
        totalRecords: recordKeys.length,
        sentRecords: 0,
        alreadySyncedRecords: recordKeys.filter((key) => sentInCurrentConnection.has(key)).length,
        failedRecords: 0,
      }
    }

    let sentRecords = 0
    let failedRecords = 0
    const send = async (key: string, record: NearbySyncRecord) => {
      if (sentInCurrentConnection.has(key)) return
      try {
        const result = await broadcastNearbyRecord(record)
        if (result.recipientCount > 0) {
          sentInCurrentConnection.add(key)
          sentRecords += 1
        } else {
          failedRecords += 1
        }
      } catch {
        failedRecords += 1
      }
    }
    for (const record of eligibleCandidatePhotoUploads) {
      await send(`photo-upload:${record.id}:${record.updatedAt ?? record.createdAt}`, {
        schema: 1,
        type: "candidate_photo_upload",
        id: record.id,
        candidateId: record.candidateId,
        assignNumber: record.assignNumber,
        makePrimary: record.makePrimary,
        candidateNumber: record.candidateNumber,
        candidateName: record.candidateName,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt ?? record.createdAt,
        photos: await Promise.all(record.photos.map(async (photo) => ({
          mimeType: photo.type || "image/jpeg",
          photoBase64: await blobToBase64(photo),
        }))),
      })
    }
    for (const record of photos) {
      await send(`photo:${record.id}`, {
          schema: 1,
          type: "candidate_face_photo",
          id: record.id,
          candidateId: record.candidateId,
          candidateNumber: record.candidateNumber,
          candidateName: record.candidateName,
          createdAt: record.createdAt,
          mimeType: record.photo.type || "image/jpeg",
          photoBase64: await blobToBase64(record.photo),
      })
    }
    for (const record of markers) {
      await send(`marker:${record.submissionId}`, {
        schema: 1,
        type: "interview_section_marker",
        id: record.submissionId,
        candidateId: record.candidateId,
        candidateNumber: record.candidateNumber,
        candidateName: record.candidateName,
        sectionCode: record.sectionCode,
        sectionName: record.sectionName,
        createdAt: record.createdAt,
      })
    }
    for (const record of eligibleSections) {
      await send(`section:${record.submissionId}`, {
        schema: 1,
        type: "completed_interview_section",
        id: record.submissionId,
        candidateId: record.candidateId,
        candidateNumber: record.candidateNumber,
        candidateName: record.candidateName,
        sectionCode: record.sectionCode,
        sectionName: record.sectionName,
        createdAt: record.createdAt,
        generalInformationComment: record.generalInformationComment,
        serverSubmission: record.serverSubmission,
        answers: record.answers,
      })
    }
    for (const record of eligibleDecisions) {
      await send(`decision:${record.candidateId}:${record.updatedAt}`, {
        schema: 1,
        type: "candidate_decision",
        id: `candidate-${record.candidateId}`,
        candidateId: record.candidateId,
        candidateNumber: record.candidateNumber,
        candidateName: record.candidateName,
        decision: record.decision,
        notTakenComment: record.notTakenComment,
        updatedAt: record.updatedAt,
      })
    }

    return {
      pairingConfigured,
      connected,
      totalRecords: recordKeys.length,
      sentRecords,
      alreadySyncedRecords: recordKeys.filter((key) => sentInCurrentConnection.has(key)).length,
      failedRecords,
    }
  })().catch((error) => ({
    pairingConfigured: currentStatus?.pairingConfigured ?? false,
    connected: (currentStatus?.authenticatedCount ?? 0) > 0,
    totalRecords: 0,
    sentRecords: 0,
    alreadySyncedRecords: 0,
    failedRecords: 0,
    error: userFacingError(error, "Impossible de synchroniser le contenu Bluetooth."),
  })).finally(() => {
    pumping = null
    if (pumpAgain) {
      pumpAgain = false
      void pumpNearbyPhotos()
    }
  })
  return pumping
}

export async function syncNearbyPhotosNow() {
  updateConnection(await startNearbySync())
  return pumpNearbyPhotos()
}

export function initializeNearbyPhotoSync() {
  if (!isNearbySyncAvailable()) return Promise.resolve()
  if (initialization) return initialization
  initialization = (async () => {
    await onNearbySyncStatus(updateConnection)
    await onNearbyRecordReceived(({ record }) => {
      void receiveRecord(record).then(() => pumpNearbyPhotos())
    })
    subscribeToNearbyFacePhotos(() => void pumpNearbyPhotos())
    subscribeToPendingCandidatePhotos(() => void pumpNearbyPhotos())
    subscribeToNearbyInterviews(() => void pumpNearbyPhotos())
    subscribeToCandidateDecisions(() => void pumpNearbyPhotos())
    const pendingInterviews = await getPendingInterviews().catch(() => [])
    for (const interview of pendingInterviews) {
      await rememberLocalInterviewSection(interview).catch(() => undefined)
    }
    const existingRecords = await listNearbyFacePhotos()
    const migratedCandidates = new Set(existingRecords.map((record) => record.candidateId))
    const archives = await listNativePackages().catch(() => [])
    archives.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    for (const archive of archives) {
      if (archive.kind === "interview") {
        const payload = JSON.parse(archive.payloadJson) as Omit<PendingInterview, "createdAt" | "attempts">
        await rememberLocalInterviewSection({
          ...payload,
          createdAt: archive.createdAt,
          attempts: 0,
        }).catch(() => undefined)
        continue
      }
      if (archive.kind !== "candidate_photos") continue
      if (photoPredatesLastPurge(archive.createdAt)) continue
      const payload = JSON.parse(archive.payloadJson) as { candidateId?: number }
      const candidateId = payload.candidateId
      const firstPath = (JSON.parse(archive.filePathsJson) as string[])[0]
      if (candidateId === undefined || !firstPath || migratedCandidates.has(candidateId)) continue
      const file = await Filesystem.readFile({ path: firstPath, directory: Directory.Data }).catch(() => null)
      if (!file) continue
      const facePhoto = typeof file.data === "string"
        ? base64ToBlob(file.data, "image/jpeg")
        : file.data
      const thumbnail = await rememberCandidateFacePhoto(candidateId, facePhoto).catch(() => null)
      if (!thumbnail) continue
      await rememberNearbyFacePhoto({
        id: archive.id,
        candidateId,
        candidateNumber: archive.candidateNumber,
        candidateName: archive.candidateName,
        createdAt: archive.createdAt,
        photo: thumbnail,
      })
      migratedCandidates.add(candidateId)
    }
    updateConnection(await startNearbySync())
  })().catch((error) => {
    initialization = null
    throw error
  })
  return initialization
}
