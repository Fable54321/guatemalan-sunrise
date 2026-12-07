import { useRef, useState, type ChangeEvent } from "react"
import { Link } from "react-router-dom"
import { sendRecoveryArchive } from "../../api/recoveryUploads"
import { SignInRequired } from "../../api/recruitmentSession"
import { userFacingError } from "../../utils/userFacingError"
import RecoverySignIn from "./RecoverySignIn"

const RECOVERY_FOLDER_NAMES = new Set(["recrutement vegibec", "vegibecrecruitment"])
const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024
const MAX_ARCHIVE_FILES = 5000

type PickerEntry = PickerFileEntry | PickerDirectoryEntry
type PickerFileEntry = {
  kind: "file"
  name: string
  getFile(): Promise<File>
}
type PickerDirectoryEntry = {
  kind: "directory"
  name: string
  values(): AsyncIterableIterator<PickerEntry>
}
type PickerWindow = Window & {
  showDirectoryPicker?: (options: {
    id: string
    mode: "read"
    startIn: "documents"
  }) => Promise<PickerDirectoryEntry>
}
type RecoveryFile = { file: File; path: string }

const normalizedFolderName = (value: string) => value.trim().toLocaleLowerCase()
const isRecoveryFolder = (value: string) => RECOVERY_FOLDER_NAMES.has(normalizedFolderName(value))

async function findRecoveryDirectory(
  directory: PickerDirectoryEntry,
  depth = 0,
): Promise<PickerDirectoryEntry | null> {
  if (isRecoveryFolder(directory.name)) return directory
  if (depth >= 2) return null

  for await (const entry of directory.values()) {
    if (entry.kind !== "directory") continue
    if (isRecoveryFolder(entry.name)) return entry
    const nested = await findRecoveryDirectory(entry, depth + 1)
    if (nested) return nested
  }
  return null
}

async function filesFromDirectory(
  directory: PickerDirectoryEntry,
  prefix = directory.name,
): Promise<RecoveryFile[]> {
  const files: RecoveryFile[] = []
  for await (const entry of directory.values()) {
    const path = `${prefix}/${entry.name}`
    if (entry.kind === "file") files.push({ file: await entry.getFile(), path })
    else files.push(...await filesFromDirectory(entry, path))
  }
  return files
}

function filesFromInput(fileList: FileList) {
  const all = Array.from(fileList)
  const paths = all.map((file) => file.webkitRelativePath || file.name)
  const recoveryIndex = paths
    .map((path) => path.split("/").findIndex(isRecoveryFolder))
    .find((index) => index >= 0) ?? -1

  if (recoveryIndex >= 0) {
    return all.flatMap((file): RecoveryFile[] => {
      const parts = (file.webkitRelativePath || file.name).split("/")
      const index = parts.findIndex(isRecoveryFolder)
      return index < 0 ? [] : [{ file, path: parts.slice(index).join("/") }]
    })
  }

  return all.map((file) => ({
    file,
    path: `Recrutement Vegibec/${file.webkitRelativePath || file.name}`,
  }))
}

function validateRecoveryFiles(files: RecoveryFile[]) {
  if (files.length === 0) throw new Error("Le dossier ne contient aucun fichier.")
  if (files.length > MAX_ARCHIVE_FILES) throw new Error("Le dossier contient trop de fichiers.")
  const totalSize = files.reduce((sum, item) => sum + item.file.size, 0)
  if (totalSize > MAX_ARCHIVE_BYTES) throw new Error("Le dossier dépasse la limite de 250 Mo.")
  const hasManifest = files.some(({ path }) => {
    const name = path.split("/").at(-1)?.toLocaleLowerCase()
    return name === "interview.json" || name === "manifest.json"
  })
  if (!hasManifest) {
    throw new Error("Aucune archive de recrutement reconnue dans ce dossier.")
  }
  return totalSize
}

const formatBytes = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
}

const safeLabel = (value: string) => value
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-zA-Z0-9_-]+/g, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, 60)

