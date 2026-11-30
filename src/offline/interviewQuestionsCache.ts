import {
  getInterviewQuestions,
  type InterviewFormDefinition,
} from "../api/candidateInterviews"
import { cacheInterviewFormDefinition, getCachedInterviewFormDefinition } from "./interviewDb"
import bundledForm from "./bundledInterviewForm.json"

// The bundled snapshot uses the same question and task IDs as the server.
const fallbackForm = bundledForm as InterviewFormDefinition

export async function getLocalInterviewFormDefinition() {
  const cached = await getCachedInterviewFormDefinition().catch(() => null)
  return cached && isUsableForm(cached) ? cached : fallbackForm
}

function isUsableForm(form: InterviewFormDefinition) {
  return form.sections?.length > 0 && (form.questions?.length > 0 || form.practical_tasks?.length > 0)
}

let activeRefresh: Promise<InterviewFormDefinition> | null = null

export function refreshInterviewQuestionsCache() {
  if (activeRefresh) return activeRefresh

  activeRefresh = getInterviewQuestions()
    .then(async (definition) => {
      if (!isUsableForm(definition)) throw new Error("Le formulaire du serveur est vide.")
      await cacheInterviewFormDefinition(definition).catch(() => undefined)
      return definition
    })
    .finally(() => {
      activeRefresh = null
    })

  return activeRefresh
}

export async function warmInterviewQuestionsCache() {
  if (!navigator.onLine) return

  await refreshInterviewQuestionsCache().catch(() => undefined)
}
