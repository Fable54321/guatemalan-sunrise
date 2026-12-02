import {
  getInterviewQuestions,
  type InterviewFormDefinition,
} from "../api/candidateInterviews"
import {
  cacheInterviewFormDefinition,
  getCachedInterviewFormDefinition,
  getCustomPracticalTasks,
} from "./interviewDb"
import bundledForm from "./bundledInterviewForm.json"

// The bundled snapshot uses the same question and task IDs as the server.
const fallbackForm = bundledForm as InterviewFormDefinition

export async function getLocalInterviewFormDefinition() {
  const [cached, customTasks] = await Promise.all([
    getCachedInterviewFormDefinition().catch(() => null),
    getCustomPracticalTasks().catch(() => null),
  ])
  const base = cached && isUsableForm(cached) ? cached : fallbackForm
  const practicalTasks = new Map(base.practical_tasks.map((task) => [task.id, task]))
  customTasks?.forEach((task) => practicalTasks.set(task.id, task))

  return { ...base, practical_tasks: [...practicalTasks.values()] }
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

export async function getCurrentInterviewFormDefinition() {
  if (navigator.onLine) {
    try {
      await refreshInterviewQuestionsCache()
    } catch {
      // A server or connection failure must not prevent an offline interview.
    }
  }

  return getLocalInterviewFormDefinition()
}

export async function warmInterviewQuestionsCache() {
  if (!navigator.onLine) return

  await refreshInterviewQuestionsCache().catch(() => undefined)
}
