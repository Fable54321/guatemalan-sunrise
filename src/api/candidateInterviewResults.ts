import type { InterviewFormDefinition } from "./candidateInterviews"
import { recruitmentRequest } from "./recruitmentSession"
import {
  cacheCompletedInterview,
  cacheCompletedInterviewSummaries,
  getCachedCompletedInterview,
  getCachedCompletedInterviewSummaries,
  getPendingInterviews,
  type PendingInterview,
} from "../offline/interviewDb"
import { getLocalInterviewFormDefinition } from "../offline/interviewQuestionsCache"

type JsonRecord = Record<string, unknown>

export type CandidateDecision = "taken" | "not_taken" | "blacklisted"

export type CompletedInterviewSummary = {
  id: string
  candidateId?: number
  candidateNumber: string
  candidateName: string
  photoUrl?: string
  completedAt?: string
  decision: CandidateDecision | null
  notTakenComment: string
}

export type InterviewResultAnswer = {
  id: string
  section: string
  question: string
  value: unknown
}

export type CompletedInterviewDetail = CompletedInterviewSummary & {
  generalInformationComment: string
  answers: InterviewResultAnswer[]
}

const asRecord = (value: unknown): JsonRecord =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {}

const asArray = (value: unknown): unknown[] => Array.isArray(value) ? value : []

const firstString = (...values: unknown[]) => {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim()
    if (typeof value === "number") return String(value)
  }
  return ""
}

const firstNumber = (...values: unknown[]) => {
  for (const value of values) {
    const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
    if (Number.isFinite(number)) return number
  }
  return undefined
}

const frenchSectionNames: Record<string, string> = {
  group_meeting: "Rencontre de groupe",
  "group meeting": "Rencontre de groupe",
  general_information: "Informations générales",
  "general information": "Informations générales",
  presentation: "Présentation",
  practical_exercises: "Exercices pratiques",
  "practical exercises": "Exercices pratiques",
  motivation: "Motivation",
  final_comments: "Commentaires finaux",
  "final comments": "Commentaires finaux",
}

function frenchSectionName(code: string, name: string) {
  return frenchSectionNames[code.toLocaleLowerCase()]
    ?? frenchSectionNames[name.toLocaleLowerCase()]
    ?? name
}

function unwrapInterview(value: unknown) {
  const record = asRecord(value)
  return asRecord(record.interview ?? record.result ?? record)
}

function summaryFrom(value: unknown): CompletedInterviewSummary | null {
  const interview = unwrapInterview(value)
  const candidate = asRecord(interview.candidate)
  const id = firstString(interview.id, interview.interview_id, interview.client_submission_id)
  if (!id) return null

  const firstName = firstString(interview.first_name, candidate.first_name, candidate.name)
  const lastName = firstString(interview.last_name, candidate.last_name, candidate.surname)
  const isBlacklisted = interview.is_blacklisted === true || candidate.is_blacklisted === true
  const isTaken = interview.is_taken ?? candidate.is_taken
  const rawNotTakenComment = interview.not_taken_comment ?? candidate.not_taken_comment
  const decision: CandidateDecision | null = isBlacklisted
    ? "blacklisted"
    : isTaken === true
      ? "taken"
      : isTaken === false && typeof rawNotTakenComment === "string"
        ? "not_taken"
        : null
  return {
    id,
    candidateId: firstNumber(interview.candidate_id, candidate.id, candidate.candidate_id),
    candidateNumber: firstString(
      interview.candidate_number,
      candidate.candidate_number,
      candidate.number,
    ),
    candidateName: firstString(
      interview.candidate_name,
      candidate.full_name,
      [firstName, lastName].filter(Boolean).join(" "),
    ) || "Candidat",
    photoUrl: firstString(
      interview.first_photo_url,
      interview.photo_url,
      candidate.first_photo_url,
      candidate.photo_url,
    ) || undefined,
    completedAt: firstString(
      interview.completed_at,
      interview.submitted_at,
      interview.created_at,
      interview.updated_at,
    ) || undefined,
    decision,
    notTakenComment: typeof rawNotTakenComment === "string" ? rawNotTakenComment : "",
  }
}

async function requestFirst(paths: string[]) {
  for (const [index, path] of paths.entries()) {
    const response = await recruitmentRequest(path, { signal: AbortSignal.timeout(15000) })
    if (response.ok) return response
    if (index === paths.length - 1 || (response.status !== 404 && response.status !== 405)) {
      throw new Error(`Impossible de charger les résultats (${response.status}).`)
    }
  }
  throw new Error("Impossible de charger les résultats.")
}

function collectionFrom(payload: unknown) {
  if (Array.isArray(payload)) return payload
  const record = asRecord(payload)
  for (const value of [record.interviews, record.results, record.data]) {
    if (Array.isArray(value)) return value
  }
  return []
}

