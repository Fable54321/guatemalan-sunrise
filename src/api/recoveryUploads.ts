import { recruitmentRequest } from "./recruitmentSession"

type JsonRecord = Record<string, unknown>

export type RecoveryUpload = {
  id: string
  clientUploadId: string
  tabletLabel: string
  filename: string
  fileSize: number
  fileCount: number
  status: "pending" | "ready"
  createdAt: string
  uploadedAt?: string
  uploadedBy: string
}

const recordFrom = (value: unknown): JsonRecord =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : {}

const stringFrom = (value: unknown) => typeof value === "string" ? value : ""

async function responseError(response: Response, fallback: string) {
  const payload = recordFrom(await response.json().catch(() => ({})))
  throw new Error(stringFrom(payload.error) || fallback)
}

function uploadToSignedUrl(
  url: string,
  archive: Blob,
  onProgress: (percentage: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open("PUT", url)
    request.setRequestHeader("Content-Type", "application/zip")
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    })
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) resolve()
      else reject(new Error("Le transfert du dossier a échoué."))
    })
    request.addEventListener("error", () => reject(new Error("Le transfert du dossier a échoué.")))
    request.addEventListener("abort", () => reject(new Error("Le transfert du dossier a été annulé.")))
    request.send(archive)
  })
}

export async function sendRecoveryArchive(input: {
  clientUploadId: string
  tabletLabel: string
  filename: string
  fileCount: number
  archive: Blob
  onProgress: (percentage: number) => void
}) {
  const prepare = await recruitmentRequest("/candidate-interviews/recovery-uploads/prepare", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_upload_id: input.clientUploadId,
      tablet_label: input.tabletLabel,
      filename: input.filename,
      file_size: input.archive.size,
      file_count: input.fileCount,
    }),
  })
  if (!prepare.ok) await responseError(prepare, "Impossible de préparer l’envoi du dossier.")
  const prepared = recordFrom(await prepare.json())
  const recoveryUploadId = stringFrom(prepared.recovery_upload_id)
  const uploadUrl = stringFrom(prepared.upload_url)
  if (!recoveryUploadId || !uploadUrl) throw new Error("Réponse de transfert invalide.")

  await uploadToSignedUrl(uploadUrl, input.archive, input.onProgress)

  const complete = await recruitmentRequest(
    `/candidate-interviews/recovery-uploads/${encodeURIComponent(recoveryUploadId)}/complete`,
    { method: "POST", signal: AbortSignal.timeout(30000) },
  )
  if (!complete.ok) await responseError(complete, "Impossible de confirmer l’envoi du dossier.")
}

export async function getRecoveryUploads(): Promise<RecoveryUpload[]> {
  const response = await recruitmentRequest("/candidate-interviews/recovery-uploads", {
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) await responseError(response, "Impossible de charger les archives reçues.")
  const payload = recordFrom(await response.json())
  const rows = Array.isArray(payload.uploads) ? payload.uploads : []
  return rows.map((value): RecoveryUpload => {
    const row = recordFrom(value)
    return {
      id: stringFrom(row.id),
      clientUploadId: stringFrom(row.client_upload_id),
      tabletLabel: stringFrom(row.tablet_label),
      filename: stringFrom(row.filename),
      fileSize: Number(row.file_size) || 0,
      fileCount: Number(row.file_count) || 0,
      status: row.status === "ready" ? "ready" : "pending",
      createdAt: stringFrom(row.created_at),
      uploadedAt: stringFrom(row.uploaded_at) || undefined,
      uploadedBy: stringFrom(row.uploaded_by),
    }
  }).filter((upload) => Boolean(upload.id))
}

export async function getRecoveryUploadDownloadUrl(id: string) {
  const response = await recruitmentRequest(
    `/candidate-interviews/recovery-uploads/${encodeURIComponent(id)}/download`,
    { signal: AbortSignal.timeout(15000) },
  )
  if (!response.ok) await responseError(response, "Impossible de télécharger cette archive.")
  const payload = recordFrom(await response.json())
  const url = stringFrom(payload.url)
  if (!url) throw new Error("Lien de téléchargement invalide.")
  return url
}
