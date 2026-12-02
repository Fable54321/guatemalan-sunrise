import {
  broadcastNearbyRecord,
  isNearbySyncAvailable,
  onNearbyRecordReceived,
  onNearbySyncStatus,
  startNearbySync,
  type NearbyFacePhotoRecord,
  type NearbySyncStatus,
} from "../native/nearbySync"
import { storeCandidateFacePhoto } from "./candidateFacePhotos"
import { rememberNearbyFacePhoto, listNearbyFacePhotos, subscribeToNearbyFacePhotos } from "./nearbyPhotoDb"
import { updateCachedCandidateNumber } from "./interviewDb"
import { rememberCandidateFacePhoto } from "./candidateFacePhotos"
import { listNativePackages } from "../native/nativeArchive"
import { Directory, Filesystem } from "@capacitor/filesystem"

let initialization: Promise<void> | null = null
let connectionSignature = ""
let sentInCurrentConnection = new Set<string>()
let pumping: Promise<NearbyPhotoSyncResult> | null = null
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

function isFacePhotoRecord(record: NearbyFacePhotoRecord) {
  return record?.schema === 1
    && record.type === "candidate_face_photo"
    && typeof record.id === "string"
    && Number.isInteger(record.candidateId)
    && typeof record.photoBase64 === "string"
    && record.photoBase64.length > 0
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

async function receiveRecord(record: NearbyFacePhotoRecord) {
  if (!isFacePhotoRecord(record)) return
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
}

export function pumpNearbyPhotos() {
  if (pumping) return pumping
  pumping = (async () => {
    const records = await listNearbyFacePhotos()
    const pairingConfigured = currentStatus?.pairingConfigured ?? false
    const connected = (currentStatus?.authenticatedCount ?? 0) > 0
    if (!pairingConfigured || !connected) {
      return {
        pairingConfigured,
        connected,
        totalRecords: records.length,
        sentRecords: 0,
        alreadySyncedRecords: records.filter((record) => sentInCurrentConnection.has(record.id)).length,
        failedRecords: 0,
      }
    }

    let sentRecords = 0
    let failedRecords = 0
    for (const record of records) {
      if (sentInCurrentConnection.has(record.id)) continue
      try {
        const wireRecord: NearbyFacePhotoRecord = {
          schema: 1,
          type: "candidate_face_photo",
          id: record.id,
          candidateId: record.candidateId,
          candidateNumber: record.candidateNumber,
          candidateName: record.candidateName,
          createdAt: record.createdAt,
          mimeType: record.photo.type || "image/jpeg",
          photoBase64: await blobToBase64(record.photo),
        }
        const result = await broadcastNearbyRecord(wireRecord)
        if (result.recipientCount > 0) {
          sentInCurrentConnection.add(record.id)
          sentRecords += 1
        } else {
          failedRecords += 1
        }
      } catch {
        failedRecords += 1
      }
    }

    return {
      pairingConfigured,
      connected,
      totalRecords: records.length,
      sentRecords,
      alreadySyncedRecords: records.filter((record) => sentInCurrentConnection.has(record.id)).length,
      failedRecords,
    }
  })().catch((error) => ({
    pairingConfigured: currentStatus?.pairingConfigured ?? false,
    connected: (currentStatus?.authenticatedCount ?? 0) > 0,
    totalRecords: 0,
    sentRecords: 0,
    alreadySyncedRecords: 0,
    failedRecords: 0,
    error: error instanceof Error ? error.message : "Unable to synchronize nearby photos",
  })).finally(() => {
    pumping = null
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
    const existingRecords = await listNearbyFacePhotos()
    const migratedCandidates = new Set(existingRecords.map((record) => record.candidateId))
    const archives = await listNativePackages().catch(() => [])
    archives.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    for (const archive of archives) {
      if (archive.kind !== "candidate_photos") continue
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
