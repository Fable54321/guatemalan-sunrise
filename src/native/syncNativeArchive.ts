import { Directory, Filesystem } from "@capacitor/filesystem"
import { createInterview, needsCandidateLink, type AnswerValue, type CandidateDetails, type PracticalTask, type PracticalTaskAnswers } from "../api/candidateInterviews"
import { uploadCandidatePhotos } from "../api/candidatePhotos"
import { SignInRequired } from "../api/recruitmentSession"
import { rememberSyncedCandidateNumber } from "../offline/candidateRosterCache"
import { photoPredatesLastPurge } from "../offline/candidatePhotoPurgeState"
import { markCandidatePhotoUploadServerSynced } from "../offline/candidatePhotoDb"
import { isNativeArchiveAvailable, listNativePackages, updateNativePackageStatus } from "./nativeArchive"
import { userFacingError } from "../utils/userFacingError"

type InterviewPayload = {
  clientSubmissionId: string
  sectionCode?: string
  candidate: CandidateDetails
  answers: Record<number, AnswerValue>
  practicalTaskAnswers: PracticalTaskAnswers
  customPracticalTasks?: PracticalTask[]
  generalInformationComment: string
}

type PhotoPayload = {
  clientSubmissionId: string
  candidateId?: number
  assignNumber?: boolean
  makePrimary?: boolean
  candidateNumber: string
  candidateName: string
}

const INTERVIEW_SECTION_BACKFILL_KEY = "vegibec:interview-section-backfill-v1"

function base64ToBlob(data: string, contentType = "image/jpeg") {
  const binary = atob(data.includes(",") ? data.slice(data.indexOf(",") + 1) : data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: contentType })
}

export async function syncNativeArchive(queuedIds: Set<string>) {
  if (!isNativeArchiveAvailable() || !navigator.onLine) return

  const allPackages = await listNativePackages()
  const packages = allPackages
    .filter((record) => !queuedIds.has(record.id)
      && !(record.kind === "interview" && needsCandidateLink(record.lastError))
      && (record.status === "pending" || record.status === "failed" || record.status === "syncing"))
    .sort((left, right) => {
      if (left.kind !== right.kind) return left.kind === "interview" ? -1 : 1
      return left.createdAt.localeCompare(right.createdAt)
    })

  for (const record of packages) {
    try {
      await updateNativePackageStatus(record.id, "syncing")

      if (record.kind === "interview") {
        const payload = JSON.parse(record.payloadJson) as InterviewPayload
        const result = await createInterview(
          payload.candidate,
          payload.answers,
          payload.practicalTaskAnswers,
          payload.clientSubmissionId,
          payload.sectionCode,
          payload.generalInformationComment,
          payload.customPracticalTasks ?? [],
        )
        await updateNativePackageStatus(record.id, "synced", { serverId: result.interview.id })
        continue
      }

      if (photoPredatesLastPurge(record.createdAt)) continue
      const payload = JSON.parse(record.payloadJson) as PhotoPayload
      const paths = JSON.parse(record.filePathsJson) as string[]
      const photos = await Promise.all(paths.map(async (path) => {
        const result = await Filesystem.readFile({ path, directory: Directory.Data })
        if (result.data instanceof Blob) return result.data
        return base64ToBlob(result.data)
      }))
      const result = await uploadCandidatePhotos({
        id: payload.clientSubmissionId,
        candidateId: payload.candidateId,
        assignNumber: payload.assignNumber,
        makePrimary: payload.makePrimary,
        candidateNumber: payload.candidateNumber,
        candidateName: payload.candidateName,
        photos,
      })
      if (payload.candidateId !== undefined && result.candidate_number) {
        await rememberSyncedCandidateNumber(payload.candidateId, result.candidate_number)
      }
      markCandidatePhotoUploadServerSynced(payload.clientSubmissionId)
      await updateNativePackageStatus(record.id, "synced")
    } catch (error) {
      if (error instanceof SignInRequired) {
        await updateNativePackageStatus(record.id, "pending")
        throw error
      }
      await updateNativePackageStatus(record.id, "failed", {
        error: userFacingError(error, "La synchronisation de l’archive a échoué."),
      })
    }
  }

  let needsSectionBackfill = true
  try {
    needsSectionBackfill = localStorage.getItem(INTERVIEW_SECTION_BACKFILL_KEY) !== "complete"
  } catch {
    // Retrying this idempotent metadata update is safe when storage is unavailable.
  }
  if (!needsSectionBackfill) return

  let backfillComplete = true
  for (const record of allPackages.filter((item) => item.kind === "interview" && item.status === "synced")) {
    const payload = JSON.parse(record.payloadJson) as InterviewPayload
    if (!payload.sectionCode) continue
    try {
      await createInterview(
        payload.candidate,
        payload.answers,
        payload.practicalTaskAnswers,
        payload.clientSubmissionId,
        payload.sectionCode,
        payload.generalInformationComment,
        payload.customPracticalTasks ?? [],
      )
    } catch (error) {
      backfillComplete = false
      if (error instanceof SignInRequired) throw error
    }
  }
  if (backfillComplete) {
    try {
      localStorage.setItem(INTERVIEW_SECTION_BACKFILL_KEY, "complete")
    } catch {
      // The server updates succeeded; a future retry remains idempotent.
    }
  }
}
