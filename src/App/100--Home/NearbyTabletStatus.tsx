import { useEffect, useState } from "react"
import {
  clearNearbyPairing,
  configureNearbySync,
  getNearbySyncStatus,
  isNearbySyncAvailable,
  onNearbySyncStatus,
  startNearbySync,
  type NearbySyncStatus,
} from "../../native/nearbySync"
import { syncNearbyPhotosNow } from "../../offline/nearbyPhotoSync"
import { userFacingError } from "../../utils/userFacingError"

function createGroupCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join("")
}

function formatCode(value: string) {
  return value.replace(/[^A-Z0-9]/gi, "").toUpperCase().match(/.{1,4}/g)?.join("-") ?? ""
}

export default function NearbyTabletStatus() {
  const [status, setStatus] = useState<NearbySyncStatus>()
  const [showSetup, setShowSetup] = useState(false)
  const [groupCode, setGroupCode] = useState("")
  const [saving, setSaving] = useState(false)
  const [setupError, setSetupError] = useState("")
  const [syncing, setSyncing] = useState(false)
  const [syncMessage, setSyncMessage] = useState("")
  const [syncFailed, setSyncFailed] = useState(false)

  useEffect(() => {
    if (!isNearbySyncAvailable()) return
    let active = true
    let removeListener: (() => Promise<void>) | undefined

    void onNearbySyncStatus((nextStatus) => {
      if (active) setStatus(nextStatus)
    }).then((handle) => {
      removeListener = () => handle.remove()
      if (!active) void handle.remove()
    })
    void getNearbySyncStatus().then((nextStatus) => {
      if (active) setStatus(nextStatus)
    }).catch(() => undefined)

    return () => {
      active = false
      void removeListener?.()
    }
  }, [])

  if (!status) return null

  async function saveCode(code: string) {
    const normalized = code.replace(/[^A-Z0-9]/gi, "").toUpperCase()
    if (normalized.length < 8) {
      setSetupError("Entrez le code complet d’au moins 8 caractères.")
      return
    }
    setSaving(true)
    setSetupError("")
    try {
      await configureNearbySync(normalized)
      setStatus(await startNearbySync())
      setGroupCode("")
      setShowSetup(false)
    } catch (error) {
      setSetupError(userFacingError(error, "Impossible de configurer le groupe."))
    } finally {
      setSaving(false)
    }
  }

  async function resetPairing() {
    setSaving(true)
    try {
      setStatus(await clearNearbyPairing())
      setShowSetup(true)
    } finally {
      setSaving(false)
    }
  }

  async function syncBluetoothContent() {
    setSyncing(true)
    setSyncMessage("")
    setSyncFailed(false)
    try {
      const result = await syncNearbyPhotosNow()
      setStatus(await getNearbySyncStatus())

      if (result.error) {
        setSyncFailed(true)
        setSyncMessage("La synchronisation Bluetooth n’a pas pu être terminée. Réessayez.")
      } else if (result.totalRecords === 0) {
        setSyncMessage("Tout le contenu Bluetooth est déjà synchronisé.")
      } else if (!result.pairingConfigured) {
        setSyncFailed(true)
        setSyncMessage("Configurez d’abord le groupe de tablettes pour synchroniser le contenu.")
      } else if (!result.connected) {
        setSyncFailed(true)
        setSyncMessage("Aucune autre tablette n’est connectée. Le contenu reste prêt à être synchronisé.")
      } else if (result.failedRecords > 0) {
        setSyncFailed(true)
        setSyncMessage(result.sentRecords > 0
          ? `${result.sentRecords} élément${result.sentRecords > 1 ? "s" : ""} synchronisé${result.sentRecords > 1 ? "s" : ""}; ${result.failedRecords} à réessayer.`
          : "Le contenu n’a pas pu être envoyé. Vérifiez la connexion Bluetooth et réessayez.")
      } else if (result.sentRecords > 0) {
        setSyncMessage(`${result.sentRecords} élément${result.sentRecords > 1 ? "s" : ""} synchronisé${result.sentRecords > 1 ? "s" : ""} avec succès.`)
      } else {
        setSyncMessage("Tout le contenu Bluetooth est déjà synchronisé.")
      }
    } catch {
      setSyncFailed(true)
      setSyncMessage("La synchronisation Bluetooth n’a pas pu démarrer. Réessayez.")
    } finally {
      setSyncing(false)
    }
  }

  const label = status.error
    ? "Partage Bluetooth indisponible"
    : !status.pairingConfigured
      ? "Configuration Bluetooth requise"
      : status.starting
        ? "Activation du partage Bluetooth…"
        : `${Math.min(status.authenticatedCount, 2)}/2 connexion${status.authenticatedCount === 1 ? "" : "s"} établie${status.authenticatedCount === 1 ? "" : "s"}`

  return (
    <section className="mt-4 w-full max-w-xl rounded-3xl border border-[#cfdcc5] bg-white p-5 text-[#35482e] shadow-sm" aria-label="Partage Bluetooth entre tablettes">
      <div
        className="flex items-center gap-3 text-lg font-bold"
        role="status"
        title={status.error ? userFacingError(status.error, "Partage Bluetooth indisponible.") : undefined}
      >
        <span className={`h-3 w-3 shrink-0 rounded-full ${
          status.error
            ? "bg-amber-500"
            : status.authenticatedCount > 0
              ? "bg-green-500"
              : "animate-pulse bg-[#7da33b]"
        }`} />
        <span>{label}</span>
      </div>

      <button
        type="button"
        disabled={syncing}
        onClick={() => void syncBluetoothContent()}
        className="mt-5 w-full rounded-2xl bg-[#24351e] px-5 py-5 text-xl font-black text-white shadow-md transition hover:bg-[#354b2c] active:scale-[0.99] disabled:cursor-wait disabled:opacity-70"
      >
        {syncing ? "Synchronisation Bluetooth…" : "Synchroniser le contenu Bluetooth"}
      </button>
      {syncMessage && (
        <p
          role={syncFailed ? "alert" : "status"}
          className={`mt-3 rounded-xl px-4 py-3 text-base font-bold ${
            syncFailed ? "bg-[#fff1e8] text-[#8a321c]" : "bg-[#edf3e7] text-[#35482e]"
          }`}
        >
          {syncMessage}
        </p>
      )}

      {!status.pairingConfigured && !showSetup && (
        <button type="button" onClick={() => setShowSetup(true)} className="mt-4 w-full rounded-2xl bg-[#5d861b] px-5 py-4 text-lg font-black text-white">
          Configurer les 3 tablettes
        </button>
      )}

      {showSetup && (
        <div className="mt-5 border-t border-[#dfe8d8] pt-5">
          <p className="text-lg font-bold">Utilisez exactement le même code sur les trois tablettes.</p>
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveCode(createGroupCode())}
            className="mt-4 w-full rounded-2xl bg-[#24351e] px-5 py-4 text-lg font-black text-white disabled:opacity-50"
          >
            Créer un nouveau groupe
          </button>
          <div className="my-4 flex items-center gap-3 text-[#64715f]"><span className="h-px flex-1 bg-[#dfe8d8]" /><span className="font-bold">ou</span><span className="h-px flex-1 bg-[#dfe8d8]" /></div>
          <label className="block text-lg font-bold">
            Code affiché sur la première tablette
            <input
              value={formatCode(groupCode)}
              onChange={(event) => setGroupCode(event.target.value.replace(/[^A-Z0-9]/gi, "").slice(0, 12))}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              placeholder="XXXX-XXXX-XXXX"
              className="mt-2 w-full rounded-xl border border-[#d9e3d2] px-4 py-4 text-center text-2xl font-black tracking-widest uppercase"
            />
          </label>
          {setupError && <p role="alert" className="mt-3 font-bold text-[#8a321c]">{setupError}</p>}
          <div className="mt-4 flex gap-3">
            <button type="button" disabled={saving} onClick={() => void saveCode(groupCode)} className="flex-1 rounded-xl bg-[#5d861b] px-4 py-3 text-lg font-black text-white disabled:opacity-50">
              Enregistrer
            </button>
            {status.pairingConfigured && <button type="button" disabled={saving} onClick={() => setShowSetup(false)} className="rounded-xl px-4 py-3 text-lg font-bold">Annuler</button>}
          </div>
        </div>
      )}

      {status.pairingConfigured && !showSetup && (
        <details className="mt-4 border-t border-[#dfe8d8] pt-4">
          <summary
            className="group flex cursor-pointer list-none items-start gap-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#486718] [&::-webkit-details-marker]:hidden"
            aria-label="Code et configuration du groupe"
            title="Code et configuration du groupe"
          >
            <span className="flex-1 text-left text-sm font-semibold leading-5 text-[#64715f]">
              La connexion Bluetooth permet le partage entre tablettes lorsque disponible. Une perte de connexion n'affecte pas l'intégrité d'aucun contenu.
            </span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#486718] transition group-hover:bg-[#edf3e7]">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" />
                <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.94 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.94a1.7 1.7 0 0 0-.34-1.88L4.2 7a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.88.34H9A1.7 1.7 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.03A1.7 1.7 0 0 0 20.91 10H21a2 2 0 1 1 0 4h-.09A1.7 1.7 0 0 0 19.4 15Z" />
              </svg>
            </span>
          </summary>
          <p className="mt-4 rounded-xl bg-[#edf3e7] px-4 py-3 text-center text-2xl font-black tracking-widest">{formatCode(status.groupCode ?? "")}</p>
          <p className="mt-2 text-sm font-semibold text-[#64715f]">Appareil : {status.deviceName}</p>
          <button type="button" disabled={saving} onClick={() => void resetPairing()} className="mt-4 text-base font-bold text-[#8a321c] underline disabled:opacity-50">
            Changer de groupe
          </button>
        </details>
      )}
    </section>
  )
}
