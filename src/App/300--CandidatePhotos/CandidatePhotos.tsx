import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { Link } from "react-router-dom"
import { Capacitor } from "@capacitor/core"
import { Camera, CameraDirection, CameraResultType, CameraSource } from "@capacitor/camera"
import { getCandidatePhotos, setCandidateFacePhoto, type SavedCandidatePhoto } from "../../api/candidatePhotos"
import type { RosterCandidate } from "../../api/candidateRoster"
import CandidatePicker from "../CandidatePicker"
import { getPendingCandidatePhotos, queueCandidatePhotos, subscribeToPendingCandidatePhotos, type PendingCandidatePhotos } from "../../offline/candidatePhotoDb"
import { getCachedCandidateRoster } from "../../offline/interviewDb"
import { rememberCandidateFacePhoto } from "../../offline/candidateFacePhotos"
import { syncRecruitment } from "../../offline/syncRecruitment"
import { archiveCandidatePhotos, listArchivedCandidatePhotoBatches } from "../../native/nativeArchive"
import { rememberNearbyFacePhoto } from "../../offline/nearbyPhotoDb"
import { pumpNearbyPhotos } from "../../offline/nearbyPhotoSync"
import { purgeAllCandidatePhotos } from "../../offline/purgeCandidatePhotos"

const PHOTO_LABELS = ["Photo de face", "Photo 2", "Photo 3", "Photo 4"]
const platform = Capacitor.getPlatform()
type ArchivedPhotoBatch = { id: string; urls: string[] }
type SavedPhotoTile = { key: string; photo: string | Blob; serverPhotoId?: number }

