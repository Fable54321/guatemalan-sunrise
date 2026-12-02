import type { InterviewResultAnswer, CompletedInterviewDetail } from "../api/candidateInterviewResults"
import type { PendingInterview } from "./interviewDb"
import { getCachedCandidateRoster } from "./interviewDb"
import { getLocalInterviewFormDefinition } from "./interviewQuestionsCache"

const DATABASE_NAME = "vegibec-nearby-interview-sync"
const DATABASE_VERSION = 1
const MARKER_STORE = "sectionMarkers"
const SECTION_STORE = "interviewSections"
const nearbyInterviewsChanged = new EventTarget()

export type NearbyInterviewMarker = {
  key: string
  submissionId: string
  candidateId: number
  candidateNumber: string
  candidateName: string
  sectionCode: string
  sectionName: string
  createdAt: string
}

export type NearbyInterviewSection = NearbyInterviewMarker & {
  generalInformationComment: string
  answers: InterviewResultAnswer[]
}

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("Nearby interview storage request failed"))
  })
}

function transactionComplete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error("Nearby interview transaction failed"))
    transaction.onabort = () => reject(transaction.error ?? new Error("Nearby interview transaction aborted"))
  })
}

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(MARKER_STORE)) {
        request.result.createObjectStore(MARKER_STORE, { keyPath: "key" })
      }
      if (!request.result.objectStoreNames.contains(SECTION_STORE)) {
        request.result.createObjectStore(SECTION_STORE, { keyPath: "key" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error("Unable to open nearby interview storage"))
  })
}

export const interviewSectionKey = (candidateId: number, sectionCode: string) =>
  `${candidateId}:${sectionCode.trim().toLocaleLowerCase()}`

async function putNewest<T extends { key: string; createdAt: string }>(storeName: string, record: T) {
  const database = await openDatabase()
  const transaction = database.transaction(storeName, "readwrite")
  const store = transaction.objectStore(storeName)
  const existing = await requestResult(store.get(record.key)) as T | undefined
  const changed = !existing || existing.createdAt <= record.createdAt
  if (changed) store.put(record)
  await transactionComplete(transaction)
  database.close()
  if (changed) nearbyInterviewsChanged.dispatchEvent(new Event("change"))
  return changed
}

export function rememberNearbyInterviewMarker(marker: Omit<NearbyInterviewMarker, "key">) {
  return putNewest(MARKER_STORE, {
    ...marker,
    key: interviewSectionKey(marker.candidateId, marker.sectionCode),
  })
}

export async function rememberNearbyInterviewSection(section: Omit<NearbyInterviewSection, "key">) {
  const record = {
    ...section,
    key: interviewSectionKey(section.candidateId, section.sectionCode),
  }
  await rememberNearbyInterviewMarker(section)
  return putNewest(SECTION_STORE, record)
}

async function listStore<T>(storeName: string) {
  const database = await openDatabase()
  const transaction = database.transaction(storeName, "readonly")
  const records = await requestResult(transaction.objectStore(storeName).getAll()) as T[]
  await transactionComplete(transaction)
  database.close()
  return records
}

export const listNearbyInterviewMarkers = () => listStore<NearbyInterviewMarker>(MARKER_STORE)
export const listNearbyInterviewSections = () => listStore<NearbyInterviewSection>(SECTION_STORE)

export async function clearNearbyCandidateNumbers() {
  const database = await openDatabase()
  const transaction = database.transaction([MARKER_STORE, SECTION_STORE], "readwrite")
  for (const storeName of [MARKER_STORE, SECTION_STORE]) {
    const store = transaction.objectStore(storeName)
    const records = await requestResult(store.getAll()) as Array<NearbyInterviewMarker | NearbyInterviewSection>
    records.forEach((record) => store.put({ ...record, candidateNumber: "" }))
  }
  await transactionComplete(transaction)
  database.close()
  nearbyInterviewsChanged.dispatchEvent(new Event("change"))
}

