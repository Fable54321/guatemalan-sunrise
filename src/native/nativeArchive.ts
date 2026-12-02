import { Capacitor } from "@capacitor/core"
import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from "@capacitor-community/sqlite"
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem"
import type { AnswerValue, CandidateDetails, PracticalTask, PracticalTaskAnswers } from "../api/candidateInterviews"
import { LEGACY_INTERVIEW_DRAFT_ID, type InterviewDraft } from "../offline/interviewDb"

const DATABASE_NAME = "vegibec_recruitment"
const ARCHIVE_ROOT = "Recrutement Vegibec"
const LEGACY_ARCHIVE_ROOT = "VegibecRecruitment"
const LEGACY_NATIVE_DRAFT_ID = "current-interview-draft"
const sqlite = new SQLiteConnection(CapacitorSQLite)

export type NativePackageStatus = "draft" | "pending" | "syncing" | "synced" | "failed"
export type NativePackageKind = "interview" | "candidate_photos"

export type NativePackageRecord = {
  id: string
  kind: NativePackageKind
  candidateNumber: string
  candidateName: string
  status: NativePackageStatus
  payloadJson: string
  filePathsJson: string
  createdAt: string
  updatedAt: string
  syncedAt: string | null
  lastError: string | null
  serverId: string | null
}

let databasePromise: Promise<SQLiteDBConnection> | null = null
const nativeSyncQueueChanged = new EventTarget()

export const isNativeArchiveAvailable = () => Capacitor.isNativePlatform()

async function database() {
  if (!isNativeArchiveAvailable()) throw new Error("Native archive is not available on the web")
  if (databasePromise) return databasePromise

  databasePromise = (async () => {
    const existing = await sqlite.isConnection(DATABASE_NAME, false)
    const connection = existing.result
      ? await sqlite.retrieveConnection(DATABASE_NAME, false)
      : await sqlite.createConnection(DATABASE_NAME, false, "no-encryption", 1, false)

    if (!(await connection.isDBOpen()).result) await connection.open()
    await connection.execute(`
      CREATE TABLE IF NOT EXISTS local_packages (
        id TEXT PRIMARY KEY NOT NULL,
        kind TEXT NOT NULL,
        candidate_number TEXT NOT NULL,
        candidate_name TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        file_paths_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        synced_at TEXT,
        last_error TEXT,
        server_id TEXT
      );
      CREATE INDEX IF NOT EXISTS local_packages_status_idx
        ON local_packages (status, created_at);
    `)
    return connection
  })().catch((error) => {
    databasePromise = null
    throw error
  })

  return databasePromise
}

const safeSegment = (value: string) => value
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-zA-Z0-9_-]+/g, "-")
  .replace(/^-+|-+$/g, "")

const packageDirectory = (createdAt: string, candidateNumber: string, id: string, legacy = false) => [
  legacy ? LEGACY_ARCHIVE_ROOT : ARCHIVE_ROOT,
  createdAt.slice(0, 10),
  legacy ? `candidate-${safeSegment(candidateNumber) || "candidate"}` : `Candidat-${safeSegment(candidateNumber) || "sans-numero"}`,
  id,
].join("/")

async function resolveManifestPath(path: string, legacyPath: string) {
  for (const existingPath of [path, legacyPath]) {
    try {
      await Filesystem.stat({ path: existingPath, directory: Directory.Documents })
      return existingPath
    } catch {
      // Try the other layout for saves created before the folder names were translated.
    }
  }
  return path
}

async function ensureDirectory(path: string, directory: Directory) {
  await Filesystem.mkdir({ path, directory, recursive: true }).catch(() => undefined)
}

async function writeRecoveryManifest(path: string, manifest: object) {
  const parent = path.slice(0, path.lastIndexOf("/"))
  await ensureDirectory(parent, Directory.Documents)
  await Filesystem.writeFile({
    path,
    directory: Directory.Documents,
    data: JSON.stringify(manifest, null, 2),
    encoding: Encoding.UTF8,
    recursive: true,
  })
}

async function upsertPackage(record: NativePackageRecord) {
  const connection = await database()
  await connection.run(
    `
      INSERT INTO local_packages (
        id, kind, candidate_number, candidate_name, status, payload_json,
        file_paths_json, created_at, updated_at, synced_at, last_error, server_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        candidate_number = excluded.candidate_number,
        candidate_name = excluded.candidate_name,
        status = excluded.status,
        payload_json = excluded.payload_json,
        file_paths_json = excluded.file_paths_json,
        updated_at = excluded.updated_at,
        synced_at = excluded.synced_at,
        last_error = excluded.last_error,
        server_id = excluded.server_id
    `,
    [
      record.id, record.kind, record.candidateNumber, record.candidateName,
      record.status, record.payloadJson, record.filePathsJson, record.createdAt,
      record.updatedAt, record.syncedAt, record.lastError, record.serverId,
    ],
  )
  if (record.status !== "draft") nativeSyncQueueChanged.dispatchEvent(new Event("change"))
}