export default function CandidatePhotos() {
  const [selectedCandidate, setSelectedCandidate] = useState<RosterCandidate>()
  const [candidateNumber, setCandidateNumber] = useState("")
  const [candidateNumberError, setCandidateNumberError] = useState("")
  const [candidateName, setCandidateName] = useState("")
  const [photoSlots, setPhotoSlots] = useState<(Blob | null)[]>(() => PHOTO_LABELS.map(() => null))
  const [cameraSlot, setCameraSlot] = useState<number | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraError, setCameraError] = useState("")
  const [message, setMessage] = useState("")
  const [pendingUploads, setPendingUploads] = useState<PendingCandidatePhotos[]>([])
  const [gallery, setGallery] = useState<{ candidateId: number; photos: SavedCandidatePhoto[]; error?: boolean }>()
  const [archives, setArchives] = useState<{ candidateId: number; batches: ArchivedPhotoBatch[] }>()
  const [saving, setSaving] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [draggedSlot, setDraggedSlot] = useState<number | null>(null)
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null)
  const [purging, setPurging] = useState(false)
  const [settingFacePhotoId, setSettingFacePhotoId] = useState<number>()
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const candidateNumberInputRef = useRef<HTMLInputElement>(null)
  const pointerDragRef = useRef<{ from: number; to: number; pointerId: number } | null>(null)
  const secretTitleTapsRef = useRef<number[]>([])
  const candidateId = selectedCandidate?.id
  const knownServerPhotos = gallery?.candidateId === candidateId ? gallery?.photos ?? [] : []
  const serverPhotos = online ? knownServerPhotos : []
  const localBatches = archives?.candidateId === candidateId ? archives?.batches ?? [] : []
  const displayedBatches = new Set(serverPhotos.map((photo) => photo.client_submission_id))
  const savedPhotos: SavedPhotoTile[] = serverPhotos.map(({ id, url }) => ({ key: `server-${id}`, photo: url, serverPhotoId: id }))
  for (const batch of localBatches) {
    if (displayedBatches.has(batch.id)) continue
    displayedBatches.add(batch.id)
    batch.urls.forEach((photo, index) => savedPhotos.push({ key: `${batch.id}-${index}`, photo }))
  }
  for (const upload of pendingUploads) {
    if (candidateId === undefined || upload.candidateId !== candidateId || displayedBatches.has(upload.id)) continue
    upload.photos.forEach((photo, index) => savedPhotos.push({ key: `${upload.id}-${index}`, photo }))
  }
  const hasServerPhotos = knownServerPhotos.length > 0 || Boolean(selectedCandidate?.first_photo_url)
  const hasSavedPhotos = savedPhotos.length > 0 || hasServerPhotos
  const loadingGallery = online && candidateId !== undefined && gallery?.candidateId !== candidateId
  const visibleSavedPhotos = savedPhotos.slice(0, PHOTO_LABELS.length)
  const savedPhotoCount = visibleSavedPhotos.length
  const draftPhotoCount = photoSlots.filter((photo, index) => index >= savedPhotoCount && photo !== null).length
  const photoCount = savedPhotoCount + draftPhotoCount
  const nextEmptySlot = PHOTO_LABELS.findIndex((_, index) => !visibleSavedPhotos[index] && !photoSlots[index])
  const photoLabels = PHOTO_LABELS

  const refreshPendingUploads = () => {
    void getPendingCandidatePhotos().then(setPendingUploads).catch(() => undefined)
  }

  useEffect(() => {
    refreshPendingUploads()
    const unsubscribe = subscribeToPendingCandidatePhotos(refreshPendingUploads)
    const updateOnline = () => setOnline(navigator.onLine)
    window.addEventListener("online", updateOnline)
    window.addEventListener("offline", updateOnline)
    return () => {
      unsubscribe()
      window.removeEventListener("online", updateOnline)
      window.removeEventListener("offline", updateOnline)
    }
  }, [])

  useEffect(() => {
    if (candidateId === undefined) return
    let active = true
    void listArchivedCandidatePhotoBatches(candidateId).then((batches) => {
      if (active) setArchives({ candidateId, batches })
    }).catch(() => undefined)
    if (online) {
      void getCandidatePhotos(candidateId).then((photos) => {
        if (active) setGallery({ candidateId, photos })
      }).catch(() => {
        if (active) setGallery((current) => ({
          candidateId,
          photos: current?.candidateId === candidateId ? current.photos : [],
          error: true,
        }))
      })
    }
    return () => { active = false }
  }, [candidateId, online, pendingUploads.length])

  useEffect(() => {
    if (cameraSlot === null) return
    let cancelled = false

    async function startPreview() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) videoRef.current.srcObject = stream
      } catch (error) {
        if (!cancelled) {
          setCameraError(error instanceof DOMException && error.name === "NotAllowedError"
            ? "Autorisez l’accès à la caméra dans les paramètres de l’appareil."
            : "La caméra arrière n’est pas disponible.")
        }
      }
    }
    void startPreview()

    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
    }
  }, [cameraSlot])

  const closeCamera = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    setCameraSlot(null)
    setCameraError("")
    setCameraReady(false)
  }

  const setPhoto = (slot: number, photo: Blob | null) => {
    setPhotoSlots((current) => current.map((value, index) => index === slot ? photo : value))
  }

  const removePhoto = (slot: number) => {
    setPhotoSlots((current) => {
      const photos = current.filter((photo, index): photo is Blob => index >= savedPhotoCount && index !== slot && photo !== null)
      return [
        ...Array<null>(savedPhotoCount).fill(null),
        ...photos,
        ...Array<null>(PHOTO_LABELS.length - savedPhotoCount - photos.length).fill(null),
      ]
    })
  }

  const reorderPhoto = (from: number, to: number) => {
    if (from === to) return
    setPhotoSlots((current) => {
      const photo = current[from]
      if (!photo) return current
      const photos = current.filter((item, index): item is Blob => index >= savedPhotoCount && item !== null)
      const fromOrder = photos.indexOf(photo)
      const target = current[to]
      const targetOrder = target ? photos.indexOf(target) : photos.length
      if (fromOrder < 0 || targetOrder < 0) return current
      photos.splice(fromOrder, 1)
      photos.splice(Math.min(targetOrder, photos.length), 0, photo)
      return [
        ...Array<null>(savedPhotoCount).fill(null),
        ...photos,
        ...Array<null>(PHOTO_LABELS.length - savedPhotoCount - photos.length).fill(null),
      ]
    })
  }

  const movePhotoBy = (slot: number, offset: -1 | 1) => {
    const occupiedSlots = photoSlots
      .map((photo, index) => index >= savedPhotoCount && photo ? index : -1)
      .filter((index) => index >= 0)
    const position = occupiedSlots.indexOf(slot)
    const target = occupiedSlots[position + offset]
    if (target !== undefined) reorderPhoto(slot, target)
  }

  const resetDrag = () => {
    pointerDragRef.current = null
    setDraggedSlot(null)
    setDragOverSlot(null)
  }

  const startPointerDrag = (event: ReactPointerEvent<HTMLButtonElement>, slot: number) => {
    if (event.pointerType === "mouse") return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointerDragRef.current = { from: slot, to: slot, pointerId: event.pointerId }
    setDraggedSlot(slot)
    setDragOverSlot(slot)
  }

  const continuePointerDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = pointerDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    const target = document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-photo-slot]")
    const slot = Number(target?.dataset.photoSlot)
    if (Number.isInteger(slot) && slot >= 0 && slot < PHOTO_LABELS.length) {
      drag.to = slot
      setDragOverSlot(slot)
    }
  }

  const finishPointerDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = pointerDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    reorderPhoto(drag.from, drag.to)
    resetDrag()
  }

  const takePhoto = () => {
    const video = videoRef.current
    if (!video?.videoWidth || cameraSlot === null) return
    const canvas = document.createElement("canvas")
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext("2d")?.drawImage(video, 0, 0)
    canvas.toBlob((blob) => {
      if (!blob) return
      setPhoto(cameraSlot, blob)
      closeCamera()
    }, "image/jpeg", 0.88)
  }

  const addFiles = (files: FileList | null) => {
    const photo = files?.[0]
    const slot = cameraSlot ?? nextEmptySlot
    if (photo?.type.startsWith("image/") && slot >= 0) setPhoto(slot, photo)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  const openCamera = async (slot: number) => {
    if (slot < 0 || capturing || saving || purging || loadingGallery) return
    // On Android the system camera intent ignores CameraDirection.Rear.
    if (platform !== "ios") {
      setCameraSlot(slot)
      return
    }

    setCapturing(true)
    try {
      const image = await Camera.getPhoto({
        source: CameraSource.Camera,
        direction: CameraDirection.Rear,
        resultType: CameraResultType.Uri,
        quality: 88,
        width: 1920,
        correctOrientation: true,
        saveToGallery: false,
      })
      if (!image.webPath) return
      const response = await fetch(image.webPath)
      const blob = await response.blob()
      setPhoto(slot, blob)
    } catch (error) {
      const message = error instanceof Error ? error.message.toLocaleLowerCase() : ""
      if (!message.includes("cancel")) setMessage("La caméra n’a pas pu être ouverte.")
    } finally {
      setCapturing(false)
    }
  }

  const makeSavedPhotoFace = async (photo: SavedPhotoTile) => {
    if (candidateId === undefined || photo.serverPhotoId === undefined || settingFacePhotoId !== undefined) return
    setSettingFacePhotoId(photo.serverPhotoId)
    setMessage("")
    try {
      await setCandidateFacePhoto(candidateId, photo.serverPhotoId)
      setGallery((current) => {
        if (!current || current.candidateId !== candidateId) return current
        const selected = current.photos.find((item) => item.id === photo.serverPhotoId)
        if (!selected) return current
        return {
          ...current,
          photos: [selected, ...current.photos.filter((item) => item.id !== photo.serverPhotoId)],
        }
      })
      if (typeof photo.photo === "string") {
        void fetch(photo.photo)
          .then((response) => response.blob())
          .then(async (blob) => {
            const thumbnail = await rememberCandidateFacePhoto(candidateId, blob)
            if (!thumbnail) return
            await rememberNearbyFacePhoto({
              id: crypto.randomUUID(),
              candidateId,
              candidateNumber: candidateNumber.trim(),
              candidateName: candidateName.trim(),
              createdAt: new Date().toISOString(),
              photo: thumbnail,
            })
            void pumpNearbyPhotos()
          })
          .catch(() => undefined)
      }
      setMessage("La photo de face du candidat a été mise à jour.")
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Impossible de modifier la photo de face.")
    } finally {
      setSettingFacePhotoId(undefined)
    }
  }

  const clearCandidate = () => {
    setSelectedCandidate(undefined)
    setCandidateNumber("")
    setCandidateNumberError("")
    setCandidateName("")
    setGallery(undefined)
    setArchives(undefined)
    setPhotoSlots(PHOTO_LABELS.map(() => null))
    setSettingFacePhotoId(undefined)
    resetDrag()
  }

  const handleSecretPhotoReset = () => {
    if (purging) return
    const now = Date.now()
    const taps = [...secretTitleTapsRef.current.filter((time) => now - time <= 2500), now]
    secretTitleTapsRef.current = taps
    if (taps.length < 6) return
    secretTitleTapsRef.current = []

    const pin = window.prompt("Suppression d’urgence des photos et numéros de candidat\n\nEntrez le NIP pour continuer :")
    if (pin === null) return
    if (pin.trim() !== "13415") {
      setMessage("NIP invalide. Aucune photo n’a été supprimée.")
      return
    }
    if (!window.confirm("Supprimer définitivement toutes les photos, tous les numéros de candidat et les notes liées à ces numéros, sur cette tablette et le serveur? Cette action est irréversible.")) return

    setPurging(true)
    setMessage("Suppression complète des photos en cours…")
    closeCamera()
    void purgeAllCandidatePhotos(pin.trim()).then(({ serverDeleted, candidateNumbersCleared }) => {
      clearCandidate()
      setPendingUploads([])
      if (serverDeleted === null) {
        setMessage("Toutes les photos et tous les numéros de candidat locaux ont été supprimés. Connectez la tablette à Internet et répétez l’opération pour nettoyer le serveur.")
      } else {
        setMessage(`Toutes les traces de photos ont été supprimées (${serverDeleted} fichier${serverDeleted === 1 ? "" : "s"} sur le serveur) et ${candidateNumbersCleared} numéro${candidateNumbersCleared === 1 ? "" : "s"} de candidat ont été effacés.`)
      }
    }).catch((error) => {
      clearCandidate()
      setPendingUploads([])
      setMessage(`Les photos et numéros locaux ont été supprimés, mais le nettoyage du serveur a échoué : ${error instanceof Error ? error.message : "erreur inconnue"}`)
    }).finally(() => setPurging(false))
  }

  const saveAndContinue = async () => {
    if (saving || purging || loadingGallery) return
    setMessage("")
    if (hasSavedPhotos && draftPhotoCount === 0) {
      clearCandidate()
      return
    }
    const number = candidateNumber.trim()
    const name = candidateName.trim()
    if (!number) {
      const warning = "Le numéro du candidat est obligatoire avant d’enregistrer les photos."
      setCandidateNumberError(warning)
      setMessage(warning)
      requestAnimationFrame(() => {
        candidateNumberInputRef.current?.focus()
        candidateNumberInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
      })
      return
    }
    setCandidateNumberError("")
    if (!name) {
      setMessage("Entrez le nom du candidat.")
      return
    }
    const facePhoto = photoSlots[0]
    if (!hasSavedPhotos && !facePhoto) {
      setMessage("Prenez la photo de face dans le premier emplacement.")
      return
    }

    const upload = {
      id: crypto.randomUUID(),
      candidateId,
      assignNumber: !selectedCandidate?.candidate_number,
      candidateNumber: number,
      candidateName: name,
      photos: photoSlots.filter((photo): photo is Blob => photo !== null),
    }
    setSaving(true)
    try {
      const roster = await getCachedCandidateRoster().catch(() => null)
      const assignedTo = roster?.find((candidate) => candidate.candidate_number === number)
      const otherAssignment = assignedTo && (candidateId !== undefined
        ? assignedTo.id !== candidateId
        : `${assignedTo.name} ${assignedTo.surname}`.trim().toLocaleLowerCase() !== name.toLocaleLowerCase())
      const otherPendingAssignment = candidateId !== undefined && pendingUploads.some((pending) =>
        pending.assignNumber && pending.candidateNumber === number
          && pending.candidateId !== undefined && pending.candidateId !== candidateId,
      )
      if (otherAssignment || otherPendingAssignment) {
        setMessage("Ce numéro est déjà utilisé pour un autre candidat.")
        return
      }

      await archiveCandidatePhotos(upload)
      await queueCandidatePhotos({ ...upload, createdAt: new Date().toISOString() })
      if (candidateId !== undefined && !hasSavedPhotos && facePhoto) {
        const thumbnail = await rememberCandidateFacePhoto(candidateId, facePhoto).catch(() => null)
        if (thumbnail) {
          await rememberNearbyFacePhoto({
            id: upload.id,
            candidateId,
            candidateNumber: number,
            candidateName: name,
            createdAt: new Date().toISOString(),
            photo: thumbnail,
          })
          void pumpNearbyPhotos()
        }
      }
    } catch {
      setMessage("Impossible de sauvegarder les photos sur cet appareil.")
      return
    } finally {
      setSaving(false)
    }

    clearCandidate()
    setMessage(upload.assignNumber
      ? "Numéro et photos enregistrés sur cet appareil. Ils seront synchronisés ensemble."
      : "Photos ajoutées sur cet appareil. Elles seront synchronisées dès que possible.")
    if (navigator.onLine) void syncRecruitment().catch(() => undefined)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  return (
    <main aria-busy={purging} className="min-h-screen bg-[#f3f6ef] px-4 py-5 text-[#24351e] sm:px-8 sm:py-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex items-center justify-between gap-4">
          <div>
            <Link to="/" className="mb-2 inline-block text-sm font-bold text-[#5d861b]">← Accueil</Link>
            <h1>
              <button
                type="button"
                onClick={handleSecretPhotoReset}
                className="select-none text-left text-3xl font-black tracking-tight sm:text-4xl"
              >
                Photos des candidats
              </button>
            </h1>
          </div>
          <div className="rounded-full bg-white px-4 py-2 text-sm font-bold shadow-sm">
            {pendingUploads.length} en attente
          </div>
        </header>

        {message && <p className="mb-5 rounded-xl border border-[#cbdcb9] bg-white px-4 py-3 font-semibold" role="status">{message}</p>}
        {pendingUploads.filter((upload) => upload.lastError).map((upload) => (
          <p key={upload.id} role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold">
            {upload.candidateName} · Nº {upload.candidateNumber} · {upload.lastError}
          </p>
        ))}

        <section className="rounded-3xl border border-[#dfe8d8] bg-white p-5 shadow-[0_18px_50px_rgba(43,70,28,0.08)] sm:p-8">
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <CandidatePicker
                online={online}
                selectedName={selectedCandidate ? candidateName : undefined}
                onSelect={(candidate) => {
                  if (candidate.id !== selectedCandidate?.id) {
                    setGallery(undefined)
                    setArchives(undefined)
                    setPhotoSlots(PHOTO_LABELS.map(() => null))
                    resetDrag()
                  }
                  setSelectedCandidate(candidate)
                  const pending = pendingUploads.find((upload) => upload.assignNumber && upload.candidateId === candidate.id)
                  setCandidateNumber(candidate.candidate_number ?? pending?.candidateNumber ?? "")
                  setCandidateNumberError("")
                  setCandidateName(`${candidate.name.trim()} ${candidate.surname.trim()}`)
                }}
                onClear={clearCandidate}
              />
            </div>
            <label className="font-bold">
              Numéro du candidat <span className="text-red-700">(obligatoire)</span>
              <input
                ref={candidateNumberInputRef}
                value={candidateNumber}
                onChange={(event) => {
                  setCandidateNumber(event.target.value)
                  if (event.target.value.trim()) setCandidateNumberError("")
                }}
                readOnly={Boolean(selectedCandidate?.candidate_number)}
                aria-invalid={Boolean(candidateNumberError)}
                aria-describedby={!candidateNumber.trim() && (selectedCandidate || photoCount > 0 || candidateNumberError)
                  ? "candidate-number-warning"
                  : undefined}
                maxLength={20}
                inputMode="numeric"
                autoComplete="off"
                placeholder="Numéro à attribuer avec les photos"
                className={`mt-2 w-full rounded-xl border bg-[#fbfcfa] px-4 py-4 text-lg outline-none ${candidateNumberError
                  ? "border-red-600 ring-4 ring-red-100 focus:border-red-700"
                  : "border-[#d9e3d2] focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/10"}`}
              />
              {!candidateNumber.trim() && (selectedCandidate || photoCount > 0 || candidateNumberError) && (
                <span
                  id="candidate-number-warning"
                  role={candidateNumberError ? "alert" : "status"}
                  className={`mt-2 block rounded-xl px-4 py-3 text-sm font-black ${candidateNumberError
                    ? "border border-red-300 bg-red-50 text-red-800"
                    : "border border-amber-300 bg-amber-50 text-amber-900"}`}
                >
                  {candidateNumberError || "Ce candidat n’a pas encore de numéro. Entrez-en un avant d’enregistrer les photos."}
                </span>
              )}
            </label>
            {!selectedCandidate && (
              <label className="font-bold">
                Nom du candidat
                <input
                  value={candidateName}
                  onChange={(event) => setCandidateName(event.target.value)}
                  autoComplete="off"
                  placeholder="Saisir un nom"
                  className="mt-2 w-full rounded-xl border border-[#d9e3d2] bg-[#fbfcfa] px-4 py-4 text-lg outline-none focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/10"
                />
              </label>
            )}
          </div>

          <div className="mt-8">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-black">Photos</h2>
              <span className="font-bold text-[#64715f]">{photoCount} / {PHOTO_LABELS.length}</span>
            </div>

            {loadingGallery && <p role="status" className="mb-4 text-sm text-[#64715f]">Chargement des photos enregistrées…</p>}
            {online && gallery?.error && <p role="status" className="mb-4 text-sm text-[#64715f]">Impossible de charger les photos enregistrées sur le serveur.</p>}
            {!online && hasServerPhotos && savedPhotos.length === 0 && <p className="mb-4 text-sm text-[#64715f]">Les photos du serveur seront disponibles une fois en ligne.</p>}

            {draftPhotoCount > 1 && (
              <p className="mb-4 rounded-xl bg-[#edf3e7] px-4 py-3 text-sm font-bold text-[#486718]">
                Faites glisser les photos pour les réorganiser. Sur tablette, utilisez « Glisser » ou les flèches.
                {!hasSavedPhotos && " La première photo sera la photo de face du candidat."}
              </p>
            )}

            <div className="grid min-h-44 grid-cols-2 gap-3">
              {photoLabels.map((label, index) => {
                const savedPhoto = visibleSavedPhotos[index]
                const photo = savedPhoto?.photo ?? photoSlots[index]
                const isPrimary = index === 0 && Boolean(photo)
                return (
                  <div
                    key={label}
                    data-photo-slot={index}
                    onDragOver={(event) => {
                      if (draggedSlot === null || index < savedPhotoCount) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = "move"
                      setDragOverSlot(index)
                    }}
                    onDrop={(event) => {
                      if (index < savedPhotoCount) return
                      event.preventDefault()
                      const from = Number(event.dataTransfer.getData("text/photo-slot"))
                      if (Number.isInteger(from)) reorderPhoto(from, index)
                      resetDrag()
                    }}
                    className={`space-y-2 rounded-2xl p-2 transition ${
                      dragOverSlot === index && draggedSlot !== index
                        ? "bg-[#e1edcf] ring-2 ring-[#668f20]"
                        : isPrimary && photo ? "bg-[#edf3e7] ring-2 ring-[#8baa5d]" : ""
                    }`}
                  >
                    <p className={`text-sm font-black ${isPrimary ? "text-[#486718]" : "text-[#64715f]"}`}>
                      {isPrimary ? "Photo de face du candidat" : label}
                    </p>
                    {photo ? (
                      <>
                        <div
                          draggable={!savedPhoto}
                          onDragStart={(event) => {
                            if (savedPhoto) {
                              event.preventDefault()
                              return
                            }
                            event.dataTransfer.effectAllowed = "move"
                            event.dataTransfer.setData("text/photo-slot", String(index))
                            setDraggedSlot(index)
                            setDragOverSlot(index)
                          }}
                          onDragEnd={resetDrag}
                          className={`${savedPhoto ? "" : "cursor-grab active:cursor-grabbing"} ${draggedSlot === index ? "opacity-60" : ""}`}
                        >
                          <PhotoPreview
                            photo={photo}
                            label={isPrimary ? "Photo de face du candidat" : label}
                            onRemove={savedPhoto ? undefined : () => removePhoto(index)}
                          />
                        </div>
                        {index > 0 && savedPhoto?.serverPhotoId !== undefined && (
                          <button
                            type="button"
                            disabled={!online || settingFacePhotoId !== undefined}
                            onClick={() => void makeSavedPhotoFace(savedPhoto)}
                            className="w-full rounded-xl bg-[#486718] px-3 py-3 text-sm font-black text-white disabled:cursor-wait disabled:opacity-50"
                          >
                            {settingFacePhotoId === savedPhoto.serverPhotoId ? "Mise à jour…" : "Utiliser comme photo de face"}
                          </button>
                        )}
                        {!savedPhoto && !hasSavedPhotos && index > 0 && (
                          <button
                            type="button"
                            onClick={() => reorderPhoto(index, 0)}
                            className="w-full rounded-xl bg-[#486718] px-3 py-3 text-sm font-black text-white"
                          >
                            Utiliser comme photo de face
                          </button>
                        )}
                        {!savedPhoto && <div className="grid grid-cols-3 gap-2">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => movePhotoBy(index, -1)}
                            aria-label={`Déplacer ${label} vers la gauche`}
                            className="rounded-xl border border-[#cfdcc5] bg-white px-3 py-2 font-black disabled:opacity-35"
                          >
                            ←
                          </button>
                          <button
                            type="button"
                            onPointerDown={(event) => startPointerDrag(event, index)}
                            onPointerMove={continuePointerDrag}
                            onPointerUp={finishPointerDrag}
                            onPointerCancel={resetDrag}
                            aria-label={`Faire glisser ${label}`}
                            className="touch-none rounded-xl border border-[#cfdcc5] bg-white px-2 py-2 text-xs font-black"
                          >
                            ☰ Glisser
                          </button>
                          <button
                            type="button"
                            disabled={index >= photoCount - 1}
                            onClick={() => movePhotoBy(index, 1)}
                            aria-label={`Déplacer ${label} vers la droite`}
                            className="rounded-xl border border-[#cfdcc5] bg-white px-3 py-2 font-black disabled:opacity-35"
                          >
                            →
                          </button>
                        </div>}
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Prendre la ${label.toLowerCase()}`}
                        disabled={capturing || saving || purging || loadingGallery}
                        onClick={() => void openCamera(index)}
                        className={`grid min-h-44 w-full place-items-center rounded-2xl border-2 border-dashed text-4xl font-semibold transition hover:bg-[#edf3e7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#668f20] disabled:opacity-50 ${index === 0 && !hasSavedPhotos ? "border-[#9ab773] bg-[#edf3e7] text-[#486718]" : "border-[#d9e3d2] bg-[#f8faf6] text-[#64715f]"}`}
                      >
                        <span aria-hidden="true">+</span>
                      </button>
                    )}
                  </div>
                )
              })}
            </div>

            <button
              type="button"
              disabled={nextEmptySlot < 0 || capturing || saving || purging || loadingGallery}
              onClick={() => void openCamera(nextEmptySlot)}
              className="mt-5 w-full rounded-2xl bg-[#5d861b] px-6 py-5 text-xl font-black text-white shadow-[0_14px_35px_rgba(67,101,20,0.28)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              📷 Prendre une photo
            </button>
          </div>
        </section>

        <button type="button" disabled={saving || loadingGallery || purging} onClick={() => void saveAndContinue()} className="mt-6 w-full rounded-2xl bg-[#24351e] px-6 py-5 text-xl font-black text-white shadow-lg disabled:opacity-45">
          {purging ? "Suppression…" : saving ? "Enregistrement…" : "Enregistrer →"}
        </button>
      </div>

      {cameraSlot !== null && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label="Caméra">
          <div className="flex items-center justify-between px-5 py-4">
            <span className="font-bold">{photoLabels[cameraSlot]}</span>
            <button type="button" onClick={closeCamera} className="rounded-full bg-white/15 px-4 py-2 font-bold">Fermer</button>
          </div>
          <div className="relative min-h-0 flex-1 overflow-hidden bg-[#101010]">
            <video ref={videoRef} autoPlay playsInline muted onPlaying={() => setCameraReady(true)} className="h-full w-full object-contain" />
            {cameraError && <div className="absolute inset-0 grid place-items-center p-8 text-center text-lg font-bold">{cameraError}</div>}
          </div>
          <div className="flex items-center justify-center gap-6 px-5 py-5 sm:py-7">
            {cameraError ? (
              <button type="button" onClick={() => fileInputRef.current?.click()} className="rounded-2xl bg-white px-7 py-4 text-lg font-black text-black">
                {platform === "android" ? "Choisir une photo" : "Ouvrir la caméra"}
              </button>
            ) : (
              <button type="button" onClick={takePhoto} disabled={!cameraReady} aria-label="Prendre la photo" className="h-20 w-20 rounded-full border-8 border-white bg-[#d95726] shadow-[0_0_0_3px_rgba(255,255,255,0.35)] disabled:opacity-50" />
            )}
          </div>
        </div>
      )}

      <input ref={fileInputRef} type="file" accept="image/*" capture={platform === "android" ? undefined : "environment"} className="hidden" onChange={(event) => { addFiles(event.target.files); closeCamera() }} />
    </main>
  )
}

function PhotoPreview({ photo, label, onRemove }: { photo: Blob | string; label: string; onRemove?: () => void }) {
  const url = useMemo(() => typeof photo === "string" ? photo : URL.createObjectURL(photo), [photo])
  useEffect(() => {
    if (typeof photo === "string") return
    return () => URL.revokeObjectURL(url)
  }, [photo, url])

  return (
    <div className="relative overflow-hidden rounded-2xl bg-black">
      <img src={url} alt={label} loading={onRemove ? undefined : "lazy"} className="h-44 w-full object-cover" />
      {onRemove && <button type="button" onClick={onRemove} aria-label={`Supprimer la ${label.toLowerCase()}`} className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-full bg-black/70 text-xl font-bold text-white">×</button>}
    </div>
  )
}