async function fetchCompletedInterviews() {
  const response = await requestFirst([
    "/candidate-interviews?status=completed",
    "/candidate-interviews/results",
    "/candidate-interviews/completed",
  ])
  const payload = await response.json() as unknown
  const interviews = collectionFrom(payload)
    .map(summaryFrom)
    .filter((interview): interview is CompletedInterviewSummary => interview !== null)
    .sort((left, right) => (right.completedAt ?? "").localeCompare(left.completedAt ?? ""))
  await cacheCompletedInterviewSummaries(interviews).catch(() => undefined)
  void warmCompletedInterviewDetails(interviews)
  return interviews
}

function answerValue(answer: JsonRecord) {
  if (Object.hasOwn(answer, "value")) return answer.value
  if (Object.hasOwn(answer, "answer")) return answer.answer
  if (Object.hasOwn(answer, "answer_value")) return answer.answer_value
  if (Object.hasOwn(answer, "rating")) return answer.rating
  return null
}

function answerRows(interview: JsonRecord) {
  const direct = [interview.answers, interview.interview_answers, interview.responses]
    .find(Array.isArray)
  if (Array.isArray(direct)) return direct

  return asArray(interview.sections).flatMap((sectionValue) => {
    const section = asRecord(sectionValue)
    const sectionName = firstString(section.name, section.section_name, section.title)
    const rows = [section.answers, section.responses, section.questions].find(Array.isArray)
    return asArray(rows).map((row) => ({ ...asRecord(row), section_name: sectionName }))
  })
}

function normalizeAnswers(interview: JsonRecord, form: InterviewFormDefinition | null) {
  const questions = new Map(form?.questions.map((question) => [question.id, question]) ?? [])
  const sections = new Map(form?.sections.map((section) => [section.id, section.name]) ?? [])
  const practicalTasks = new Map(form?.practical_tasks.map((task) => [String(task.id), task]) ?? [])

  return answerRows(interview).map((value, index): InterviewResultAnswer => {
    const answer = asRecord(value)
    const questionRecord = asRecord(answer.question)
    const taskRecord = asRecord(answer.practical_task)
    const questionId = firstNumber(answer.question_id, questionRecord.id)
    const taskId = firstString(answer.practical_task_id, taskRecord.id)
    const question = questionId === undefined ? undefined : questions.get(questionId)
    const task = taskId ? practicalTasks.get(taskId) : undefined
    const sectionRecord = asRecord(answer.section ?? questionRecord.section ?? taskRecord.section)
    const sectionId = firstNumber(answer.section_id, questionRecord.section_id, taskRecord.section_id)
    const sectionCode = firstString(
      answer.section_code,
      sectionRecord.code,
      questionRecord.section_code,
      taskRecord.section_code,
      question?.section_code,
      task?.section_code,
    )
    const sectionName = firstString(
      answer.section_name,
      sectionRecord.name,
      question ? sections.get(question.section_id) : undefined,
      task ? sections.get(task.section_id) : undefined,
      sectionCode,
      sectionId === undefined ? undefined : sections.get(sectionId),
    ) || "Entrevue"
    const fallbackLabel = questionId !== undefined
      ? `Question ${questionId}`
      : taskId ? "Exercice pratique" : `Résultat ${index + 1}`

    return {
      id: firstString(answer.id, questionId, taskId, index),
      section: frenchSectionName(sectionCode, sectionName),
      question: firstString(
        answer.question_text,
        answer.label,
        questionRecord.question_text,
        questionRecord.label,
        taskRecord.description,
        question?.question_text,
        task?.description,
      ) || fallbackLabel,
      value: answerValue(answer),
    }
  })
}

async function fetchCompletedInterview(id: string) {
  const [response, form] = await Promise.all([
    requestFirst([
      `/candidate-interviews/${encodeURIComponent(id)}`,
      `/candidate-interviews/results/${encodeURIComponent(id)}`,
      `/candidate-interviews/completed/${encodeURIComponent(id)}`,
    ]),
    getLocalInterviewFormDefinition().catch(() => null),
  ])
  const payload = await response.json() as unknown
  const interview = unwrapInterview(payload)
  const summary = summaryFrom(interview)
  if (!summary) throw new Error("Cette entrevue est introuvable.")

  const result = {
    ...summary,
    generalInformationComment: firstString(
      interview.general_information_comment,
      interview.generalInformationComment,
      interview.comment,
    ),
    answers: normalizeAnswers(interview, form),
  } satisfies CompletedInterviewDetail
  await cacheCompletedInterview(result).catch(() => undefined)
  return result
}

