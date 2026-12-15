import type {
  AnswerValue,
  CandidateDetails,
  InterviewFormDefinition,
  PracticalTask,
  PracticalTaskAnswers,
} from "../api/candidateInterviews"
import type { RosterCandidate } from "../api/candidateRoster"
import type {
  CompletedInterviewDetail,
  CompletedInterviewSummary,
} from "../api/candidateInterviewResults"

const DATABASE_NAME = "vegibec-candidate-interviews"
const DATABASE_VERSION = 1
const CACHE_STORE = "cache"
const DRAFT_STORE = "drafts"
const PENDING_STORE = "pendingInterviews"
const FORM_CACHE_KEY = "activeInterviewForm"
const ROSTER_CACHE_KEY = "candidateRoster"
const CUSTOM_PRACTICAL_TASKS_CACHE_KEY = "customPracticalTasks"
const COMPLETED_INTERVIEWS_CACHE_KEY = "completedInterviews"
const COMPLETED_INTERVIEW_CACHE_PREFIX = "completedInterview:"
export const LEGACY_INTERVIEW_DRAFT_ID = "currentInterview"
const pendingInterviewsChanged = new EventTarget()

type CacheRecord<T> = {
  key: string
  value: T
  updatedAt: string
}

export type InterviewDraft = {
  id: string
  sectionCode?: string
  candidate: CandidateDetails
  answers: Record<number, AnswerValue>
  practicalTaskAnswers?: PracticalTaskAnswers
  generalInformationComment?: string
  step: number
  updatedAt: string
}

export type PendingInterview = {
  clientSubmissionId: string
  sectionCode?: string
  candidate: CandidateDetails
  answers: Record<number, AnswerValue>
  practicalTaskAnswers?: PracticalTaskAnswers
  customPracticalTasks?: PracticalTask[]
  generalInformationComment?: string
  createdAt: string
  attempts: number
  lastError?: string
  testOnly?: boolean
}

let databasePromise: Promise<IDBDatabase> | null = null

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."))
  })
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."))
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted."))
  })
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise

  databasePromise = new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB is not supported by this browser."))
      return
    }

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)

    request.onupgradeneeded = () => {
      const database = request.result

      if (!database.objectStoreNames.contains(CACHE_STORE)) {
        database.createObjectStore(CACHE_STORE, { keyPath: "key" })
      }

      if (!database.objectStoreNames.contains(DRAFT_STORE)) {
        database.createObjectStore(DRAFT_STORE, { keyPath: "id" })
      }

      if (!database.objectStoreNames.contains(PENDING_STORE)) {
        const pendingStore = database.createObjectStore(PENDING_STORE, {
          keyPath: "clientSubmissionId",
        })
        pendingStore.createIndex("createdAt", "createdAt")
      }
    }

    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => database.close()
      resolve(database)
    }
    request.onerror = () => {
      databasePromise = null
      reject(request.error ?? new Error("Unable to open the offline database."))
    }
    request.onblocked = () => {
      databasePromise = null
      reject(new Error("The offline database upgrade is blocked by another tab."))
    }
  })

  return databasePromise
}

async function cacheValue<T>(key: string, value: T) {
  const database = await openDatabase()
  const transaction = database.transaction(CACHE_STORE, "readwrite")
  transaction.objectStore(CACHE_STORE).put({
    key,
    value,
    updatedAt: new Date().toISOString(),
  } satisfies CacheRecord<T>)
  await transactionComplete(transaction)
}

async function getCachedValue<T>(key: string) {
  const database = await openDatabase()
  const transaction = database.transaction(CACHE_STORE, "readonly")
  const record = await requestResult(
    transaction.objectStore(CACHE_STORE).get(key),
  ) as CacheRecord<T> | undefined
  await transactionComplete(transaction)
  return record?.value ?? null
}

export const cacheInterviewFormDefinition = (definition: InterviewFormDefinition) =>
  cacheValue(FORM_CACHE_KEY, definition)

export const getCachedInterviewFormDefinition = () => getCachedValue<InterviewFormDefinition>(FORM_CACHE_KEY)

export const getCustomPracticalTasks = () =>
  getCachedValue<PracticalTask[]>(CUSTOM_PRACTICAL_TASKS_CACHE_KEY)

export async function saveCustomPracticalTask(task: PracticalTask) {
  const current = await getCustomPracticalTasks() ?? []
  const next = [...current.filter((item) => item.id !== task.id), task]
  await cacheValue(CUSTOM_PRACTICAL_TASKS_CACHE_KEY, next)
  return next
}

