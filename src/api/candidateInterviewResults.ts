import type { AnswerType, InterviewFormDefinition } from "./candidateInterviews"
import { recruitmentRequest } from "./recruitmentSession"
import {
  cacheCompletedInterview,
  cacheCompletedInterviewSummaries,
  getCachedCompletedInterview,
  getCachedCompletedInterviewSummaries,
} from "../offline/interviewDb"
import { getLocalInterviewFormDefinition } from "../offline/interviewQuestionsCache"
import { getCompleteNearbyInterview, listCompleteNearbyInterviews } from "../offline/nearbyInterviewDb"
import type { CandidateDecision } from "../types/candidateDecision"
import { listCandidateDecisions, seedCandidateDecision } from "../offline/candidateDecisionDb"
import { photoPredatesLastPurge } from "../offline/candidatePhotoPurgeState"

type JsonRecord = Record<string, unknown>

export type { CandidateDecision } from "../types/candidateDecision"

export type CompletedInterviewSummary = {
  id: string
  candidateId?: number
  candidateNumber: string
  candidateName: string
  phoneNumber1?: string
  phoneNumber2?: string
  photoUrl?: string
  completedAt?: string
  decision: CandidateDecision | null
  decisionUpdatedAt?: string
  notTakenComment: string
  sectionCodes: string[]
}

export type IncompleteInterviewSummary = CompletedInterviewSummary

export type InterviewResultAnswer = {
  id: string
  section: string
  sectionCode?: string
  question: string
  answerType?: AnswerType
  value: unknown
}

export type CompletedInterviewDetail = CompletedInterviewSummary & {
  generalInformationComment: string
  answers: InterviewResultAnswer[]
}

const asRecord = (value: unknown): JsonRecord =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {}

const parsedRecord = (value: unknown): JsonRecord => {
  if (typeof value !== "string") return asRecord(value)
  try {
    return asRecord(JSON.parse(value))
  } catch {
    return {}
  }
}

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

const isTrueFlag = (value: unknown) =>
  value === true || value === 1 || value === "1" || value === "true"

const isFalseFlag = (value: unknown) =>
  value === false || value === 0 || value === "0" || value === "false"

const SCORE_SECTION_CODES = ["pascal", "giovanna", "walter"] as const

function scoreSectionCode(answer: InterviewResultAnswer) {
  const value = (answer.sectionCode || answer.section)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLocaleLowerCase()
  return SCORE_SECTION_CODES.find((code) => value === code)
}

function ratingValue(value: unknown) {
  const rating = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim() ? Number(value) : NaN
  return Number.isFinite(rating) && rating >= 1 && rating <= 5 ? rating : undefined
}

