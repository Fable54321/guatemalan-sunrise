import {
  archiveInterviewDraft,
  deleteNativeInterviewDraft,
  getNativeInterviewDraft,
  isNativeArchiveAvailable,
  listNativePackages,
  readNativeInterviewDraft,
  type NativePackageRecord,
} from "../native/nativeArchive"
import { getInterviewDraft, getPendingInterviews, listInterviewDrafts, removeInterviewDraft, saveInterviewDraft, type InterviewDraft } from "./interviewDb"

const scheduled = new Map<string, { draft: InterviewDraft; timer: number }>()
const writing = new Map<string, Promise<void>>()

export function hasInterviewDraftContent(draft: Omit<InterviewDraft, "updatedAt">) {
  return draft.candidate.candidateId !== undefined
    || Boolean(draft.generalInformationComment?.trim())
    || Object.keys(draft.answers).length > 0
    || Object.keys(draft.practicalTaskAnswers ?? {}).length > 0
}

export function scheduleInterviewDraftSave(draft: InterviewDraft) {
  const existing = scheduled.get(draft.id)
  if (existing) window.clearTimeout(existing.timer)
  const timer = window.setTimeout(() => void flushInterviewDraft(draft.id).catch(() => undefined), 400)
  scheduled.set(draft.id, { draft, timer })
}

export function flushInterviewDraft(id: string) {
  const pending = scheduled.get(id)
  const previous = writing.get(id) ?? Promise.resolve()
  if (!pending) return previous

  window.clearTimeout(pending.timer)
  scheduled.delete(id)
  const write = previous.catch(() => undefined).then(async () => {
    const copies = [saveInterviewDraft(pending.draft)]
    if (isNativeArchiveAvailable()) copies.push(archiveInterviewDraft(pending.draft))
    const results = await Promise.allSettled(copies)
    if (results.every((result) => result.status === "rejected")) {
      throw new Error("Impossible d’enregistrer le brouillon sur cet appareil.")
    }
  }).finally(() => {
    if (writing.get(id) === write) writing.delete(id)
  })
  writing.set(id, write)
  return write
}

export async function flushInterviewDrafts() {
  const draftIds = new Set([...writing.keys(), ...scheduled.keys()])
  await Promise.allSettled([...draftIds].map(flushInterviewDraft))
}

export async function deleteInterviewDraft(id: string) {
  const pending = scheduled.get(id)
  if (pending) window.clearTimeout(pending.timer)
  scheduled.delete(id)
  await (writing.get(id) ?? Promise.resolve()).catch(() => undefined)
  await Promise.all([
    removeInterviewDraft(id),
    deleteNativeInterviewDraft(id),
  ])
}

export async function loadInterviewDraft(id: string) {
  await flushInterviewDraft(id).catch(() => undefined)
  const [local, native] = await Promise.all([
    getInterviewDraft(id).catch(() => null),
    getNativeInterviewDraft(id).catch(() => null),
  ])
  return local && native ? (local.updatedAt >= native.updatedAt ? local : native) : local ?? native
}

export async function listResumableInterviewDrafts(archives: NativePackageRecord[], finishedIds: Set<string>) {
  const local = await listInterviewDrafts().catch(() => [])
  const drafts = new Map(local.map((draft) => [draft.id, draft]))

  for (const archive of archives) {
    const draft = readNativeInterviewDraft(archive)
    if (!draft) continue
    const existing = drafts.get(draft.id)
    if (!existing || existing.updatedAt < draft.updatedAt) drafts.set(draft.id, draft)
  }

  return [...drafts.values()]
    .filter((draft) => !finishedIds.has(draft.id) && hasInterviewDraftContent(draft))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function findInterviewDraftForCandidate(candidateId: number, sectionCode?: string) {
  await flushInterviewDrafts()
  const [archives, pending] = await Promise.all([
    isNativeArchiveAvailable() ? listNativePackages().catch(() => []) : Promise.resolve([]),
    getPendingInterviews().catch(() => []),
  ])
  const finishedIds = new Set([
    ...archives
      .filter((record) => record.kind === "interview" && record.status !== "draft")
      .map((record) => record.id),
    ...pending.map((interview) => interview.clientSubmissionId),
  ])
  const drafts = await listResumableInterviewDrafts(archives, finishedIds)
  return drafts.find((draft) => draft.candidate.candidateId === candidateId
    && (!sectionCode || !draft.sectionCode || draft.sectionCode === sectionCode)) ?? null
}