const candidateNumberValue = (value: string | null | undefined) => {
  const number = typeof value === "string" ? value.trim() : ""
  return number || null
}

export async function cacheCandidateRoster(
  candidates: RosterCandidate[],
  pendingCandidateNumbers: ReadonlyMap<number, string> = new Map(),
) {
  const database = await openDatabase()
  const transaction = database.transaction(CACHE_STORE, "readwrite")
  const store = transaction.objectStore(CACHE_STORE)
  const merged = candidates.map((candidate) => ({
    ...candidate,
    candidate_number: candidateNumberValue(candidate.candidate_number)
      ?? candidateNumberValue(pendingCandidateNumbers.get(candidate.id))
      ?? null,
  }))
  store.put({
    key: ROSTER_CACHE_KEY,
    value: merged,
    updatedAt: new Date().toISOString(),
  } satisfies CacheRecord<RosterCandidate[]>)
  await transactionComplete(transaction)
  return merged
}

export const getCachedCandidateRoster = () => getCachedValue<RosterCandidate[]>(ROSTER_CACHE_KEY)

export const cacheCompletedInterviewSummaries = (interviews: CompletedInterviewSummary[]) =>
  cacheValue(COMPLETED_INTERVIEWS_CACHE_KEY, interviews)

export const getCachedCompletedInterviewSummaries = () =>
  getCachedValue<CompletedInterviewSummary[]>(COMPLETED_INTERVIEWS_CACHE_KEY)

export const getCachedCompletedInterview = (id: string) =>
  getCachedValue<CompletedInterviewDetail>(`${COMPLETED_INTERVIEW_CACHE_PREFIX}${id}`)

export async function cacheCompletedInterview(interview: CompletedInterviewDetail) {
  await cacheValue(`${COMPLETED_INTERVIEW_CACHE_PREFIX}${interview.id}`, interview)
  const summaries = await getCachedCompletedInterviewSummaries() ?? []
  const summary: CompletedInterviewSummary = {
    id: interview.id,
    candidateId: interview.candidateId,
    candidateNumber: interview.candidateNumber,
    candidateName: interview.candidateName,
    phoneNumber1: interview.phoneNumber1,
    phoneNumber2: interview.phoneNumber2,
    photoUrl: interview.photoUrl,
    completedAt: interview.completedAt,
    decision: interview.decision,
    notTakenComment: interview.notTakenComment,
    sectionCodes: interview.sectionCodes,
  }
  await cacheCompletedInterviewSummaries([
    summary,
    ...summaries.filter((item) => item.id !== interview.id),
  ].sort((left, right) => (right.completedAt ?? "").localeCompare(left.completedAt ?? "")))
}

export async function updateCachedCandidateNumber(candidateId: number, candidateNumber: string) {
  const safeCandidateNumber = candidateNumberValue(candidateNumber)
  if (!safeCandidateNumber) return
  const database = await openDatabase()
  const transaction = database.transaction([CACHE_STORE, DRAFT_STORE, PENDING_STORE], "readwrite")
  const store = transaction.objectStore(CACHE_STORE)
  const records = await requestResult(store.getAll()) as CacheRecord<unknown>[]
  const updatedAt = new Date().toISOString()

  for (const record of records) {
    if (record.key === ROSTER_CACHE_KEY && Array.isArray(record.value)) {
      store.put({
        ...record,
        value: (record.value as RosterCandidate[]).map((candidate) =>
          candidate.id === candidateId
            ? { ...candidate, candidate_number: safeCandidateNumber }
            : candidate,
        ),
        updatedAt,
      })
    } else if (record.key === COMPLETED_INTERVIEWS_CACHE_KEY && Array.isArray(record.value)) {
      store.put({
        ...record,
        value: (record.value as CompletedInterviewSummary[]).map((interview) =>
          interview.candidateId === candidateId
            ? { ...interview, candidateNumber: safeCandidateNumber }
            : interview,
        ),
        updatedAt,
      })
    } else if (record.key.startsWith(COMPLETED_INTERVIEW_CACHE_PREFIX)) {
      const interview = record.value as CompletedInterviewDetail
      if (interview.candidateId === candidateId) {
        store.put({
          ...record,
          value: { ...interview, candidateNumber: safeCandidateNumber },
          updatedAt,
        })
      }
    }
  }

  const draftStore = transaction.objectStore(DRAFT_STORE)
  const drafts = await requestResult(draftStore.getAll()) as InterviewDraft[]
  drafts.forEach((draft) => {
    if (draft.candidate.candidateId !== candidateId) return
    draftStore.put({
      ...draft,
      candidate: { ...draft.candidate, candidateNumber: safeCandidateNumber },
    })
  })

  const pendingStore = transaction.objectStore(PENDING_STORE)
  const pending = await requestResult(pendingStore.getAll()) as PendingInterview[]
  pending.forEach((interview) => {
    if (interview.candidate.candidateId !== candidateId) return
    pendingStore.put({
      ...interview,
      candidate: { ...interview.candidate, candidateNumber: safeCandidateNumber },
    })
  })
  await transactionComplete(transaction)
  pendingInterviewsChanged.dispatchEvent(new Event("change"))
}