function pendingSummary(interview: PendingInterview): CompletedInterviewSummary {
  return {
    id: interview.clientSubmissionId,
    candidateId: interview.candidate.candidateId,
    candidateNumber: interview.candidate.candidateNumber ?? "",
    candidateName: `${interview.candidate.firstName} ${interview.candidate.lastName}`.trim() || "Candidat",
    completedAt: interview.createdAt,
    decision: null,
    notTakenComment: "",
  }
}

async function pendingDetail(interview: PendingInterview) {
  const form = await getLocalInterviewFormDefinition()
  const questions = new Map(form.questions.map((question) => [question.id, question]))
  const sections = new Map(form.sections.map((section) => [section.id, section]))
  const tasks = new Map([
    ...form.practical_tasks,
    ...(interview.customPracticalTasks ?? []),
  ].map((task) => [String(task.id), task]))

  const result: CompletedInterviewDetail = {
    ...pendingSummary(interview),
    generalInformationComment: interview.generalInformationComment ?? "",
    answers: [
      ...Object.entries(interview.answers).map(([rawId, value]) => {
        const id = Number(rawId)
        const question = questions.get(id)
        const section = question ? sections.get(question.section_id) : undefined
        return {
          id: `question:${rawId}`,
          section: frenchSectionName(question?.section_code ?? "", section?.name ?? "Entrevue"),
          question: question?.question_text ?? `Question ${rawId}`,
          value,
        }
      }),
      ...Object.entries(interview.practicalTaskAnswers ?? {}).map(([id, value]) => {
        const task = tasks.get(id)
        const section = task ? sections.get(task.section_id) : undefined
        return {
          id: `task:${id}`,
          section: frenchSectionName(task?.section_code ?? "", section?.name ?? "Exercices pratiques"),
          question: task?.description ?? "Exercice pratique",
          value,
        }
      }),
    ],
  }
  return result
}

async function localPendingInterviews() {
  const pending = await getPendingInterviews().catch(() => [])
  return pending.filter((interview) => !interview.testOnly)
}

function mergeSummaries(
  serverOrCached: CompletedInterviewSummary[],
  pending: PendingInterview[],
) {
  const interviews = new Map(serverOrCached.map((interview) => [interview.id, interview]))
  pending.forEach((interview) => interviews.set(interview.clientSubmissionId, pendingSummary(interview)))
  return [...interviews.values()]
    .sort((left, right) => (right.completedAt ?? "").localeCompare(left.completedAt ?? ""))
}

const warmingDetails = new Set<string>()

async function warmCompletedInterviewDetails(interviews: CompletedInterviewSummary[]) {
  const queue = interviews
    .map((interview) => interview.id)
    .filter((id) => !warmingDetails.has(id))
  queue.forEach((id) => warmingDetails.add(id))
  let cursor = 0
  const worker = async () => {
    while (cursor < queue.length) {
      const id = queue[cursor++]
      try {
        if (!await getCachedCompletedInterview(id)) await fetchCompletedInterview(id)
      } catch {
        // A missing detail can be retried the next time results are refreshed.
      } finally {
        warmingDetails.delete(id)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
}

export async function getCompletedInterviews() {
  const pending = await localPendingInterviews()
  try {
    return mergeSummaries(await fetchCompletedInterviews(), pending)
  } catch (error) {
    const cached = await getCachedCompletedInterviewSummaries().catch(() => null)
    if (cached !== null || pending.length > 0) return mergeSummaries(cached ?? [], pending)
    throw error
  }
}

export async function getCompletedInterview(id: string) {
  try {
    return await fetchCompletedInterview(id)
  } catch (error) {
    const cached = await getCachedCompletedInterview(id).catch(() => null)
    if (cached) return cached
    const pending = (await localPendingInterviews())
      .find((interview) => interview.clientSubmissionId === id)
    if (pending) return pendingDetail(pending)
    throw error
  }
}

export async function warmCompletedInterviewResultsCache() {
  if (!navigator.onLine) return
  await getCompletedInterviews().catch(() => undefined)
}

export async function saveCandidateDecision(
  candidateId: number,
  decision: CandidateDecision,
  notTakenComment: string,
) {
  const response = await recruitmentRequest(
    `/candidate-interviews/roster/${candidateId}/decision`,
    {
      method: "PUT",
      signal: AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision,
        not_taken_comment: decision === "not_taken" ? notTakenComment : undefined,
      }),
    },
  )
  const payload = await response.json().catch(() => ({})) as JsonRecord
  if (!response.ok) {
    throw new Error(firstString(payload.error) || "Impossible d\u2019enregistrer la d\u00e9cision.")
  }
  const candidate = asRecord(payload.candidate)
  return {
    decision,
    notTakenComment: typeof candidate.not_taken_comment === "string"
      ? candidate.not_taken_comment
      : "",
  }
}
