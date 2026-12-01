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
import { getPendingCandidatePhotos } from "./candidatePhotoDb"
import { rememberCandidateFacePhoto } from "./candidateFacePhotos"

let initialization: Promise<void> | null = null
let connectionSignature = ""
let sentInCurrentConnection = new Set<string>()
let pumping: Promise<void> | null = null
let currentStatus: NearbySyncStatus | undefined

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
    if (!currentStatus?.pairingConfigured || currentStatus.authenticatedCount < 1) return
    const records = await listNearbyFacePhotos()
    for (const record of records) {
      if (sentInCurrentConnection.has(record.id)) continue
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
      if (result.recipientCount > 0) sentInCurrentConnection.add(record.id)
    }
  })().catch(() => undefined).finally(() => {
    pumping = null
  })
  return pumping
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
    const pendingPhotos = await getPendingCandidatePhotos().catch(() => [])
    for (const upload of pendingPhotos) {
      const facePhoto = upload.photos[0]
      if (upload.candidateId === undefined || !facePhoto) continue
      const thumbnail = await rememberCandidateFacePhoto(upload.candidateId, facePhoto).catch(() => null)
      if (!thumbnail) continue
      await rememberNearbyFacePhoto({
        id: upload.id,
        candidateId: upload.candidateId,
        candidateNumber: upload.candidateNumber,
        candidateName: upload.candidateName,
        createdAt: upload.createdAt,
        photo: thumbnail,
      })
    }
    updateConnection(await startNearbySync())
  })().catch((error) => {
    initialization = null
    throw error
  })
  return initialization
}