export async function removeCachedCandidate(candidateId: number) {
  const database = await openDatabase()
  const transaction = database.transaction(CACHE_STORE, "readwrite")
  const store = transaction.objectStore(CACHE_STORE)
  const record = await requestResult(store.get(ROSTER_CACHE_KEY)) as CacheRecord<RosterCandidate[]> | undefined
  if (record) {
    record.value = record.value.filter((candidate) => candidate.id !== candidateId)
    record.updatedAt = new Date().toISOString()
    store.put(record)
  }
  await transactionComplete(transaction)
}

export const cacheCandidateFacePhoto = (candidateId: number, photo: Blob) =>
  cacheValue(`candidateFacePhoto:${candidateId}`, photo)

export const getCachedCandidateFacePhoto = (candidateId: number) =>
  getCachedValue<Blob>(`candidateFacePhoto:${candidateId}`)

export async function clearCachedCandidatePhotos() {
  const database = await openDatabase()
  const transaction = database.transaction(CACHE_STORE, "readwrite")
  const store = transaction.objectStore(CACHE_STORE)
  const records = await requestResult(store.getAll()) as CacheRecord<unknown>[]

  for (const record of records) {
    if (record.key.startsWith("candidateFacePhoto:")) {
      store.delete(record.key)
      continue
    }
    if (record.key === ROSTER_CACHE_KEY && Array.isArray(record.value)) {
      store.put({
        ...record,
        value: (record.value as RosterCandidate[]).map((candidate) => ({
          ...candidate,
          first_photo_url: null,
        })),
        updatedAt: new Date().toISOString(),
      })
      continue
    }
    if (record.key === COMPLETED_INTERVIEWS_CACHE_KEY && Array.isArray(record.value)) {
      store.put({
        ...record,
        value: (record.value as CompletedInterviewSummary[]).map((interview) => ({
          ...interview,
          photoUrl: undefined,
        })),
        updatedAt: new Date().toISOString(),
      })
      continue
    }
    if (record.key.startsWith(COMPLETED_INTERVIEW_CACHE_PREFIX)) {
      store.put({
        ...record,
        value: {
          ...(record.value as CompletedInterviewDetail),
          photoUrl: undefined,
        },
        updatedAt: new Date().toISOString(),
      })
    }
  }

  await transactionComplete(transaction)
}

export async function clearLocalCandidateNumbers() {
  const database = await openDatabase()
  const transaction = database.transaction([CACHE_STORE, DRAFT_STORE, PENDING_STORE], "readwrite")
  const cacheStore = transaction.objectStore(CACHE_STORE)
  const cacheRecords = await requestResult(cacheStore.getAll()) as CacheRecord<unknown>[]
  const updatedAt = new Date().toISOString()

  for (const record of cacheRecords) {
    if (record.key === ROSTER_CACHE_KEY && Array.isArray(record.value)) {
      cacheStore.put({
        ...record,
        value: (record.value as RosterCandidate[]).map((candidate) => ({ ...candidate, candidate_number: null })),
        updatedAt,
      })
    } else if (record.key === COMPLETED_INTERVIEWS_CACHE_KEY && Array.isArray(record.value)) {
      cacheStore.put({
        ...record,
        value: (record.value as CompletedInterviewSummary[]).map((interview) => ({ ...interview, candidateNumber: "" })),
        updatedAt,
      })
    } else if (record.key.startsWith(COMPLETED_INTERVIEW_CACHE_PREFIX)) {
      cacheStore.put({
        ...record,
        value: { ...(record.value as CompletedInterviewDetail), candidateNumber: "" },
        updatedAt,
      })
    }
  }

  const draftStore = transaction.objectStore(DRAFT_STORE)
  const drafts = await requestResult(draftStore.getAll()) as InterviewDraft[]
  drafts.forEach((draft) => draftStore.put({
    ...draft,
    candidate: { ...draft.candidate, candidateNumber: undefined },
  }))

  const pendingStore = transaction.objectStore(PENDING_STORE)
  const pending = await requestResult(pendingStore.getAll()) as PendingInterview[]
  pending.forEach((interview) => pendingStore.put({
    ...interview,
    candidate: { ...interview.candidate, candidateNumber: undefined },
  }))

  await transactionComplete(transaction)
  pendingInterviewsChanged.dispatchEvent(new Event("change"))
}

