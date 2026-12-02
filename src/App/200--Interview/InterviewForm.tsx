import { useEffect, useMemo, useRef, useState } from "react"
import { Link, Navigate, useLocation, useNavigate, useOutletContext, useParams } from "react-router-dom"
import CandidatePicker from "../CandidatePicker"
import type { RosterCandidate } from "../../api/candidateRoster"
import {
  createPracticalTask,
  type AnswerValue,
  type InterviewSection,
  type InterviewQuestion,
  type PracticalTask,
  type PracticalTaskAnswers,
} from "../../api/candidateInterviews"
import {
  LEGACY_INTERVIEW_DRAFT_ID,
  getCustomPracticalTasks,
  queueInterview,
  saveCustomPracticalTask,
} from "../../offline/interviewDb"
import { deleteInterviewDraft, findInterviewDraftForCandidate, flushInterviewDraft, hasInterviewDraftContent, loadInterviewDraft, scheduleInterviewDraftSave } from "../../offline/interviewDrafts"
import { getLocalInterviewFormDefinition } from "../../offline/interviewQuestionsCache"
import { syncRecruitment } from "../../offline/syncRecruitment"
import {
  archiveInterview,
  deleteNativeInterviewDraft,
} from "../../native/nativeArchive"
import { formatGuatemalaPhone, isValidGuatemalaPhone } from "../../utils/phoneNumbers"
import { rememberLocalInterviewSection } from "../../offline/nearbyInterviewDb"

const sectionLabels: Record<string, { title: string; eyebrow: string }> = {
  group_meeting: { title: "Rencontre de groupe", eyebrow: "" },
  general_information: { title: "Informations générales", eyebrow: "Profil du candidat" },
  presentation: { title: "Présentation", eyebrow: "Entrevue individuelle" },
  practical_exercises: { title: "Exercices pratiques", eyebrow: "Mise en situation" },
  motivation: { title: "Motivation", eyebrow: "Projet et objectifs" },
  final_comments: { title: "Commentaires finaux", eyebrow: "Conclusion" },
}

const isEmpty = (value: AnswerValue | undefined) =>
  value === undefined || (typeof value === "string" && value.trim() === "")

const normalizeQuestionText = (text: string) =>
  text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()

const mentionsOtherJob = (question: InterviewQuestion) => {
  const text = normalizeQuestionText(question.question_text)
  const describesAdditionalJob = ["autre", "ailleurs", "second", "deuxieme"]
    .some((term) => text.includes(term))
  return describesAdditionalJob && ["emploi", "travail", "metier", "job"]
    .some((term) => text.includes(term))
}

const isConditionalDetailPrompt = (question: InterviewQuestion) => {
  const text = normalizeQuestionText(question.question_text)
  return text.includes("si oui")
}

function findOtherJobDependency(questions: InterviewQuestion[]) {
  const trigger = questions.find(
    (question) => question.answer_type === "boolean" && mentionsOtherJob(question),
  )
  if (!trigger) return null

  const followingTextQuestions = questions
    .filter(
      (question) =>
        question.section_id === trigger.section_id &&
        question.answer_type === "text" &&
        question.display_order > trigger.display_order,
    )
    .sort((left, right) => left.display_order - right.display_order)

  const detail = followingTextQuestions.find(mentionsOtherJob)
    ?? followingTextQuestions.find(isConditionalDetailPrompt)

  return detail ? { triggerId: trigger.id, detailId: detail.id } : null
}

function ratingBounds(question: InterviewQuestion) {
  const options = question.options
  if (!options || Array.isArray(options)) return { min: 1, max: 5 }

  return {
    min: typeof options.min === "number" ? options.min : 1,
    max: typeof options.max === "number" ? options.max : 5,
  }
}

