import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import {
  getRecoveryUploadDownloadUrl,
  getRecoveryUploads,
  type RecoveryUpload,
} from "../../api/recoveryUploads"
import { SignInRequired } from "../../api/recruitmentSession"
import { userFacingError } from "../../utils/userFacingError"
import RecoverySignIn from "./RecoverySignIn"

const formatBytes = (bytes: number) => bytes < 1024 * 1024
  ? `${Math.max(1, Math.round(bytes / 1024))} Ko`
  : `${(bytes / (1024 * 1024)).toFixed(1)} Mo`

export default function RecoveryInbox() {
  const [uploads, setUploads] = useState<RecoveryUpload[]>([])
  const [loading, setLoading] = useState(true)
  const [downloadingId, setDownloadingId] = useState<string>()
  const [error, setError] = useState("")
  const [showSignIn, setShowSignIn] = useState(false)
  const [copied, setCopied] = useState(false)
  const uploadPageUrl = `${window.location.origin}/recovery-upload`

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      setUploads(await getRecoveryUploads())
      setShowSignIn(false)
    } catch (cause) {
      if (cause instanceof SignInRequired) setShowSignIn(true)
      setError(userFacingError(cause, "Impossible de charger les archives reçues."))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(timer)
  }, [load])

  async function download(upload: RecoveryUpload) {
    setDownloadingId(upload.id)
    setError("")
    try {
      window.location.assign(await getRecoveryUploadDownloadUrl(upload.id))
    } catch (cause) {
      if (cause instanceof SignInRequired) setShowSignIn(true)
      setError(userFacingError(cause, "Impossible de télécharger cette archive."))
    } finally {
      setDownloadingId(undefined)
    }
  }

  return (
    <main className="min-h-screen bg-[#f3f6ef] px-5 py-8 text-[#24351e] sm:px-8">
      <div className="mx-auto max-w-5xl">
        <Link to="/interview-results" className="text-sm font-black text-[#5d861b]">← Résultats</Link>
        <header className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm font-black uppercase tracking-[0.14em] text-[#668f20]">Récupération</p>
            <h1 className="mt-1 text-3xl font-black sm:text-5xl">Archives reçues</h1>
            <p className="mt-2 font-semibold text-[#64715f]">Dossiers envoyés depuis les tablettes.</p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="rounded-xl bg-[#4f7818] px-5 py-3 font-black text-white disabled:opacity-50"
          >
            Actualiser
          </button>
        </header>

        <section className="mt-6 rounded-2xl border border-[#c9d9bc] bg-[#edf5e5] p-4 sm:flex sm:items-center sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <p className="font-black text-[#416414]">Lien à envoyer aux tablettes</p>
            <p className="mt-1 break-all text-sm font-semibold text-[#64715f]">{uploadPageUrl}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(uploadPageUrl)
                .then(() => setCopied(true))
                .catch(() => setError("Impossible de copier le lien."))
            }}
            className="mt-3 shrink-0 rounded-xl bg-white px-4 py-2.5 font-black text-[#416414] shadow-sm sm:mt-0"
          >
            {copied ? "Lien copié" : "Copier le lien"}
          </button>
        </section>

        {error && !showSignIn && <p role="alert" className="mt-5 rounded-xl bg-red-50 px-4 py-3 font-bold text-red-800">{error}</p>}
        {showSignIn && <RecoverySignIn onSignedIn={() => void load()} />}

        {loading ? (
          <p className="mt-7 rounded-2xl bg-white p-8 text-center font-bold shadow-sm">Chargement…</p>
        ) : !showSignIn && uploads.length === 0 ? (
          <p className="mt-7 rounded-2xl bg-white p-8 text-center font-bold shadow-sm">Aucune archive reçue.</p>
        ) : !showSignIn && (
          <section className="mt-7 grid gap-3" aria-label="Archives de récupération reçues">
            {uploads.map((upload) => (
              <article key={upload.id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#d9e5d0] bg-white p-5 shadow-sm">
                <div className="min-w-0">
                  <h2 className="wrap-break-word text-lg font-black">
                    {upload.tabletLabel || "Tablette sans nom"}
                  </h2>
                  <p className="mt-1 text-sm font-semibold text-[#64715f]">
                    {upload.fileCount} fichiers · {formatBytes(upload.fileSize)} · envoyé par {upload.uploadedBy}
                  </p>
                  <p className="mt-1 text-xs font-semibold text-[#7b8677]">
                    {new Date(upload.uploadedAt ?? upload.createdAt).toLocaleString("fr-CA")}
                  </p>
                </div>
                {upload.status === "ready" ? (
                  <button
                    type="button"
                    disabled={downloadingId === upload.id}
                    onClick={() => void download(upload)}
                    className="rounded-xl bg-[#4f7818] px-5 py-3 font-black text-white disabled:opacity-50"
                  >
                    {downloadingId === upload.id ? "Préparation…" : "Télécharger le ZIP"}
                  </button>
                ) : (
                  <span className="rounded-full bg-[#fff1cf] px-3 py-1.5 text-sm font-black text-[#76550b]">
                    Transfert incomplet
                  </span>
                )}
              </article>
            ))}
          </section>
        )}
      </div>
    </main>
  )
}