export async function clearTabletInterviewWorkData() {
  const database = await openDatabase()
  const transaction = database.transaction([CACHE_STORE, DRAFT_STORE, PENDING_STORE], "readwrite")
  const cacheStore = transaction.objectStore(CACHE_STORE)
  const cacheRecords = await requestResult(cacheStore.getAll()) as CacheRecord<unknown>[]
  const updatedAt = new Date().toISOString()
  for (const record of cacheRecords) {
    if (record.key === FORM_CACHE_KEY) continue
    if (record.key === ROSTER_CACHE_KEY && Array.isArray(record.value)) {
      cacheStore.put({
        ...record,
        value: (record.value as RosterCandidate[]).map((candidate) => ({
          ...candidate,
          candidate_number: null,
          first_photo_url: null,
          completed_section_codes: [],
        })),
        updatedAt,
      })
      continue
    }
    cacheStore.delete(record.key)
  }
  transaction.objectStore(DRAFT_STORE).clear()
  transaction.objectStore(PENDING_STORE).clear()
  await transactionComplete(transaction)
  pendingInterviewsChanged.dispatchEvent(new Event("change"))
}

export async function saveInterviewDraft(draft: InterviewDraft) {
  const database = await openDatabase()
  const transaction = database.transaction(DRAFT_STORE, "readwrite")
  transaction.objectStore(DRAFT_STORE).put(draft)
  await transactionComplete(transaction)
}

export async function getInterviewDraft(id: string) {
  const database = await openDatabase()
  const transaction = database.transaction(DRAFT_STORE, "readonly")
  const draft = await requestResult(
    transaction.objectStore(DRAFT_STORE).get(id),
  ) as InterviewDraft | undefined
  await transactionComplete(transaction)
  return draft ?? null
}

export async function listInterviewDrafts() {
  const database = await openDatabase()
  const transaction = database.transaction(DRAFT_STORE, "readonly")
  const drafts = await requestResult(transaction.objectStore(DRAFT_STORE).getAll()) as InterviewDraft[]
  await transactionComplete(transaction)
  return drafts
}

export async function removeInterviewDraft(id: string) {
  const database = await openDatabase()
  const transaction = database.transaction(DRAFT_STORE, "readwrite")
  transaction.objectStore(DRAFT_STORE).delete(id)
  await transactionComplete(transaction)
}

export async function queueInterview(interview: PendingInterview, draftId?: string) {
  const database = await openDatabase()
  const transaction = database.transaction(draftId ? [PENDING_STORE, DRAFT_STORE] : PENDING_STORE, "readwrite")
  transaction.objectStore(PENDING_STORE).put(interview)
  if (draftId) transaction.objectStore(DRAFT_STORE).delete(draftId)
  await transactionComplete(transaction)
  pendingInterviewsChanged.dispatchEvent(new Event("change"))
}

export async function getPendingInterviews() {
  const database = await openDatabase()
  const transaction = database.transaction(PENDING_STORE, "readonly")
  const pending = await requestResult(
    transaction.objectStore(PENDING_STORE).index("createdAt").getAll(),
  ) as PendingInterview[]
  await transactionComplete(transaction)
  return pending
}

export async function removePendingInterview(clientSubmissionId: string) {
  const database = await openDatabase()
  const transaction = database.transaction(PENDING_STORE, "readwrite")
  transaction.objectStore(PENDING_STORE).delete(clientSubmissionId)
  await transactionComplete(transaction)
  pendingInterviewsChanged.dispatchEvent(new Event("change"))
}

export function subscribeToPendingInterviews(listener: () => void) {
  pendingInterviewsChanged.addEventListener("change", listener)
  return () => pendingInterviewsChanged.removeEventListener("change", listener)
}

export async function markPendingInterviewAttempt(
  interview: PendingInterview,
  error: string,
) {
  await queueInterview({
    ...interview,
    attempts: interview.attempts + 1,
    lastError: error,
  })
}
