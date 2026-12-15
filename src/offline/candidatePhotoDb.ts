import type { CandidatePhotoUpload } from "../api/candidatePhotos"

const DATABASE_NAME = "vegibec-candidate-photos"
const STORE_NAME = "pendingPhotoUploads"
const SERVER_SYNCED_UPLOADS_KEY = "vegibec:candidate-photo-server-synced"
const photoQueueChanged = new EventTarget()

export type PendingCandidatePhotos = CandidatePhotoUpload & {
  createdAt: string
  updatedAt?: string
  lastError?: string
}

function readServerSyncedUploads() {
  try {
    const value = JSON.parse(localStorage.getItem(SERVER_SYNCED_UPLOADS_KEY) || "[]") as unknown
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [])
  } catch {
    return new Set<string>()
  }
}

export function candidatePhotoUploadWasServerSynced(id: string) {
  return readServerSyncedUploads().has(id)
}

export function markCandidatePhotoUploadServerSynced(id: string) {
  const synced = readServerSyncedUploads()
  if (synced.has(id)) return
  synced.add(id)
  try {
    localStorage.setItem(SERVER_SYNCED_UPLOADS_KEY, JSON.stringify([...synced]))
  } catch {
    // Upload IDs are idempotent, so retrying remains safe if this marker cannot be stored.
  }
}

export function clearServerSyncedCandidatePhotoUploads() {
  try {
    localStorage.removeItem(SERVER_SYNCED_UPLOADS_KEY)
  } catch {
    // The upload queue can still be cleared if localStorage is unavailable.
  }
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"))
  })
}

function transactionComplete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"))
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"))
  })
}

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("Unable to open photo storage"))
  })
}

export async function queueCandidatePhotos(upload: PendingCandidatePhotos) {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  transaction.objectStore(STORE_NAME).put(upload)
  await transactionComplete(transaction)
  database.close()
  photoQueueChanged.dispatchEvent(new Event("change"))
}

export async function getPendingCandidatePhotos() {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readonly")
  const uploads = await requestResult(transaction.objectStore(STORE_NAME).getAll()) as PendingCandidatePhotos[]
  await transactionComplete(transaction)
  database.close()
  return uploads.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

export async function removePendingCandidatePhotos(id: string) {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  transaction.objectStore(STORE_NAME).delete(id)
  await transactionComplete(transaction)
  database.close()
  photoQueueChanged.dispatchEvent(new Event("change"))
}

export async function updatePendingCandidatePhotoNumber(
  candidateId: number,
  candidateNumber: string,
) {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  const store = transaction.objectStore(STORE_NAME)
  const uploads = await requestResult(store.getAll()) as PendingCandidatePhotos[]
  const updatedAt = new Date().toISOString()
  for (const upload of uploads) {
    if (upload.candidateId !== candidateId) continue
    store.put({
      ...upload,
      candidateNumber,
      assignNumber: true,
      updatedAt,
      lastError: undefined,
    })
  }
  await transactionComplete(transaction)
  database.close()
  photoQueueChanged.dispatchEvent(new Event("change"))
}

export async function clearPendingCandidatePhotos() {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  transaction.objectStore(STORE_NAME).clear()
  await transactionComplete(transaction)
  database.close()
  photoQueueChanged.dispatchEvent(new Event("change"))
}

export function subscribeToPendingCandidatePhotos(listener: () => void) {
  photoQueueChanged.addEventListener("change", listener)
  return () => photoQueueChanged.removeEventListener("change", listener)
}