export async function archiveInterview(input: {
  id: string
  sectionCode?: string
  candidate: CandidateDetails
  answers: Record<number, AnswerValue>
  practicalTaskAnswers: PracticalTaskAnswers
  customPracticalTasks: PracticalTask[]
  generalInformationComment: string
}) {
  if (!isNativeArchiveAvailable()) return
  const createdAt = new Date().toISOString()
  const candidateName = `${input.candidate.firstName} ${input.candidate.lastName}`.trim()
  const payload = {
    clientSubmissionId: input.id,
    sectionCode: input.sectionCode,
    candidate: input.candidate,
    answers: input.answers,
    practicalTaskAnswers: input.practicalTaskAnswers,
    customPracticalTasks: input.customPracticalTasks,
    generalInformationComment: input.generalInformationComment,
  }
  const record: NativePackageRecord = {
    id: input.id,
    kind: "interview",
    candidateNumber: input.candidate.candidateNumber ?? "",
    candidateName,
    status: "pending",
    payloadJson: JSON.stringify(payload),
    filePathsJson: "[]",
    createdAt,
    updatedAt: createdAt,
    syncedAt: null,
    lastError: null,
    serverId: null,
  }
  await upsertPackage(record)
  const directory = packageDirectory(createdAt, record.candidateNumber, record.id)
  await writeRecoveryManifest(`${directory}/interview.json`, { ...record, payload })
}

export async function updateArchivedInterviewCandidate(record: NativePackageRecord, candidate: CandidateDetails) {
  const payload = { ...JSON.parse(record.payloadJson) as object, candidate }
  const updated: NativePackageRecord = {
    ...record,
    candidateName: `${candidate.firstName} ${candidate.lastName}`,
    status: "pending",
    payloadJson: JSON.stringify(payload),
    updatedAt: new Date().toISOString(),
    lastError: null,
  }
  const directory = packageDirectory(record.createdAt, record.candidateNumber, record.id)
  const legacyDirectory = packageDirectory(record.createdAt, record.candidateNumber, record.id, true)
  const path = await resolveManifestPath(`${directory}/interview.json`, `${legacyDirectory}/interview.json`)
  await writeRecoveryManifest(path, { ...updated, payload })
  await upsertPackage(updated)
}

const nativeDraftId = (id: string) =>
  id === LEGACY_INTERVIEW_DRAFT_ID ? LEGACY_NATIVE_DRAFT_ID : `draft-${id}`

function draftManifestPath(id: string) {
  const isLegacyDraft = id === LEGACY_INTERVIEW_DRAFT_ID
  const path = `${ARCHIVE_ROOT}/Brouillons/${isLegacyDraft ? "En-cours" : safeSegment(id)}/interview.json`
  const legacyPath = `${LEGACY_ARCHIVE_ROOT}/drafts/${isLegacyDraft ? "current" : safeSegment(id)}/interview.json`
  return resolveManifestPath(path, legacyPath)
}

export async function archiveInterviewDraft(input: InterviewDraft) {
  if (!isNativeArchiveAvailable()) return
  const candidateName = `${input.candidate.firstName} ${input.candidate.lastName}`.trim()
  const record: NativePackageRecord = {
    id: nativeDraftId(input.id),
    kind: "interview",
    candidateNumber: input.candidate.candidateNumber ?? "",
    candidateName,
    status: "draft",
    payloadJson: JSON.stringify(input),
    filePathsJson: "[]",
    createdAt: input.updatedAt,
    updatedAt: input.updatedAt,
    syncedAt: null,
    lastError: null,
    serverId: null,
  }
  await upsertPackage(record)
  await writeRecoveryManifest(await draftManifestPath(input.id), {
    ...record,
    payload: input,
  })
}

export async function deleteNativeInterviewDraft(id: string) {
  if (!isNativeArchiveAvailable()) return
  const connection = await database()
  await connection.run("DELETE FROM local_packages WHERE id = ? AND status = 'draft'", [nativeDraftId(id)])
  await Filesystem.deleteFile({
    path: await draftManifestPath(id),
    directory: Directory.Documents,
  }).catch(() => undefined)
}

export function readNativeInterviewDraft(record: NativePackageRecord): InterviewDraft | null {
  if (record.status !== "draft" || record.kind !== "interview") return null
  const id = record.id === LEGACY_NATIVE_DRAFT_ID ? LEGACY_INTERVIEW_DRAFT_ID : record.id.slice("draft-".length)
  if (record.id !== nativeDraftId(id)) return null

  try {
    const payload = JSON.parse(record.payloadJson) as InterviewDraft
    return { ...payload, id, updatedAt: record.updatedAt }
  } catch {
    return null
  }
}

