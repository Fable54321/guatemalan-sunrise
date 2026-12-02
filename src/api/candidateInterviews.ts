import { recruitmentRequest } from "./recruitmentSession"
import { formatGuatemalaPhone } from "../utils/phoneNumbers"

export type AnswerType = "boolean" | "integer" | "rating" | "select" | "text"

export type InterviewQuestion = {
  id: number
  section_id: number
  section_code: string
  question_text: string
  answer_type: AnswerType
  options: string[] | { min?: number; max?: number } | null
  display_order: number
  is_required: boolean
}

export type InterviewSection = {
  id: number
  code: string
  name: string
  display_order: number
}

export type PracticalTask = {
  id: string
  section_id: number
  section_code: string
  description: string
  display_order: number
}

export type InterviewFormDefinition = {
  sections: InterviewSection[]
  questions: InterviewQuestion[]
  practical_tasks: PracticalTask[]
}

export type AnswerValue = boolean | number | string
export type QuestionAnswers = Record<number, AnswerValue>
export type PracticalTaskAnswers = Record<string, number>

export type CandidateDetails = {
  candidateId?: number
  candidateNumber?: string
  firstName: string
  lastName: string
  phoneNumber1: string
  phoneNumber2: string
}

type ApiErrorPayload = {
  error?: string
  message?: string
  field_errors?: Record<string, string>
}

export class ApiError extends Error {
  status: number
  fieldErrors: Record<string, string>

  constructor(message: string, status: number, fieldErrors = {}) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.fieldErrors = fieldErrors
  }
}

export function needsCandidateLink(error: string | null | undefined) {
  return error?.startsWith("Candidat introuvable ou ambigu") ?? false
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as T & ApiErrorPayload

  if (!response.ok) {
    throw new ApiError(
      payload.error || payload.message || "Une erreur inattendue est survenue.",
      response.status,
      payload.field_errors,
    )
  }

  return payload
}

export async function getInterviewQuestions() {
  const response = await recruitmentRequest("/candidate-interviews/questions", {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  })

  return parseResponse<InterviewFormDefinition>(response)
}

export async function createPracticalTask(task: PracticalTask) {
  const response = await recruitmentRequest("/candidate-interviews/practical-tasks", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: task.id,
      description: task.description,
    }),
  })

  const result = await parseResponse<{ practical_task: PracticalTask }>(response)
  return result.practical_task
}

export async function createInterview(
  candidate: CandidateDetails,
  answers: QuestionAnswers,
  practicalTaskAnswers: PracticalTaskAnswers,
  clientSubmissionId: string,
  sectionCode: string | undefined,
  generalInformationComment = "",
  customPracticalTasks: PracticalTask[] = [],
) {
  for (const task of customPracticalTasks) {
    await createPracticalTask(task)
  }

  const comment = generalInformationComment.trim()
  const response = await recruitmentRequest("/candidate-interviews", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      candidate_id: candidate.candidateId,
      first_name: candidate.firstName,
      last_name: candidate.lastName,
      phone_number_1: formatGuatemalaPhone(candidate.phoneNumber1),
      phone_number_2: formatGuatemalaPhone(candidate.phoneNumber2),
      general_information_comment: comment,
      client_submission_id: clientSubmissionId,
      section_code: sectionCode,
      answers: [
        ...Object.entries(answers).map(([questionId, value]) => ({
          question_id: Number(questionId),
          value,
        })),
        ...Object.entries(practicalTaskAnswers).map(([practicalTaskId, value]) => ({
          practical_task_id: practicalTaskId,
          value,
        })),
      ],
    }),
  })

  const result = await parseResponse<{
    interview: {
      id: number
      candidate_id: number
      first_name: string
      last_name: string
      phone_number_1: string
      phone_number_2: string | null
      general_information_comment?: string | null
      client_submission_id: string
      section_code?: string | null
    }
  }>(response)
  if (comment && !result.interview.general_information_comment?.trim()) {
    throw new Error("Le serveur n’a pas confirmé l’enregistrement du commentaire de l’entrevue.")
  }
  return result
}
