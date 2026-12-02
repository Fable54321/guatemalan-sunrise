import type { CandidateDecisionRecord } from "../types/candidateDecision"

const DATABASE_NAME = "vegibec-candidate-decisions"
const STORE_NAME = "decisions"
const decisionsChanged = new EventTarget()

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("Candidate decision storage request failed"))
  })
}

function transactionComplete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error("Candidate decision transaction failed"))
    transaction.onabort = () => reject(transaction.error ?? new Error("Candidate decision transaction aborted"))
  })
}

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: "candidateId" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("Unable to open candidate decision storage"))
  })
}

export async function rememberCandidateDecision(record: CandidateDecisionRecord) {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  const store = transaction.objectStore(STORE_NAME)
  const existing = await requestResult(store.get(record.candidateId)) as CandidateDecisionRecord | undefined
  const changed = !existing
    || existing.updatedAt < record.updatedAt
    || (existing.updatedAt === record.updatedAt && existing.pendingServer && !record.pendingServer)
  if (changed) store.put(record)
  await transactionComplete(transaction)
  database.close()
  if (changed) decisionsChanged.dispatchEvent(new Event("change"))
  return changed
}

export async function seedCandidateDecision(record: Omit<CandidateDecisionRecord, "pendingServer">) {
  const existing = await getCandidateDecision(record.candidateId)
  if (existing && existing.updatedAt >= record.updatedAt) return existing
  await rememberCandidateDecision({ ...record, pendingServer: false })
  return { ...record, pendingServer: false }
}

export async function getCandidateDecision(candidateId: number) {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readonly")
  const record = await requestResult(transaction.objectStore(STORE_NAME).get(candidateId)) as CandidateDecisionRecord | undefined
  await transactionComplete(transaction)
  database.close()
  return record ?? null
}

export async function listCandidateDecisions() {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readonly")
  const records = await requestResult(transaction.objectStore(STORE_NAME).getAll()) as CandidateDecisionRecord[]
  await transactionComplete(transaction)
  database.close()
  return records
}

export async function markCandidateDecisionSynced(candidateId: number, updatedAt: string) {
  const record = await getCandidateDecision(candidateId)
  if (!record || record.updatedAt !== updatedAt || !record.pendingServer) return
  await rememberCandidateDecision({ ...record, pendingServer: false })
}

export async function getLocalBlacklistedCandidateIds() {
  return new Set((await listCandidateDecisions())
    .filter((record) => record.decision === "blacklisted")
    .map((record) => record.candidateId))
}

export async function clearCandidateDecisionNumbers() {
  const records = await listCandidateDecisions()
  await Promise.all(records.map((record) => rememberCandidateDecision({
    ...record,
    candidateNumber: "",
    updatedAt: new Date(Date.parse(record.updatedAt) + 1).toISOString(),
  })))
}

export async function clearAllCandidateDecisions() {
  const database = await openDatabase()
  const transaction = database.transaction(STORE_NAME, "readwrite")
  transaction.objectStore(STORE_NAME).clear()
  await transactionComplete(transaction)
  database.close()
  decisionsChanged.dispatchEvent(new Event("change"))
}

export function subscribeToCandidateDecisions(listener: () => void) {
  decisionsChanged.addEventListener("change", listener)
  return () => decisionsChanged.removeEventListener("change", listener)
}