function QuestionField({
  question,
  value,
  error,
  required = question.is_required,
  onChange,
}: {
  question: InterviewQuestion
  value?: AnswerValue
  error?: string
  required?: boolean
  onChange: (value: AnswerValue | undefined) => void
}) {
  const inputId = `question-${question.id}`
  const errorId = `${inputId}-error`
  const { min, max } = ratingBounds(question)

  return (
    <fieldset
      className={`rounded-2xl border bg-white p-6 transition-colors sm:p-8 ${
        error ? "border-red-300" : "border-[#dfe8d8] focus-within:border-[#668f20]"
      }`}
      aria-describedby={error ? errorId : undefined}
    >
      <legend className="sr-only">{question.question_text}</legend>
      <div className="mb-5 flex items-start gap-3">
        <label htmlFor={inputId} className="text-2xl font-semibold leading-9 text-[#24351e]">
          {question.question_text}
        </label>
        {required && (
          <span className="mt-0.5 text-xl font-bold text-[#d95726]" aria-label="requis">*</span>
        )}
      </div>

      {question.answer_type === "boolean" && (
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: "Oui", optionValue: true },
            { label: "Non", optionValue: false },
          ].map(({ label, optionValue }) => (
            <button
              key={label}
              id={optionValue ? inputId : undefined}
              type="button"
              onClick={() => onChange(optionValue)}
              aria-pressed={value === optionValue}
              className={`cursor-pointer rounded-xl border px-6 py-5 text-2xl font-bold transition-all ${
                value === optionValue
                  ? "border-[#4f7818] bg-[#eef6df] text-[#36530e] shadow-[0_0_0_2px_rgba(102,143,32,0.12)]"
                  : "border-[#d9e3d2] text-[#53634e] hover:border-[#91ad66] hover:bg-[#f8fbf5]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {question.answer_type === "rating" && (
        <div className="flex flex-wrap gap-2 sm:gap-3">
          {Array.from({ length: max - min + 1 }, (_, index) => index + min).map((rating) => (
            <button
              key={rating}
              id={rating === min ? inputId : undefined}
              type="button"
              onClick={() => onChange(rating)}
              aria-label={`Note de ${rating}`}
              aria-pressed={value === rating}
              className={`grid h-20 w-20 place-items-center rounded-xl border text-2xl font-extrabold transition-all ${
                value === rating
                  ? "border-[#4f7818] bg-[#5e861b] text-white shadow-[0_6px_18px_rgba(69,105,19,0.22)]"
                  : "border-[#d9e3d2] bg-white text-[#53634e] hover:border-[#91ad66] hover:bg-[#f8fbf5]"
              }`}
            >
              {rating}
            </button>
          ))}
          <span className="self-center pl-1 text-xl font-medium text-[#758271]">
            {min} = faible · {max} = excellent
          </span>
        </div>
      )}

      {question.answer_type === "integer" && (
        <input
          id={inputId}
          type="number"
          min="0"
          step="1"
          inputMode="numeric"
          value={typeof value === "number" ? value : ""}
          onChange={(event) =>
            onChange(event.target.value === "" ? undefined : Number(event.target.value))
          }
          className="w-full rounded-xl border border-[#d9e3d2] bg-[#fbfcfa] px-5 py-5 text-2xl text-[#24351e] outline-none transition focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/10"
        />
      )}

      {question.answer_type === "select" && (
        <select
          id={inputId}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
          className="w-full rounded-xl border border-[#d9e3d2] bg-[#fbfcfa] px-5 py-5 text-2xl text-[#24351e] outline-none transition focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/10"
        >
          <option value="">Sélectionner une réponse</option>
          {(Array.isArray(question.options) ? question.options : []).map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      )}

      {question.answer_type === "text" && (
        <textarea
          id={inputId}
          rows={question.section_code === "final_comments" ? 6 : 3}
          maxLength={5000}
          value={typeof value === "string" ? value : ""}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Ajouter une réponse…"
          className="w-full resize-y rounded-xl border border-[#d9e3d2] bg-[#fbfcfa] px-5 py-5 text-2xl leading-9 text-[#24351e] outline-none transition placeholder:text-[#99a295] focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/10"
        />
      )}

      {error && (
        <p id={errorId} className="mt-3 text-xl font-semibold text-red-700" role="alert">{error}</p>
      )}
    </fieldset>
  )
}

function PracticalTaskField({
  task,
  value,
  error,
  onChange,
}: {
  task: PracticalTask
  value?: number
  error?: string
  onChange: (value: number | undefined) => void
}) {
  const errorId = `practical-task-${task.id}-error`

  return (
    <fieldset
      className={`rounded-2xl border bg-white p-6 transition-colors sm:p-8 ${
        error ? "border-red-300" : "border-[#dfe8d8] focus-within:border-[#668f20]"
      }`}
      aria-describedby={error ? errorId : undefined}
    >
      <legend className="mb-5 text-2xl font-semibold leading-9 text-[#24351e]">
        {task.description} <span className="text-xl font-medium text-[#758271]">(facultatif)</span>
      </legend>
      <div className="flex flex-wrap gap-2 sm:gap-3">
        {[1, 2, 3, 4, 5].map((rating) => (
          <button
            key={rating}
            type="button"
            onClick={() => onChange(rating)}
            aria-label={`Note de ${rating} pour ${task.description}`}
            aria-pressed={value === rating}
            className={`grid h-20 w-20 place-items-center rounded-xl border text-2xl font-extrabold transition-all ${
              value === rating
                ? "border-[#4f7818] bg-[#5e861b] text-white shadow-[0_6px_18px_rgba(69,105,19,0.22)]"
                : "border-[#d9e3d2] bg-white text-[#53634e] hover:border-[#91ad66] hover:bg-[#f8fbf5]"
            }`}
          >
            {rating}
          </button>
        ))}
        <span className="self-center pl-1 text-xl font-medium text-[#758271]">
          1 = faible · 5 = excellent
        </span>
      </div>
      {value !== undefined && (
        <button
          type="button"
          onClick={() => onChange(undefined)}
          className="mt-4 text-xl font-bold text-[#64715f] underline decoration-[#aeb9aa] underline-offset-4 hover:text-[#35482e]"
        >
          Effacer la note et ne pas évaluer
        </button>
      )}
      {error && (
        <p id={errorId} className="mt-3 text-xl font-semibold text-red-700" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

function CandidateInput({
  id,
  label,
  value,
  error,
  onChange,
  onBlur,
  required = false,
  type = "text",
  autoComplete,
  placeholder,
  maxLength,
  autoFocus = false,
}: {
  id: string
  label: string
  value: string
  error?: string
  onChange: (value: string) => void
  onBlur?: () => void
  required?: boolean
  type?: "text" | "tel"
  autoComplete?: string
  placeholder?: string
  maxLength: number
  autoFocus?: boolean
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-xl font-extrabold text-[#35482e]">
        {label} {required && <span className="text-[#d95726]">*</span>}
      </label>
      <input
        id={id}
        type={type}
        autoFocus={autoFocus}
        autoComplete={autoComplete}
        inputMode={type === "tel" ? "tel" : undefined}
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`w-full rounded-xl border bg-[#fbfcfa] px-5 py-5 text-2xl text-[#24351e] outline-none transition placeholder:text-[#a3aca0] focus:ring-4 focus:ring-[#668f20]/10 ${
          error ? "border-red-300 focus:border-red-400" : "border-[#d9e3d2] focus:border-[#668f20]"
        }`}
      />
      {error && (
        <p id={`${id}-error`} className="mt-2 text-xl font-semibold text-red-700">
          {error}
        </p>
      )}
    </div>
  )
}

export default function InterviewFormRoute() {
  const { draftId } = useParams()
  const location = useLocation()
  const requestedSectionCode = new URLSearchParams(location.search).get("section") || undefined
  if (!draftId && !requestedSectionCode) return <Navigate to="/" replace />
  return <InterviewForm
    key={`${location.key}-${requestedSectionCode ?? "all"}`}
    resumeDraftId={draftId}
    requestedSectionCode={requestedSectionCode}
  />
}

function InterviewForm({
  resumeDraftId,
  requestedSectionCode,
}: {
  resumeDraftId?: string
  requestedSectionCode?: string
}) {
  const navigate = useNavigate()
  const interviewHeader = useOutletContext<HTMLDivElement | null>()
  const [draftId] = useState(() => resumeDraftId ?? crypto.randomUUID())
  const [clientSubmissionId] = useState(() => draftId === LEGACY_INTERVIEW_DRAFT_ID ? crypto.randomUUID() : draftId)
  const [sectionCode, setSectionCode] = useState(requestedSectionCode)
  const draftStarted = useRef(resumeDraftId !== undefined)
  const [configuredSections, setConfiguredSections] = useState<InterviewSection[]>([])
  const [questions, setQuestions] = useState<InterviewQuestion[]>([])
  const [practicalTasks, setPracticalTasks] = useState<PracticalTask[]>([])
  const [customPracticalTasks, setCustomPracticalTasks] = useState<PracticalTask[]>([])
  const [answers, setAnswers] = useState<Record<number, AnswerValue>>({})
  const [practicalTaskAnswers, setPracticalTaskAnswers] = useState<PracticalTaskAnswers>({})
  const [candidateId, setCandidateId] = useState<number>()
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [phoneNumber1, setPhoneNumber1] = useState("")
  const [phoneNumber2, setPhoneNumber2] = useState("")
  const [generalInformationComment, setGeneralInformationComment] = useState("")
  const [step, setStep] = useState(0)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [pageError, setPageError] = useState("")
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [manualCandidateEntry, setManualCandidateEntry] = useState(false)
  const [savedLocally, setSavedLocally] = useState(false)
  const [draftUnavailable, setDraftUnavailable] = useState(false)
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)
  const [newPracticalTask, setNewPracticalTask] = useState("")
  const [addingPracticalTask, setAddingPracticalTask] = useState(false)
  const [practicalTaskMessage, setPracticalTaskMessage] = useState("")

  useEffect(() => {
    let active = true

    void Promise.all([
      getLocalInterviewFormDefinition(),
      resumeDraftId ? loadInterviewDraft(resumeDraftId) : Promise.resolve(null),
      getCustomPracticalTasks().catch(() => null),
    ])
      .then(([definition, draft, savedCustomTasks]) => {
        if (!active) return
        const activeSectionCode = draft?.sectionCode ?? requestedSectionCode
        const selectedSection = activeSectionCode
          ? definition.sections.find((section) => section.code === activeSectionCode)
          : undefined
        const selectedSectionId = selectedSection?.id
        setSectionCode(activeSectionCode)
        setConfiguredSections(selectedSection ? [selectedSection] : activeSectionCode ? [] : definition.sections)
        setQuestions(selectedSectionId === undefined
          ? activeSectionCode ? [] : definition.questions
          : definition.questions.filter((question) => question.section_id === selectedSectionId))
        setPracticalTasks(selectedSectionId === undefined
          ? activeSectionCode ? [] : definition.practical_tasks
          : definition.practical_tasks.filter((task) => task.section_id === selectedSectionId))
        setCustomPracticalTasks((savedCustomTasks ?? []).filter((task) =>
          selectedSectionId === undefined || task.section_id === selectedSectionId))
        if (activeSectionCode && !selectedSection) {
          setPageError("Cette section d’entrevue n’est plus disponible.")
        }
        if (!draft) {
          if (resumeDraftId) setDraftUnavailable(true)
          return
        }
        setCandidateId(draft.candidate.candidateId)
        setFirstName(draft.candidate.firstName)
        setLastName(draft.candidate.lastName)
        setPhoneNumber1(formatGuatemalaPhone(draft.candidate.phoneNumber1))
        setPhoneNumber2(formatGuatemalaPhone(draft.candidate.phoneNumber2))
        setManualCandidateEntry(draft.candidate.candidateId === undefined && Boolean(
          draft.candidate.firstName || draft.candidate.lastName || draft.candidate.phoneNumber1,
        ))
        setGeneralInformationComment(draft.generalInformationComment ?? "")
        setAnswers(draft.answers)
        setPracticalTaskAnswers(draft.practicalTaskAnswers ?? {})
        const activeSectionIds = new Set(selectedSectionId === undefined ? [
          ...definition.questions.map((question) => question.section_id),
          ...definition.practical_tasks.map((task) => task.section_id),
        ] : [selectedSectionId])
        const lastStep = definition.sections.filter((section) => activeSectionIds.has(section.id)).length
        setStep(Math.max(0, Math.min(draft.step, lastStep)))
      })
      .catch(() => {
        if (active) setPageError("Impossible de charger le formulaire d’entrevue.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [requestedSectionCode, resumeDraftId])

  const draftContents = useMemo(() => ({
    id: draftId,
    sectionCode,
    candidate: { candidateId, firstName, lastName, phoneNumber1, phoneNumber2 },
    answers,
    practicalTaskAnswers,
    generalInformationComment,
    step,
  }), [draftId, sectionCode, candidateId, firstName, lastName, phoneNumber1, phoneNumber2, answers, practicalTaskAnswers, generalInformationComment, step])
  const hasDraftContent = hasInterviewDraftContent(draftContents)

  useEffect(() => {
    if (loading || draftUnavailable || savedLocally || submitting) return
    if (!draftStarted.current && !hasDraftContent) return
    draftStarted.current = true
    scheduleInterviewDraftSave({ ...draftContents, updatedAt: new Date().toISOString() })
  }, [draftContents, draftUnavailable, hasDraftContent, loading, savedLocally, submitting])

  useEffect(() => {
    const savePending = () => void flushInterviewDraft(draftId).catch(() => undefined)
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") savePending()
    }
    document.addEventListener("visibilitychange", handleVisibilityChange)
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      savePending()
    }
  }, [draftId])

  useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)

    window.addEventListener("online", handleOnline)
    window.addEventListener("offline", handleOffline)

    return () => {
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("offline", handleOffline)
    }
  }, [])

  const sections = useMemo(() => {
    const sectionIdsWithFields = new Set([
      ...questions.map((question) => question.section_id),
      ...practicalTasks.map((task) => task.section_id),
    ])
    return configuredSections
      .filter((section) => sectionIdsWithFields.has(section.id))
      .sort((left, right) => left.display_order - right.display_order || left.id - right.id)
  }, [configuredSections, practicalTasks, questions])

  const currentSection = step > 0 ? sections[step - 1] : null
  const currentQuestions = currentSection
    ? questions.filter((question) => question.section_id === currentSection.id)
    : []
  const currentPracticalTasks = currentSection
    ? practicalTasks.filter((task) => task.section_id === currentSection.id)
    : []
  const otherJobDependency = useMemo(() => findOtherJobDependency(questions), [questions])
  const otherJobSelected = otherJobDependency
    ? answers[otherJobDependency.triggerId] === true
    : false
  const visibleCurrentQuestions = currentQuestions.filter(
    (question) => question.id !== otherJobDependency?.detailId || otherJobSelected,
  )
  const currentFields: Array<
    | { kind: "question"; field: InterviewQuestion }
    | { kind: "practicalTask"; field: PracticalTask }
  > = [
    ...visibleCurrentQuestions.map((field) => ({ kind: "question" as const, field })),
    ...currentPracticalTasks.map((field) => ({ kind: "practicalTask" as const, field })),
  ].sort((left, right) => {
    if (currentSection?.code === "practical_exercises" && left.kind !== right.kind) {
      return left.kind === "practicalTask" ? -1 : 1
    }
    const orderDifference = left.field.display_order - right.field.display_order
    if (orderDifference !== 0) return orderDifference
    if (left.kind !== right.kind) return left.kind === "practicalTask" ? -1 : 1
    return String(left.field.id).localeCompare(String(right.field.id))
  })
  const totalSteps = sections.length + 1
  const candidateDetailsVisible = candidateId !== undefined || manualCandidateEntry
  const selectedName = candidateDetailsVisible ? `${firstName} ${lastName}`.trim() || undefined : undefined
 

  const candidateFieldErrors = () => {
    const errors: Record<string, string> = {}
    if (!firstName.trim()) {
      errors.first_name = "Entrez le prénom du candidat."
    }
    if (!lastName.trim()) {
      errors.last_name = "Entrez le nom de famille du candidat."
    }
    if (!phoneNumber1.trim()) {
      errors.phone_number_1 = "Entrez le numéro de téléphone principal."
    } else if (!isValidGuatemalaPhone(phoneNumber1)) {
      errors.phone_number_1 = "Entrez un numéro de téléphone valide."
    }
    if (phoneNumber2.trim() && !isValidGuatemalaPhone(phoneNumber2)) {
      errors.phone_number_2 = "Entrez un numéro de téléphone valide."
    }

    return errors
  }

  const validateInterview = () => {
    const errors = candidateFieldErrors()
    let firstInvalidStep = Object.keys(errors).length ? 0 : totalSteps

    questions.forEach((question) => {
      if (question.id === otherJobDependency?.detailId && !otherJobSelected) return
      const isRequired = question.is_required
        || question.id === otherJobDependency?.detailId
      if (isRequired && isEmpty(answers[question.id])) {
        errors[String(question.id)] = "Cette réponse est requise."
        firstInvalidStep = Math.min(firstInvalidStep, sections.findIndex((section) => section.id === question.section_id) + 1)
      }
    })

    practicalTasks.forEach((task) => {
      const value = practicalTaskAnswers[task.id]
      if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > 5)) {
        errors[task.id] = "La note doit être comprise entre 1 et 5."
        firstInvalidStep = Math.min(firstInvalidStep, sections.findIndex((section) => section.id === task.section_id) + 1)
      }
    })

    setFieldErrors(errors)
    if (firstInvalidStep < totalSteps) {
      setStep(firstInvalidStep)
      setPageError("Vérifiez les champs signalés avant de terminer l’entrevue.")
      window.scrollTo({ top: 0, behavior: "smooth" })
    }
    return Object.keys(errors).length === 0
  }

  const goForward = () => {
    setPageError("")
    if (step === 0) {
      if (!candidateDetailsVisible) {
        setPageError("Sélectionnez un candidat dans la liste ou utilisez la saisie manuelle.")
        return
      }
      const errors = candidateFieldErrors()
      setFieldErrors(errors)
      if (Object.keys(errors).length > 0) {
        setPageError("Vérifiez les informations du candidat avant de continuer.")
        return
      }
    }
    // Temporary: allow interviewers to move between steps without completing fields.
    setFieldErrors({})
    setStep((current) => Math.min(current + 1, totalSteps - 1))
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const submitInterview = async () => {
    setPageError("")
    if (!validateInterview()) return

    const candidate = {
      candidateId,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      phoneNumber1: formatGuatemalaPhone(phoneNumber1),
      phoneNumber2: formatGuatemalaPhone(phoneNumber2),
    }
    const submittedAnswers = { ...answers }
    if (otherJobDependency && !otherJobSelected) {
      delete submittedAnswers[otherJobDependency.detailId]
    }
    setSubmitting(true)
    try {
      await flushInterviewDraft(draftId).catch(() => undefined)
      await archiveInterview({
        id: clientSubmissionId,
        sectionCode,
        candidate,
        answers: submittedAnswers,
        practicalTaskAnswers,
        customPracticalTasks,
        generalInformationComment,
      })
      const queuedInterview = {
        clientSubmissionId,
        sectionCode,
        candidate,
        answers: submittedAnswers,
        practicalTaskAnswers,
        customPracticalTasks,
        generalInformationComment: generalInformationComment.trim(),
        createdAt: new Date().toISOString(),
        attempts: 0,
      }
      await queueInterview(queuedInterview, draftId)
      await rememberLocalInterviewSection(queuedInterview).catch(() => undefined)
      await deleteNativeInterviewDraft(draftId).catch(() => undefined)
      setSavedLocally(true)
      if (navigator.onLine) void syncRecruitment().catch(() => undefined)
    } catch {
      setPageError("Impossible d’enregistrer l’entrevue sur cet appareil. Réessayez.")
    } finally {
      setSubmitting(false)
    }
  }

  const saveDraftAndExit = async () => {
    if (submitting) return
    setPageError("")
    setSubmitting(true)
    try {
      scheduleInterviewDraftSave({ ...draftContents, updatedAt: new Date().toISOString() })
      await flushInterviewDraft(draftId)
      navigate("/local-archives")
    } catch {
      setPageError("Impossible d’enregistrer le brouillon sur cet appareil. Réessayez.")
    } finally {
      setSubmitting(false)
    }
  }

  const updateAnswer = (questionId: number, value: AnswerValue | undefined) => {
    setAnswers((current) => {
      const next = value === undefined
        ? { ...current }
        : { ...current, [questionId]: value }
      if (value === undefined) delete next[questionId]
      if (questionId === otherJobDependency?.triggerId && value !== true) {
        delete next[otherJobDependency.detailId]
      }
      return next
    })
    setFieldErrors((current) => {
      const next = { ...current }
      delete next[String(questionId)]
      if (questionId === otherJobDependency?.triggerId && value !== true) {
        delete next[String(otherJobDependency.detailId)]
      }
      return next
    })
  }

  const updatePracticalTaskAnswer = (practicalTaskId: string, value: number | undefined) => {
    setPracticalTaskAnswers((current) => {
      const next = { ...current }
      if (value === undefined) delete next[practicalTaskId]
      else next[practicalTaskId] = value
      return next
    })
    setFieldErrors((current) => {
      const next = { ...current }
      delete next[practicalTaskId]
      return next
    })
  }

  const addPracticalTask = async () => {
    const description = newPracticalTask.trim()
    if (!description || addingPracticalTask) return
    if (practicalTasks.some((task) => task.description.trim().toLocaleLowerCase() === description.toLocaleLowerCase())) {
      setPracticalTaskMessage("Cet exercice pratique existe déjà.")
      return
    }

    const section = configuredSections.find((item) => item.code === "practical_exercises")
    if (!section) {
      setPracticalTaskMessage("La section des exercices pratiques est introuvable.")
      return
    }

    const task: PracticalTask = {
      id: crypto.randomUUID(),
      section_id: section.id,
      section_code: section.code,
      description,
      display_order: Math.max(0, ...practicalTasks.map((item) => item.display_order)) + 1,
    }

    setAddingPracticalTask(true)
    setPracticalTaskMessage("")
    try {
      await saveCustomPracticalTask(task)
      setPracticalTasks((current) => [...current, task])
      setCustomPracticalTasks((current) => [...current, task])
      setNewPracticalTask("")

      if (!navigator.onLine) {
        setPracticalTaskMessage("Exercice enregistré sur cet appareil. Il sera partagé lors de la prochaine synchronisation.")
        return
      }

      try {
        const savedTask = await createPracticalTask(task)
        await saveCustomPracticalTask(savedTask)
        setPracticalTasks((current) => current.map((item) => item.id === savedTask.id ? savedTask : item))
        setCustomPracticalTasks((current) => current.map((item) => item.id === savedTask.id ? savedTask : item))
        setPracticalTaskMessage("Exercice enregistré. Il restera disponible pour les prochains candidats.")
      } catch {
        setPracticalTaskMessage("Exercice enregistré sur cet appareil. Il sera partagé lors de la prochaine synchronisation.")
      }
    } catch {
      setPracticalTaskMessage("Impossible d’enregistrer cet exercice sur l’appareil.")
    } finally {
      setAddingPracticalTask(false)
    }
  }

  const updateCandidateField = (
    field: string,
    value: string,
    setter: (value: string) => void,
  ) => {
    setter(value)
    setFieldErrors((current) => {
      const next = { ...current }
      delete next[field]
      return next
    })
  }

  const selectCandidate = async (candidate: RosterCandidate) => {
    const existingDraft = await findInterviewDraftForCandidate(candidate.id, sectionCode).catch(() => null)
    if (existingDraft && existingDraft.id !== draftId) {
      navigate(`/interviews/drafts/${encodeURIComponent(existingDraft.id)}`, { replace: true })
      return
    }

    setCandidateId(candidate.id)
    setManualCandidateEntry(false)
    setFirstName(candidate.name)
    setLastName(candidate.surname)
    setPhoneNumber1(formatGuatemalaPhone(candidate.phone_number_1))
    setPhoneNumber2(formatGuatemalaPhone(candidate.phone_number_2))
    setFieldErrors({})
  }

  const restartInterview = async () => {
    if (!resumeDraftId || submitting) return
    const candidateName = `${firstName} ${lastName}`.trim()
    const confirmed = window.confirm(
      `Recommencer l'entrevue${candidateName ? ` de ${candidateName}` : ""}? Le brouillon actuel et toutes ses rÃ©ponses seront supprimÃ©s.`,
    )
    if (!confirmed) return

    setSubmitting(true)
    setPageError("")
    try {
      const replacementDraftId = crypto.randomUUID()
      await deleteInterviewDraft(draftId)
      scheduleInterviewDraftSave({
        id: replacementDraftId,
        sectionCode,
        candidate: { candidateId, firstName, lastName, phoneNumber1, phoneNumber2 },
        answers: {},
        practicalTaskAnswers: {},
        generalInformationComment: "",
        step: 0,
        updatedAt: new Date().toISOString(),
      })
      await flushInterviewDraft(replacementDraftId)
      navigate(`/interviews/drafts/${encodeURIComponent(replacementDraftId)}`, { replace: true })
    } catch {
      setPageError("Impossible de recommencer lâ€™entrevue. RÃ©essayez.")
      setSubmitting(false)
    }
  }

  const clearCandidateSelection = () => {
    setCandidateId(undefined)
    setManualCandidateEntry(false)
    setFirstName("")
    setLastName("")
    setPhoneNumber1("")
    setPhoneNumber2("")
    setFieldErrors({})
  }

  if (savedLocally) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#f3f6ef] px-5 py-12">
        <section className="w-full max-w-xl rounded-4xl border border-[#dce7d3] bg-white p-8 text-center shadow-[0_24px_70px_rgba(43,70,28,0.10)] sm:p-12">
          <div className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-full bg-[#eaf4da] text-[#4f7818]">
            <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="m5 12 4 4L19 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <p className="mb-2 text-xs font-extrabold uppercase tracking-[0.18em] text-[#668f20]">
            Entrevue sauvegardée sur cet appareil
          </p>
          <h1 className="text-3xl font-black tracking-[-0.03em] text-[#24351e]">
            Merci, c’est terminé.
          </h1>
          <p className="mx-auto mt-4 max-w-sm leading-7 text-[#687565]">
            Les réponses de <strong className="text-[#35482e]">{firstName} {lastName}</strong> seront envoyées lorsque le réseau et une session de synchronisation seront disponibles.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <Link
              to={sectionCode ? `/interviews/new?section=${encodeURIComponent(sectionCode)}` : "/interviews/new"}
              replace
              className="rounded-xl bg-[#4f7818] px-6 py-3 text-sm font-extrabold text-white transition hover:bg-[#416414]"
            >
              Nouvelle entrevue
            </Link>
            <Link to="/" className="rounded-xl border border-[#d7e1d0] px-6 py-3 text-sm font-bold text-[#53634e] hover:bg-[#f7faf5]">
              Retour à l’accueil
            </Link>
            <Link to="/local-archives" className="rounded-xl border border-[#d7e1d0] px-6 py-3 text-sm font-bold text-[#53634e]">
              Synchronisation
            </Link>
          </div>
        </section>
      </main>
    )
  }

  return (
    <main className="min-h-screen bg-[#f3f6ef] text-[#24351e]">
   

      <div className="mx-auto max-w-5xl px-5 py-8 sm:px-10 sm:py-12">
        {!isOnline && (
          <div className="mb-5 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-xl text-amber-900" role="status">
            <span className="mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500" />
            <p>Mode hors ligne : le formulaire sera sauvegardé sur cet appareil.</p>
          </div>
        )}
        <div className="mb-8">
            <div className="mb-3 flex items-center justify-between text-xl font-bold text-[#000000]">
            <span>Étape {step + 1} sur {totalSteps}</span>
           
          </div>
         
        </div>

        {loading ? (
          <div className="rounded-3xl border border-[#dfe8d8] bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-4 border-[#dce7d3] border-t-[#5d861b]" />
            <p className="text-xl font-semibold text-[#687565]">Chargement du formulaire…</p>
          </div>
        ) : draftUnavailable ? (
          <div className="rounded-3xl border border-[#dfe8d8] bg-white p-8 text-center shadow-sm">
            <h1 className="text-xl font-black">Ce brouillon n’est plus disponible</h1>
            <Link to="/local-archives" className="mt-6 inline-block rounded-xl bg-[#4f7818] px-5 py-3 text-sm font-bold text-white">
              Retour aux archives
            </Link>
          </div>
        ) : questions.length === 0 && practicalTasks.length === 0 ? (
          <div className="rounded-3xl border border-red-200 bg-white p-8 text-center shadow-sm">
            <h1 className="text-xl font-black text-[#24351e]">Le formulaire n’est pas disponible</h1>
            <p className="mt-3 text-xl leading-8 text-red-700">{pageError || "Aucune question active n'a été trouvée."}</p>
            <Link to="/" className="mt-6 inline-block rounded-xl bg-[#4f7818] px-5 py-3 text-sm font-bold text-white">Retour à l’accueil</Link>
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (step === totalSteps - 1) void submitInterview()
              else goForward()
            }}
          >
            <section className="mb-7">
             
              <h1 className="text-4xl font-black tracking-[-0.035em] text-[#24351e] sm:text-5xl">
                {step === 0
                  ? "Informations du candidat"
                  : sectionLabels[currentSection?.code || ""]?.title || currentSection?.name}
              </h1>
         
            </section>

            {(step === 0 || (selectedName && !manualCandidateEntry)) && (
              <section className={step === 0 ? "rounded-2xl border border-[#dfe8d8] bg-white p-6 shadow-[0_18px_50px_rgba(43,70,28,0.06)] sm:p-8" : undefined}>
                <div className={step === 0 ? "grid gap-5 sm:grid-cols-2" : undefined}>
                  {!manualCandidateEntry && (
                    <div className={selectedName && interviewHeader ? "hidden" : "sm:col-span-2"}>
                      <CandidatePicker
                        online={isOnline}
                        selectedName={selectedName}
                        selectedCandidateId={candidateId}
                        showFacePhotos
                        showInterviewProgress
                        sectionCode={sectionCode}
                        searchByNumber
                        selectionHeader={interviewHeader}
                        canClearSelection={step === 0}
                        onSelect={(candidate) => void selectCandidate(candidate)}
                        onClear={clearCandidateSelection}
                      />
                    </div>
                  )}
                  {step === 0 && !candidateDetailsVisible && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualCandidateEntry(true)
                        setPageError("")
                        setFieldErrors({})
                      }}
                      className="justify-self-start text-lg font-bold text-[#486718] underline decoration-[#aebd9e] underline-offset-4 sm:col-span-2"
                    >
                      Candidat absent de la liste? Entrer les informations manuellement
                    </button>
                  )}
                  {step === 0 && manualCandidateEntry && candidateId === undefined && (
                    <button
                      type="button"
                      onClick={clearCandidateSelection}
                      className="justify-self-start text-lg font-bold text-[#486718] underline decoration-[#aebd9e] underline-offset-4 sm:col-span-2"
                    >
                      ← Revenir à la recherche de candidats
                    </button>
                  )}
                  {step === 0 && candidateDetailsVisible && (
                    <>
                      <CandidateInput
                        id="candidate-first-name"
                        label="Prénom"
                        value={firstName}
                        error={fieldErrors.first_name}
                        onChange={(value) => updateCandidateField("first_name", value, setFirstName)}
                        required
                        autoComplete="given-name"
                        placeholder="Prénom du candidat"
                        maxLength={100}
                      />
                      <CandidateInput
                        id="candidate-last-name"
                        label="Nom de famille"
                        value={lastName}
                        error={fieldErrors.last_name}
                        onChange={(value) => updateCandidateField("last_name", value, setLastName)}
                        required
                        autoComplete="family-name"
                        placeholder="Nom du candidat"
                        maxLength={100}
                      />
                      <CandidateInput
                        id="candidate-phone-1"
                        label="Téléphone 1"
                        value={phoneNumber1}
                        error={fieldErrors.phone_number_1}
                        onChange={(value) => updateCandidateField("phone_number_1", value, setPhoneNumber1)}
                        onBlur={() => setPhoneNumber1((value) => formatGuatemalaPhone(value))}
                        required
                        type="tel"
                        autoComplete="tel"
                        placeholder="Ex. +502 5555 1234"
                        maxLength={30}
                      />
                      <CandidateInput
                        id="candidate-phone-2"
                        label="Téléphone 2 (facultatif)"
                        value={phoneNumber2}
                        error={fieldErrors.phone_number_2}
                        onChange={(value) => updateCandidateField("phone_number_2", value, setPhoneNumber2)}
                        onBlur={() => setPhoneNumber2((value) => formatGuatemalaPhone(value))}
                        type="tel"
                        autoComplete="tel"
                        placeholder="Deuxième numéro"
                        maxLength={30}
                      />
                    </>
                  )}
                </div>
              </section>
            )}
            {step > 0 && (
              <div className="space-y-5">
                {currentSection?.code === "practical_exercises" && (
                  <section className="mb-5 rounded-2xl border border-[#cfdcc5] bg-[#f8fbf5] p-5 sm:p-6">
                    <label htmlFor="new-practical-task" className="mb-2 block text-2xl font-extrabold text-[#35482e]">
                      Ajouter un exercice pratique
                    </label>
                    <p className="mb-4 text-xl text-[#64715f]">
                      L’exercice sera conservé et proposé pour les prochains candidats.
                    </p>
                    <div className="flex flex-col gap-3 sm:flex-row">
                      <input
                        id="new-practical-task"
                        type="text"
                        maxLength={300}
                        value={newPracticalTask}
                        onChange={(event) => {
                          setNewPracticalTask(event.target.value)
                          setPracticalTaskMessage("")
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter") return
                          event.preventDefault()
                          void addPracticalTask()
                        }}
                        placeholder="Ex. Trier des légumes"
                        className="min-w-0 flex-1 rounded-xl border border-[#d9e3d2] bg-white px-5 py-5 text-2xl text-[#24351e] outline-none transition placeholder:text-[#99a295] focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/10"
                      />
                      <button
                        type="button"
                        onClick={() => void addPracticalTask()}
                        disabled={addingPracticalTask || !newPracticalTask.trim()}
                        className="rounded-xl bg-[#4f7818] px-6 py-5 text-xl font-extrabold text-white transition hover:bg-[#416414] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {addingPracticalTask ? "Enregistrement…" : "Ajouter"}
                      </button>
                    </div>
                    {practicalTaskMessage && (
                      <p className="mt-3 text-xl font-semibold text-[#53634e]" role="status">
                        {practicalTaskMessage}
                      </p>
                    )}
                  </section>
                )}
                {currentFields.map((item) => item.kind === "question" ? (
                  <QuestionField
                    key={`question-${item.field.id}`}
                    question={item.field}
                    value={answers[item.field.id]}
                    error={fieldErrors[String(item.field.id)]}
                    required={item.field.is_required || (
                      item.field.id === otherJobDependency?.detailId && otherJobSelected
                    )}
                    onChange={(value) => updateAnswer(item.field.id, value)}
                  />
                ) : (
                  <PracticalTaskField
                    key={`practical-task-${item.field.id}`}
                    task={item.field}
                    value={practicalTaskAnswers[item.field.id]}
                    error={fieldErrors[item.field.id]}
                    onChange={(value) => updatePracticalTaskAnswer(item.field.id, value)}
                  />
                ))}
                {currentSection?.code === "general_information" && (
                  <div className="rounded-2xl border border-[#dfe8d8] bg-white p-5 transition-colors focus-within:border-[#668f20] sm:p-6">
                    <label
                      htmlFor="general-information-comment"
                      className="mb-4 block text-2xl font-semibold leading-9 text-[#24351e]"
                    >
                      Commentaires
                    </label>
                    <textarea
                      id="general-information-comment"
                      rows={4}
                      maxLength={5000}
                      value={generalInformationComment}
                      onChange={(event) => setGeneralInformationComment(event.target.value)}
                      placeholder="Indiquez toute autre information familiale pertinente ici"
                      className="w-full resize-y rounded-xl border border-[#d9e3d2] bg-[#fbfcfa] px-5 py-5 text-2xl leading-9 text-[#24351e] outline-none transition placeholder:text-[#99a295] focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/10"
                    />
                  </div>
                )}
              </div>
            )}

            {pageError && (
              <div className="mt-6 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-xl font-semibold text-red-800" role="alert">{pageError}</div>
            )}

            <div className="mt-8 flex items-center justify-between gap-4 border-t border-[#dfe7d9] pt-6">
              {step > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setStep((current) => Math.max(0, current - 1))
                    setPageError("")
                    window.scrollTo({ top: 0, behavior: "smooth" })
                  }}
                  className="rounded-xl px-5 py-4 text-xl font-extrabold text-[#687565] transition hover:bg-white hover:text-[#35482e]"
                >
                  ← Précédent
                </button>
              ) : <span />}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-w-44 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4f7818] px-7 py-5 text-xl font-extrabold text-white shadow-[0_10px_24px_rgba(79,120,24,0.20)] transition hover:bg-[#416414] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? "Enregistrement…" : step === totalSteps - 1 ? "Terminer l’entrevue" : "Continuer →"}
              </button>
            </div>
            {hasDraftContent && (
              <div className="mt-3 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void saveDraftAndExit()}
                  disabled={submitting}
                  className="rounded-xl border border-[#d7e1d0] bg-white px-5 py-4 text-xl font-bold text-[#486718] hover:bg-[#f7faf5] disabled:opacity-50"
                >
                  Enregistrer le brouillon et quitter
                </button>
                {resumeDraftId && (
                  <button
                    type="button"
                    onClick={() => void restartInterview()}
                    disabled={submitting}
                    className="rounded-xl border border-red-200 bg-white px-5 py-4 text-xl font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    Recommencer l'entrevue
                  </button>
                )}
              </div>
            )}
          </form>
        )}
      </div>
    </main>
  )
}