export async function getRequiredInterviewSections() {
  const form = await getLocalInterviewFormDefinition()
  const sectionIdsWithFields = new Set([
    ...form.questions.map((question) => question.section_id),
    ...form.practical_tasks.map((task) => task.section_id),
  ])
  return form.sections
    .filter((section) => sectionIdsWithFields.has(section.id))
    .sort((left, right) => left.display_order - right.display_order || left.id - right.id)
}

export async function rememberLocalInterviewSection(interview: PendingInterview) {
  if (interview.candidate.candidateId === undefined || !interview.sectionCode) return false
  const [form, roster] = await Promise.all([
    getLocalInterviewFormDefinition(),
    getCachedCandidateRoster().catch(() => null),
  ])
  const section = form.sections.find((item) => item.code === interview.sectionCode)
  if (!section) return false
  const questions = new Map(form.questions.map((question) => [question.id, question]))
  const tasks = new Map([
    ...form.practical_tasks,
    ...(interview.customPracticalTasks ?? []),
  ].map((task) => [String(task.id), task]))
  const candidate = roster?.find((item) => item.id === interview.candidate.candidateId)
  return rememberNearbyInterviewSection({
    submissionId: interview.clientSubmissionId,
    candidateId: interview.candidate.candidateId,
    candidateNumber: interview.candidate.candidateNumber ?? candidate?.candidate_number ?? "",
    candidateName: `${interview.candidate.firstName} ${interview.candidate.lastName}`.trim() || "Candidat",
    sectionCode: interview.sectionCode,
    sectionName: section.name,
    createdAt: interview.createdAt,
    generalInformationComment: interview.generalInformationComment ?? "",
    answers: [
      ...Object.entries(interview.answers).map(([id, value]) => ({
        id: `${interview.clientSubmissionId}:question:${id}`,
        section: section.name,
        question: questions.get(Number(id))?.question_text ?? `Question ${id}`,
        value,
      })),
      ...Object.entries(interview.practicalTaskAnswers ?? {}).map(([id, value]) => ({
        id: `${interview.clientSubmissionId}:task:${id}`,
        section: section.name,
        question: tasks.get(id)?.description ?? "Exercice pratique",
        value,
      })),
    ],
  })
}

export async function listCompleteNearbyInterviews() {
  const [requiredSections, sections] = await Promise.all([
    getRequiredInterviewSections(),
    listNearbyInterviewSections(),
  ])
  const requiredCodes = requiredSections.map((section) => section.code)
  const grouped = new Map<number, NearbyInterviewSection[]>()
  sections.forEach((section) => {
    const current = grouped.get(section.candidateId) ?? []
    current.push(section)
    grouped.set(section.candidateId, current)
  })

  const complete: CompletedInterviewDetail[] = []
  for (const [candidateId, candidateSections] of grouped) {
    const byCode = new Map(candidateSections.map((section) => [section.sectionCode, section]))
    if (!requiredCodes.every((code) => byCode.has(code))) continue
    const ordered = requiredCodes.map((code) => byCode.get(code) as NearbyInterviewSection)
    const newest = [...ordered].sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
    const comments = ordered
      .filter((section) => section.generalInformationComment.trim())
      .map((section) => `${section.sectionName} : ${section.generalInformationComment.trim()}`)
    complete.push({
      id: `nearby:${candidateId}`,
      candidateId,
      candidateNumber: newest.candidateNumber,
      candidateName: newest.candidateName,
      completedAt: newest.createdAt,
      decision: null,
      notTakenComment: "",
      sectionCodes: requiredCodes,
      generalInformationComment: comments.join("\n\n"),
      answers: ordered.flatMap((section) => section.answers),
    })
  }
  return complete.sort((left, right) => (right.completedAt ?? "").localeCompare(left.completedAt ?? ""))
}

export async function getCompleteNearbyInterview(id: string) {
  const interviews = await listCompleteNearbyInterviews()
  return interviews.find((interview) => interview.id === id) ?? null
}

export function subscribeToNearbyInterviews(listener: () => void) {
  nearbyInterviewsChanged.addEventListener("change", listener)
  return () => nearbyInterviewsChanged.removeEventListener("change", listener)
}