export async function getNativeInterviewDraft(id: string) {
  if (!isNativeArchiveAvailable()) return null
  const connection = await database()
  const result = await connection.query(
    "SELECT payload_json AS payloadJson FROM local_packages WHERE id = ? AND status = 'draft' LIMIT 1",
    [nativeDraftId(id)],
  )
  const row = result.values?.[0] as { payloadJson?: string } | undefined
  if (!row?.payloadJson) return null
  return { ...JSON.parse(row.payloadJson) as InterviewDraft, id }
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ""
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

export async function archiveCandidatePhotos(input: {
  id: string
  candidateId?: number
  assignNumber?: boolean
  makePrimary?: boolean
  candidateNumber: string
  candidateName: string
  photos: Blob[]
}) {
  if (!isNativeArchiveAvailable()) return
  const createdAt = new Date().toISOString()
  const directory = packageDirectory(createdAt, input.candidateNumber, input.id)
  await ensureDirectory(directory, Directory.Data)
  await ensureDirectory(directory, Directory.Documents)

  const filePaths: string[] = []
  for (const [index, photo] of input.photos.entries()) {
    const name = `photo-${index + 1}.jpg`
    const path = `${directory}/${name}`
    const data = arrayBufferToBase64(await photo.arrayBuffer())
    await Filesystem.writeFile({ path, directory: Directory.Data, data, recursive: true })
    await Filesystem.writeFile({ path, directory: Directory.Documents, data, recursive: true })
    filePaths.push(path)
  }

  const payload = {
    clientSubmissionId: input.id,
    candidateId: input.candidateId,
    assignNumber: input.assignNumber,
    makePrimary: input.makePrimary,
    candidateNumber: input.candidateNumber,
    candidateName: input.candidateName,
  }
  const record: NativePackageRecord = {
    id: input.id,
    kind: "candidate_photos",
    candidateNumber: input.candidateNumber,
    candidateName: input.candidateName,
    status: "pending",
    payloadJson: JSON.stringify(payload),
    filePathsJson: JSON.stringify(filePaths),
    createdAt,
    updatedAt: createdAt,
    syncedAt: null,
    lastError: null,
    serverId: null,
  }
  await upsertPackage(record)
  await writeRecoveryManifest(`${directory}/manifest.json`, { ...record, payload, files: filePaths })
}

export async function updateNativePackageStatus(
  id: string,
  status: NativePackageStatus,
  options: { error?: string | null; serverId?: string | number | null } = {},
) {
  if (!isNativeArchiveAvailable()) return
  const connection = await database()
  const now = new Date().toISOString()
  await connection.run(
    `
      UPDATE local_packages
      SET status = ?, updated_at = ?, synced_at = ?, last_error = ?, server_id = COALESCE(?, server_id)
      WHERE id = ?
    `,
    [
      status,
      now,
      status === "synced" ? now : null,
      options.error ?? null,
      options.serverId == null ? null : String(options.serverId),
      id,
    ],
  )
  nativeSyncQueueChanged.dispatchEvent(new Event("change"))
}

export async function listPendingNativePackages() {
  if (!isNativeArchiveAvailable()) return []
  const connection = await database()
  const result = await connection.query(`
    SELECT id, kind, last_error AS lastError
    FROM local_packages
    WHERE status IN ('pending', 'syncing', 'failed')
  `)
  return (result.values ?? []) as Pick<NativePackageRecord, "id" | "kind" | "lastError">[]
}

export function subscribeToPendingNativePackages(listener: () => void) {
  nativeSyncQueueChanged.addEventListener("change", listener)
  return () => nativeSyncQueueChanged.removeEventListener("change", listener)
}

export async function listArchivedCandidatePhotoBatches(candidateId: number) {
  if (!isNativeArchiveAvailable()) return []
  const connection = await database()
  const result = await connection.query(`
    SELECT id, file_paths_json AS filePathsJson
    FROM local_packages
    WHERE kind = 'candidate_photos' AND json_extract(payload_json, '$.candidateId') = ?
    ORDER BY created_at, id
  `, [candidateId])
  const batches = (result.values ?? []) as Pick<NativePackageRecord, "id" | "filePathsJson">[]
  return Promise.all(batches.map(async ({ id, filePathsJson }) => {
    const paths = JSON.parse(filePathsJson) as string[]
    const urls = await Promise.all(paths.map(async (path) => {
      const { uri } = await Filesystem.getUri({ path, directory: Directory.Data })
      return Capacitor.convertFileSrc(uri)
    }))
    return { id, urls }
  }))
}

export async function deleteAllNativeCandidatePhotoArchives() {
  if (!isNativeArchiveAvailable()) return
  const connection = await database()
  const result = await connection.query(`
    SELECT
      id,
      candidate_number AS candidateNumber,
      created_at AS createdAt,
      file_paths_json AS filePathsJson
    FROM local_packages
    WHERE kind = 'candidate_photos'
  `)
  const rows = (result.values ?? []) as Pick<NativePackageRecord, "id" | "candidateNumber" | "createdAt" | "filePathsJson">[]
  const directories = new Set<string>()
  for (const { id, candidateNumber, createdAt, filePathsJson } of rows) {
    directories.add(packageDirectory(createdAt, candidateNumber, id))
    directories.add(packageDirectory(createdAt, candidateNumber, id, true))
    for (const path of JSON.parse(filePathsJson) as string[]) {
      const separator = path.lastIndexOf("/")
      if (separator > 0) directories.add(path.slice(0, separator))
    }
  }

  for (const path of directories) {
    await Promise.all([
      Filesystem.rmdir({ path, directory: Directory.Data, recursive: true }).catch(() => undefined),
      Filesystem.rmdir({ path, directory: Directory.Documents, recursive: true }).catch(() => undefined),
    ])
  }
  await connection.run("DELETE FROM local_packages WHERE kind = 'candidate_photos'")
  nativeSyncQueueChanged.dispatchEvent(new Event("change"))
}

export async function deleteAllNativeRecruitmentArchives() {
  if (!isNativeArchiveAvailable()) return
  const connection = await database()
  for (const path of [ARCHIVE_ROOT, LEGACY_ARCHIVE_ROOT]) {
    await Promise.all([
      Filesystem.rmdir({ path, directory: Directory.Data, recursive: true }).catch(() => undefined),
      Filesystem.rmdir({ path, directory: Directory.Documents, recursive: true }).catch(() => undefined),
    ])
  }
  await connection.run("DELETE FROM local_packages")
  nativeSyncQueueChanged.dispatchEvent(new Event("change"))
}

export async function clearNativeCandidateNumbers() {
  if (!isNativeArchiveAvailable()) return
  const connection = await database()
  const records = (await listNativePackages()).filter((record) => record.kind === "interview")

  for (const record of records) {
    const payload = JSON.parse(record.payloadJson) as InterviewDraft & {
      candidate?: CandidateDetails
    }
    const candidate = payload.candidate
      ? { ...payload.candidate, candidateNumber: undefined }
      : undefined
    const cleanedPayload = candidate ? { ...payload, candidate } : payload
    const cleanedRecord = {
      ...record,
      candidateNumber: "",
      payloadJson: JSON.stringify(cleanedPayload),
      updatedAt: new Date().toISOString(),
    }

    if (record.status === "draft") {
      const logicalId = record.id === LEGACY_NATIVE_DRAFT_ID
        ? LEGACY_INTERVIEW_DRAFT_ID
        : record.id.slice("draft-".length)
      await writeRecoveryManifest(await draftManifestPath(logicalId), {
        ...cleanedRecord,
        payload: { ...cleanedPayload, id: logicalId },
      })
    } else {
      const oldDirectories = [
        packageDirectory(record.createdAt, record.candidateNumber, record.id),
        packageDirectory(record.createdAt, record.candidateNumber, record.id, true),
      ]
      for (const path of oldDirectories) {
        await Promise.all([
          Filesystem.rmdir({ path, directory: Directory.Data, recursive: true }).catch(() => undefined),
          Filesystem.rmdir({ path, directory: Directory.Documents, recursive: true }).catch(() => undefined),
        ])
      }
      const directory = packageDirectory(record.createdAt, "", record.id)
      await writeRecoveryManifest(`${directory}/interview.json`, {
        ...cleanedRecord,
        payload: cleanedPayload,
      })
    }

    await connection.run(
      "UPDATE local_packages SET candidate_number = '', payload_json = ?, updated_at = ? WHERE id = ?",
      [cleanedRecord.payloadJson, cleanedRecord.updatedAt, record.id],
    )
  }
  nativeSyncQueueChanged.dispatchEvent(new Event("change"))
}

export async function listNativePackages() {
  if (!isNativeArchiveAvailable()) return []
  const connection = await database()
  const result = await connection.query(`
    SELECT
      id,
      kind,
      candidate_number AS candidateNumber,
      candidate_name AS candidateName,
      status,
      payload_json AS payloadJson,
      file_paths_json AS filePathsJson,
      created_at AS createdAt,
      updated_at AS updatedAt,
      synced_at AS syncedAt,
      last_error AS lastError,
      server_id AS serverId
    FROM local_packages
    ORDER BY created_at DESC
  `)
  return (result.values ?? []) as NativePackageRecord[]
}