export function overallInterviewScore(answers: InterviewResultAnswer[]) {
  const ratings = new Map<string, number>()

  for (const code of SCORE_SECTION_CODES) {
    const sectionAnswers = answers.filter((answer) => scoreSectionCode(answer) === code)
    const typedRatings = sectionAnswers
      .filter((answer) => answer.answerType === "rating")
      .map((answer) => ratingValue(answer.value))
      .filter((value): value is number => value !== undefined)
    const fallbackRatings = sectionAnswers
      .map((answer) => ratingValue(answer.value))
      .filter((value): value is number => value !== undefined)
    const sectionRatings = typedRatings.length > 0 ? typedRatings : fallbackRatings

    // Missing sections are allowed so a partial interview can still show the
    // average of the ratings received so far. Multiple values remain ambiguous
    // for interviews created with an older question configuration.
    if (sectionRatings.length === 0) continue
    if (sectionRatings.length > 1) return undefined
    ratings.set(code, sectionRatings[0])
  }

  if (ratings.size === 0) return undefined

  const total = [...ratings.values()].reduce((sum, rating) => sum + rating, 0)
  return Math.round((total / (ratings.size * 5)) * 100)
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
  const id = firstString(interview.id, interview.interview_id, interview.client_submission_id)
  if (!id) return null

  const embeddedCandidate = asRecord(interview.candidate)
  const candidateInfoRecord = parsedRecord(
    interview.candidate_info ?? interview.candidateInfo,
  )
  const candidateId = firstNumber(
    interview.candidate_id,
    embeddedCandidate.id,
    embeddedCandidate.candidate_id,
    candidateInfoRecord.id,
    candidateInfoRecord.candidate_id,
  )
  const keyedCandidateInfo = candidateId === undefined
    ? {}
    : asRecord(candidateInfoRecord[String(candidateId)])
  const candidateInfo = Object.keys(keyedCandidateInfo).length > 0
    ? keyedCandidateInfo
    : candidateInfoRecord
  const candidate = { ...embeddedCandidate, ...candidateInfo }

  const firstName = firstString(candidate.surname, interview.first_name, candidate.first_name)
  const lastName = firstString(candidate.name, interview.last_name, candidate.last_name)
  const isBlacklisted = interview.is_blacklisted === true || candidate.is_blacklisted === true
  // candidate_info is the database snapshot attached to this interview and is
  // authoritative for selection, including while an interview is incomplete.
  const isTaken = candidateInfo.is_taken ?? interview.is_taken ?? embeddedCandidate.is_taken
  const rawNotTakenComment = interview.not_taken_comment ?? candidate.not_taken_comment
  const decision: CandidateDecision | null = isBlacklisted
    ? "blacklisted"
    : isTrueFlag(isTaken)
      ? "taken"
      : isFalseFlag(isTaken) && typeof rawNotTakenComment === "string"
        ? "not_taken"
        : null
  return {
    id,
    candidateId: candidateId ?? firstNumber(candidate.id, candidate.candidate_id),
    candidateNumber: firstString(
      interview.candidate_number,
      candidate.candidate_number,
      candidate.number,
    ),
    candidateName: firstString(
      [firstName, lastName].filter(Boolean).join(" "),
      interview.candidate_name,
      candidate.full_name,
    ) || "Candidat",
    phoneNumber1: firstString(
      interview.phone_number_1,
      interview.phoneNumber1,
      candidate.phone_number_1,
      candidate.phoneNumber1,
    ) || undefined,
    phoneNumber2: firstString(
      interview.phone_number_2,
      interview.phoneNumber2,
      candidate.phone_number_2,
      candidate.phoneNumber2,
    ) || undefined,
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
    decisionUpdatedAt: firstString(interview.decision_updated_at, candidate.decision_updated_at) || undefined,
    notTakenComment: typeof rawNotTakenComment === "string" ? rawNotTakenComment : "",
    sectionCodes: asArray(interview.section_codes ?? interview.sectionCodes)
      .filter((code): code is string => typeof code === "string" && Boolean(code)),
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
    .filter((interview): interview is CompletedInterviewSummary => interview !== null
      && interview.sectionCodes.length >= 3
      && !photoPredatesLastPurge(interview.completedAt ?? ""))
    .sort((left, right) => (right.completedAt ?? "").localeCompare(left.completedAt ?? ""))
  await cacheCompletedInterviewSummaries(interviews).catch(() => undefined)
  void warmCompletedInterviewDetails(interviews)
  return interviews
}

async function fetchIncompleteInterviews() {
  const response = await recruitmentRequest("/candidate-interviews/incomplete", {
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    throw new Error(`Impossible de charger les entrevues incomplètes (${response.status}).`)
  }
  const payload = await response.json() as unknown
  return collectionFrom(payload)
    .map(summaryFrom)
    .filter((interview): interview is IncompleteInterviewSummary =>
      interview !== null && interview.sectionCodes.length > 0)
    .sort((left, right) => (right.completedAt ?? "").localeCompare(left.completedAt ?? ""))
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
  const sectionOrderById = new Map(form?.sections.map((section) => [section.id, section.display_order]) ?? [])
  const sectionOrderByCode = new Map(form?.sections.map((section) => [section.code, section.display_order]) ?? [])

  const orderedRows = answerRows(interview).map((value, index) => {
    const answer = asRecord(value)
    const questionRecord = asRecord(answer.question)
    const taskRecord = asRecord(answer.practical_task)
    const questionId = firstNumber(answer.question_id, questionRecord.id)
    const taskId = firstString(answer.practical_task_id, taskRecord.id)
    const question = questionId === undefined ? undefined : questions.get(questionId)
    const task = taskId ? practicalTasks.get(taskId) : undefined
    const sectionRecord = asRecord(answer.section ?? questionRecord.section ?? taskRecord.section)
    const sectionId = firstNumber(answer.section_id, questionRecord.section_id, taskRecord.section_id, question?.section_id, task?.section_id)
    const sectionCode = firstString(
      answer.section_code,
      sectionRecord.code,
      questionRecord.section_code,
      taskRecord.section_code,
      question?.section_code,
      task?.section_code,
    )
    const sectionOrder = (sectionId === undefined ? undefined : sectionOrderById.get(sectionId))
      ?? sectionOrderByCode.get(sectionCode)
      ?? Number.MAX_SAFE_INTEGER
    const displayOrder = question?.display_order
      ?? task?.display_order
      ?? firstNumber(answer.display_order, questionRecord.display_order, taskRecord.display_order)
      ?? Number.MAX_SAFE_INTEGER
    const kindOrder = sectionCode === "practical_exercises"
      ? task ? 0 : 1
      : question ? 0 : 1
    return { value, index, sectionOrder, displayOrder, kindOrder }
  }).sort((left, right) =>
    left.sectionOrder - right.sectionOrder
      || left.displayOrder - right.displayOrder
      || left.kindOrder - right.kindOrder
      || left.index - right.index)

  return orderedRows.map(({ value, index }): InterviewResultAnswer => {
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
      sectionCode: sectionCode || undefined,
      question: firstString(
        answer.question_text,
        answer.label,
        questionRecord.question_text,
        questionRecord.label,
        taskRecord.description,
        question?.question_text,
        task?.description,
      ) || fallbackLabel,
      answerType: firstString(
        answer.answer_type,
        questionRecord.answer_type,
        question?.answer_type,
      ) as AnswerType || undefined,
      value: answerValue(answer),
    }
  })
}

async function fetchCompletedInterview(id: string) {
  const detailPaths = /^incomplete-\d+$/.test(id)
    ? [`/candidate-interviews/incomplete/${encodeURIComponent(id)}`]
    : [
        `/candidate-interviews/results/${encodeURIComponent(id)}`,
        `/candidate-interviews/${encodeURIComponent(id)}`,
        `/candidate-interviews/completed/${encodeURIComponent(id)}`,
      ]
  const [response, form] = await Promise.all([
    requestFirst(detailPaths),
    getLocalInterviewFormDefinition().catch(() => null),
  ])
  const payload = await response.json() as unknown
  const interview = unwrapInterview(payload)
  const summary = summaryFrom(interview)
  if (!summary || summary.sectionCodes.length === 0) throw new Error("Cette entrevue ne contient aucune section.")
  if (photoPredatesLastPurge(summary.completedAt ?? "")) throw new Error("Cette entrevue a été effacée de cette tablette.")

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

function mergeSummaries(
  serverOrCached: CompletedInterviewSummary[],
  nearby: CompletedInterviewDetail[],
) {
  const interviews = new Map<string, CompletedInterviewSummary>()
  nearby.forEach((interview) => interviews.set(`candidate:${interview.candidateId}`, interview))
  serverOrCached
    .filter((interview) => interview.sectionCodes?.length >= 3)
    .forEach((interview) => interviews.set(`candidate:${interview.candidateId ?? interview.id}`, interview))
  return [...interviews.values()]
    .sort((left, right) => (right.completedAt ?? "").localeCompare(left.completedAt ?? ""))
}

async function mergeLocalDecisions<T extends CompletedInterviewSummary>(interviews: T[]) {
  await Promise.all(interviews.map(async (interview) => {
    if (interview.candidateId === undefined || !interview.decision) return
    await seedCandidateDecision({
      candidateId: interview.candidateId,
      candidateNumber: interview.candidateNumber,
      candidateName: interview.candidateName,
      decision: interview.decision,
      notTakenComment: interview.notTakenComment,
      updatedAt: interview.decisionUpdatedAt ?? interview.completedAt ?? "1970-01-01T00:00:00.000Z",
    })
  }))
  const localByCandidate = new Map((await listCandidateDecisions())
    .map((record) => [record.candidateId, record]))
  return interviews.map((interview) => {
    const local = interview.candidateId === undefined ? undefined : localByCandidate.get(interview.candidateId)
    return local ? {
      ...interview,
      decision: local.decision,
      notTakenComment: local.notTakenComment,
      decisionUpdatedAt: local.updatedAt,
    } : interview
  })
}

const detailRequests = new Map<string, Promise<CompletedInterviewDetail>>()

function fetchCompletedInterviewOnce(id: string) {
  const activeRequest = detailRequests.get(id)
  if (activeRequest) return activeRequest

  const request = fetchCompletedInterview(id)
  detailRequests.set(id, request)
  void request.then(
    () => detailRequests.delete(id),
    () => detailRequests.delete(id),
  )
  return request
}

async function warmCompletedInterviewDetails(interviews: CompletedInterviewSummary[]) {
  const queue = interviews
    .map((interview) => interview.id)
    .filter((id) => !detailRequests.has(id))
  let cursor = 0
  const worker = async () => {
    while (cursor < queue.length) {
      const id = queue[cursor++]
      try {
        if (!await getCachedCompletedInterview(id)) await fetchCompletedInterviewOnce(id)
      } catch {
        // A missing detail can be retried the next time results are refreshed.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
}

export async function getCompletedInterviews() {
  const nearby = await listCompleteNearbyInterviews().catch(() => [])
  try {
    const interviews = await mergeLocalDecisions(mergeSummaries(await fetchCompletedInterviews(), nearby))
    return interviews.filter((interview) => interview.decision !== "blacklisted")
  } catch (error) {
    const cached = await getCachedCompletedInterviewSummaries().catch(() => null)
    if (cached !== null || nearby.length > 0) {
      const interviews = await mergeLocalDecisions(mergeSummaries(cached ?? [], nearby))
      return interviews.filter((interview) => interview.decision !== "blacklisted")
    }
    throw error
  }
}

export async function getIncompleteInterviews() {
  return fetchIncompleteInterviews()
}

export async function getCompletedInterview(id: string): Promise<CompletedInterviewDetail> {
  try {
    return (await mergeLocalDecisions([await fetchCompletedInterviewOnce(id)]))[0]
  } catch (error) {
    const cached = await getCachedCompletedInterview(id).catch(() => null)
    if ((cached?.sectionCodes?.length ?? 0) > 0) {
      return (await mergeLocalDecisions([cached as CompletedInterviewDetail]))[0]
    }
    const nearby = await getCompleteNearbyInterview(id).catch(() => null)
    if (nearby) return (await mergeLocalDecisions([nearby]))[0]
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
  updatedAt: string,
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
        updated_at: updatedAt,
      }),
    },
  )
  const payload = await response.json().catch(() => ({})) as JsonRecord
  if (!response.ok) {
    throw new Error(firstString(payload.error) || "Impossible d\u2019enregistrer la d\u00e9cision.")
  }
  const candidate = asRecord(payload.candidate)
  const isBlacklisted = candidate.is_blacklisted === true
  const isTaken = candidate.is_taken
  return {
    decision: (isBlacklisted
      ? "blacklisted"
      : isTaken === true ? "taken" : "not_taken") as CandidateDecision,
    notTakenComment: typeof candidate.not_taken_comment === "string"
      ? candidate.not_taken_comment
      : "",
    updatedAt: firstString(candidate.decision_updated_at, updatedAt),
  }
}