export default function RecoveryUpload() {
  const fallbackInput = useRef<HTMLInputElement>(null)
  const [tabletLabel, setTabletLabel] = useState("")
  const [files, setFiles] = useState<RecoveryFile[]>([])
  const [totalSize, setTotalSize] = useState(0)
  const [clientUploadId, setClientUploadId] = useState("")
  const [selecting, setSelecting] = useState(false)
  const [sending, setSending] = useState(false)
  const [progress, setProgress] = useState(0)
  const [phase, setPhase] = useState("")
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [showSignIn, setShowSignIn] = useState(false)

  function acceptFiles(selected: RecoveryFile[]) {
    const size = validateRecoveryFiles(selected)
    setFiles(selected)
    setTotalSize(size)
    setClientUploadId(crypto.randomUUID())
    setError("")
    setMessage("")
    setProgress(0)
  }

  async function chooseFolder() {
    setSelecting(true)
    setError("")
    setMessage("")
    try {
      const picker = (window as PickerWindow).showDirectoryPicker
      if (!picker) {
        fallbackInput.current?.click()
        return
      }
      const selected = await picker.call(window, {
        id: "vegibec-recovery-folder",
        mode: "read",
        startIn: "documents",
      })
      const recoveryDirectory = await findRecoveryDirectory(selected)
      if (!recoveryDirectory) {
        throw new Error(
          "Le dossier Recrutement Vegibec n’a pas été trouvé. Ouvrez Stockage interne, puis Documents.",
        )
      }
      acceptFiles(await filesFromDirectory(recoveryDirectory))
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return
      setError(userFacingError(cause, "Impossible de lire le dossier."))
    } finally {
      setSelecting(false)
    }
  }

  function chooseFallback(event: ChangeEvent<HTMLInputElement>) {
    try {
      if (event.target.files?.length) acceptFiles(filesFromInput(event.target.files))
    } catch (cause) {
      setError(userFacingError(cause, "Impossible de lire le dossier."))
    } finally {
      event.target.value = ""
      setSelecting(false)
    }
  }

  async function sendFolder() {
    if (!files.length || !clientUploadId) return
    setSending(true)
    setError("")
    setMessage("")
    setProgress(0)
    try {
      setPhase("Préparation de l’archive…")
      const { default: JSZip } = await import("jszip")
      const zip = new JSZip()
      for (const item of files) zip.file(item.path, item.file)
      const archive = await zip.generateAsync(
        { type: "blob", compression: "STORE", mimeType: "application/zip" },
        ({ percent }) => setProgress(Math.round(percent)),
      )
      if (archive.size > MAX_ARCHIVE_BYTES) {
        throw new Error("L’archive dépasse la limite de 250 Mo.")
      }

      const date = new Date().toISOString().slice(0, 10)
      const label = safeLabel(tabletLabel) || "tablette"
      setPhase("Envoi sécurisé…")
      setProgress(0)
      await sendRecoveryArchive({
        clientUploadId,
        tabletLabel: tabletLabel.trim(),
        filename: `recrutement-vegibec-${label}-${date}.zip`,
        fileCount: files.length,
        archive,
        onProgress: setProgress,
      })
      setFiles([])
      setTotalSize(0)
      setClientUploadId("")
      setProgress(100)
      setPhase("")
      setShowSignIn(false)
      setMessage("Le dossier a été envoyé à Vegibec. Vous pouvez fermer cette page.")
    } catch (cause) {
      if (cause instanceof SignInRequired) setShowSignIn(true)
      setError(userFacingError(cause, "Le dossier n’a pas pu être envoyé."))
    } finally {
      setSending(false)
    }
  }

  return (
    <main className="min-h-screen bg-[#f3f6ef] px-5 py-8 text-[#24351e] sm:px-8">
      <div className="mx-auto max-w-2xl">
        <Link to="/" className="text-sm font-black text-[#5d861b]">← Accueil</Link>
        <header className="mt-4">
          <p className="text-sm font-black uppercase tracking-[0.14em] text-[#668f20]">Récupération</p>
          <h1 className="mt-1 text-3xl font-black sm:text-5xl">Envoyer les données à Vegibec</h1>
          <p className="mt-3 font-semibold text-[#64715f]">
            Cette page envoie uniquement les archives du dossier Recrutement Vegibec.
          </p>
        </header>

        <section className="mt-7 rounded-3xl border border-[#d9e5d0] bg-white p-5 shadow-sm sm:p-7">
          <label className="grid gap-1.5 font-bold">
            Nom de la tablette <span className="text-sm font-semibold text-[#7b8677]">(facultatif)</span>
            <input
              value={tabletLabel}
              onChange={(event) => setTabletLabel(event.target.value)}
              maxLength={100}
              placeholder="Ex. Tablette Pascal"
              className="rounded-xl border border-[#cbdac0] px-4 py-3 outline-none focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/15"
            />
          </label>

          <input
            ref={fallbackInput}
            type="file"
            multiple
            className="hidden"
            onChange={chooseFallback}
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          />

          <button
            type="button"
            disabled={selecting || sending}
            onClick={() => void chooseFolder()}
            className="mt-5 w-full rounded-2xl border-2 border-dashed border-[#9ebd79] bg-[#f5faef] px-5 py-8 text-lg font-black text-[#416414] disabled:opacity-50"
          >
            {selecting ? "Ouverture du dossier…" : "Choisir le dossier Recrutement Vegibec"}
          </button>

          <button
            type="button"
            disabled={sending}
            onClick={() => fallbackInput.current?.click()}
            className="mt-2 w-full rounded-xl px-4 py-2 text-sm font-black text-[#5d861b] underline underline-offset-2 disabled:opacity-50"
          >
            Utiliser le sélecteur de dossier classique
          </button>

          <p className="mt-3 text-sm font-semibold text-[#64715f]">
            Si nécessaire : Stockage interne → Documents → Recrutement Vegibec → Utiliser ce dossier.
          </p>

          {files.length > 0 && (
            <div className="mt-5 rounded-2xl bg-[#edf5e5] p-4">
              <p className="font-black text-[#416414]">Dossier prêt à envoyer</p>
              <p className="mt-1 text-sm font-semibold text-[#64715f]">
                {files.length} fichiers · {formatBytes(totalSize)}
              </p>
              <button
                type="button"
                disabled={sending}
                onClick={() => void sendFolder()}
                className="mt-4 w-full rounded-xl bg-[#4f7818] px-5 py-3 font-black text-white disabled:opacity-50"
              >
                {sending ? phase || "Envoi…" : "Envoyer à Vegibec"}
              </button>
              {sending && (
                <div className="mt-3" role="status" aria-label={`${progress} %`}>
                  <div className="h-3 overflow-hidden rounded-full bg-white">
                    <div className="h-full bg-[#668f20] transition-[width]" style={{ width: `${progress}%` }} />
                  </div>
                  <p className="mt-1 text-center text-sm font-black text-[#416414]">{progress} %</p>
                </div>
              )}
            </div>
          )}

          {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 font-bold text-red-800">{error}</p>}
          {message && <p role="status" className="mt-4 rounded-xl bg-[#e5efd9] px-4 py-3 font-black text-[#416414]">{message}</p>}
        </section>

        {showSignIn && (
          <RecoverySignIn
            onSignedIn={() => {
              setShowSignIn(false)
              setError("")
              setMessage("Connexion réussie. Appuyez de nouveau sur « Envoyer à Vegibec ».")
            }}
          />
        )}
      </div>
    </main>
  )
}
