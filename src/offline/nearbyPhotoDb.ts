const DATABASE_NAME = "vegibec-nearby-photo-sync"
const STORE_NAME = "facePhotos"
const nearbyPhotoQueueChanged = new EventTarget()

export type NearbyFacePhoto = {
  id: string
  candidateId: number
  candidateNumber: string
  candidateName: string
  createdAt: string
  photo: Blob
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("Nearby photo storage request failed"))
  })
}

function transactionComplete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error("Nearby photo storage transaction failed"))
    transaction.onabort = () => reject(transaction.error ?? new Error("Nearby photo storage transaction aborted"))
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
    request.onerror = () => reject(request.error ?? new Error("Unable to open nearby photo storage"))
  })
}

export async function rememberNearbyFacePhoto(record: NearbyFacePhoto) {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  const store = transaction.objectStore(STORE_NAME)
  const existing = await requestResult(store.get(record.id)) as NearbyFacePhoto | undefined
  if (!existing) store.put(record)
  await transactionComplete(transaction)
  database.close()
  if (!existing) nearbyPhotoQueueChanged.dispatchEvent(new Event("change"))
  return !existing
}

export async function listNearbyFacePhotos() {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readonly")
  const records = await requestResult(transaction.objectStore(STORE_NAME).getAll()) as NearbyFacePhoto[]
  await transactionComplete(transaction)
  database.close()
  return records.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

export async function getNearbyFacePhotoCandidateIds() {
  return new Set((await listNearbyFacePhotos()).map((record) => record.candidateId))
}

export async function clearNearbyFacePhotos() {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  transaction.objectStore(STORE_NAME).clear()
  await transactionComplete(transaction)
  database.close()
  nearbyPhotoQueueChanged.dispatchEvent(new Event("change"))
}

export function subscribeToNearbyFacePhotos(listener: () => void) {
  nearbyPhotoQueueChanged.addEventListener("change", listener)
  return () => nearbyPhotoQueueChanged.removeEventListener("change", listener)
}
