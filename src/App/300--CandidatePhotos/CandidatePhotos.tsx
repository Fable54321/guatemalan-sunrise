import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { Capacitor } from "@capacitor/core"
import { Camera, CameraDirection, CameraResultType, CameraSource } from "@capacitor/camera"
import { getCandidatePhotos, updateCandidateNumber, type SavedCandidatePhoto } from "../../api/candidatePhotos"
import { ApiError } from "../../api/candidateInterviews"
import { candidateFullName, type RosterCandidate } from "../../api/candidateRoster"
import CandidatePicker from "../CandidatePicker"
import { getPendingCandidatePhotos, queueCandidatePhotos, subscribeToPendingCandidatePhotos, updatePendingCandidatePhotoNumber, type PendingCandidatePhotos } from "../../offline/candidatePhotoDb"
import { getCachedCandidateRoster, updateCachedCandidateNumber } from "../../offline/interviewDb"
import { rememberCandidateFacePhoto } from "../../offline/candidateFacePhotos"
import { listPendingCandidateFacePhotoSelections, queueCandidateFacePhotoSelection } from "../../offline/candidateFacePhotoSelectionDb"
import { archiveCandidatePhotos, listArchivedCandidatePhotoBatches } from "../../native/nativeArchive"
import { rememberNearbyFacePhoto } from "../../offline/nearbyPhotoDb"
import { pumpNearbyPhotos } from "../../offline/nearbyPhotoSync"
import { purgeAllTabletWork } from "../../offline/purgeCandidatePhotos"
import { userFacingError } from "../../utils/userFacingError"
import { queueCandidateNumberChange, removePendingCandidateNumberChange } from "../../offline/candidateNumberDb"
import { moveCandidateNotes } from "../../offline/candidateNoteDb"

const PHOTO_LABELS = ["Photo de face", "Photo 2", "Photo 3", "Photo 4"]
const platform = Capacitor.getPlatform()
type ArchivedPhotoBatch = { id: string; urls: string[] }
type SavedPhotoTile = {
  key: string
  photo: string | Blob
  serverPhotoId?: number
  pendingUploadId?: string
  pendingPhotoIndex?: number
}
type DisplayPhotoTile =
  | { kind: "saved"; key: string; photo: string | Blob; saved: SavedPhotoTile }
  | { kind: "draft"; key: string; photo: Blob; slot: number }

export default function CandidatePhotos() {
  const [searchParams] = useSearchParams()
  const requestedCandidateId = searchParams.get("candidateId")
  const selectionRequestRef = useRef(0)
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
  const [purging, setPurging] = useState(false)
  const [settingFacePhotoId, setSettingFacePhotoId] = useState<number>()
  const [draftFacePhoto, setDraftFacePhoto] = useState<Blob>()
  const [localFacePhotoKey, setLocalFacePhotoKey] = useState<string>()
  const [isDraggingPhotos, setIsDraggingPhotos] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const candidateNumberInputRef = useRef<HTMLInputElement>(null)
  const secretTitleTapsRef = useRef<number[]>([])
  const candidateId = selectedCandidate?.id
  const knownServerPhotos = gallery?.candidateId === candidateId ? gallery?.photos ?? [] : []
  const pendingFacePhotoId = candidateId === undefined
    ? undefined
    : listPendingCandidateFacePhotoSelections().find((selection) => selection.candidateId === candidateId)?.photoId
  const pendingFacePhoto = knownServerPhotos.find((photo) => photo.id === pendingFacePhotoId)
  const serverPhotos = pendingFacePhoto
    ? [pendingFacePhoto, ...knownServerPhotos.filter((photo) => photo.id !== pendingFacePhoto.id)]
    : knownServerPhotos
  const localBatches = archives?.candidateId === candidateId ? archives?.batches ?? [] : []
  const displayedBatches = new Set(serverPhotos.map((photo) => photo.client_submission_id))
  const savedPhotos: SavedPhotoTile[] = serverPhotos.map(({ id, url }) => ({ key: `server-${id}`, photo: url, serverPhotoId: id }))
  for (const batch of localBatches) {
    if (displayedBatches.has(batch.id)) continue
    displayedBatches.add(batch.id)
    const pendingUpload = pendingUploads.find((upload) => upload.id === batch.id)
    const batchPhotos: Array<string | Blob> = pendingUpload?.photos ?? batch.urls
    batchPhotos.forEach((photo, index) => savedPhotos.push({
      key: `${batch.id}-${index}`,
      photo,
      pendingUploadId: pendingUpload?.id,
      pendingPhotoIndex: pendingUpload ? index : undefined,
    }))
  }
  for (const upload of pendingUploads) {
    if (candidateId === undefined || upload.candidateId !== candidateId || displayedBatches.has(upload.id)) continue
    upload.photos.forEach((photo, index) => savedPhotos.push({
      key: `${upload.id}-${index}`,
      photo,
      pendingUploadId: upload.id,
      pendingPhotoIndex: index,
    }))
  }
  const hasServerPhotos = knownServerPhotos.length > 0 || Boolean(selectedCandidate?.first_photo_url)
  const hasSavedPhotos = savedPhotos.length > 0 || hasServerPhotos
  const loadingGallery = online && candidateId !== undefined && gallery?.candidateId !== candidateId
  const selectedLocalFacePhoto = savedPhotos.find((photo) => photo.key === localFacePhotoKey)
  const orderedSavedPhotos = selectedLocalFacePhoto
    ? [selectedLocalFacePhoto, ...savedPhotos.filter((photo) => photo !== selectedLocalFacePhoto)]
    : savedPhotos
  const visibleSavedPhotos = orderedSavedPhotos.slice(0, PHOTO_LABELS.length)
  const savedPhotoCount = visibleSavedPhotos.length
  const draftPhotoCount = photoSlots.filter((photo, index) => index >= savedPhotoCount && photo !== null).length
  const photoCount = savedPhotoCount + draftPhotoCount
  const nextEmptySlot = PHOTO_LABELS.findIndex((_, index) => !visibleSavedPhotos[index] && !photoSlots[index])
  const photoLabels = PHOTO_LABELS
  const draftTiles: DisplayPhotoTile[] = photoSlots.flatMap((photo, slot) => photo
    ? [{ kind: "draft" as const, key: `draft-${slot}`, photo, slot }]
    : [])
  const savedTiles: DisplayPhotoTile[] = visibleSavedPhotos.map((saved) => ({
    kind: "saved",
    key: saved.key,
    photo: saved.photo,
    saved,
  }))
  const selectedDraftTile = draftFacePhoto
    ? draftTiles.find((tile) => tile.photo === draftFacePhoto)
    : undefined
  const displayedPhotoTiles = selectedDraftTile
    ? [selectedDraftTile, ...savedTiles, ...draftTiles.filter((tile) => tile !== selectedDraftTile)].slice(0, PHOTO_LABELS.length)
    : [...savedTiles, ...draftTiles].slice(0, PHOTO_LABELS.length)

  const selectCandidate = useCallback((
    candidate: RosterCandidate,
    uploads: PendingCandidatePhotos[],
    resetPhotos: boolean,
  ) => {
    if (resetPhotos) {
      setGallery(undefined)
      setArchives(undefined)
      setPhotoSlots(PHOTO_LABELS.map(() => null))
      setDraftFacePhoto(undefined)
      setLocalFacePhotoKey(undefined)
    }
    setSelectedCandidate(candidate)
    const pending = uploads.find((upload) => upload.assignNumber && upload.candidateId === candidate.id)
    setCandidateNumber(candidate.candidate_number ?? pending?.candidateNumber ?? "")
    setCandidateNumberError("")
    setCandidateName(candidateFullName(candidate))
  }, [])

  useEffect(() => {
    if (!requestedCandidateId) return
    const request = ++selectionRequestRef.current
    let active = true

    const loadCandidate = async () => {
      try {
        const [roster, uploads] = await Promise.all([
          getCachedCandidateRoster(),
          getPendingCandidatePhotos().catch(() => [] as PendingCandidatePhotos[]),
        ])
        if (!active || selectionRequestRef.current !== request) return
        const candidate = roster?.find((item) => String(item.id) === requestedCandidateId)
        if (!candidate) {
          setMessage("Ce candidat est introuvable dans la liste enregistrée sur cette tablette.")
          return
        }
        selectCandidate(candidate, uploads, true)
      } catch {
        if (active && selectionRequestRef.current === request) {
          setMessage("Impossible de charger le candidat.")
        }
      }
    }

    void loadCandidate()
    return () => { active = false }
  }, [requestedCandidateId, selectCandidate])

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
    if (photoSlots[slot] === draftFacePhoto) setDraftFacePhoto(undefined)
    setPhotoSlots((current) => {
      const photos = current.filter((photo, index): photo is Blob => index >= savedPhotoCount && index !== slot && photo !== null)
      return [
        ...Array<null>(savedPhotoCount).fill(null),
        ...photos,
        ...Array<null>(PHOTO_LABELS.length - savedPhotoCount - photos.length).fill(null),
      ]
    })
  }

  const makeDraftPhotoFace = (slot: number) => {
    const selectedPhoto = photoSlots[slot]
    if (!selectedPhoto) return
    setDraftFacePhoto(selectedPhoto)
    setPhotoSlots((current) => {
      const photo = current[slot]
      if (!photo) return current
      const photos = current.filter((item, index): item is Blob => index >= savedPhotoCount && item !== null && index !== slot)
      photos.unshift(photo)
      return [
        ...Array<null>(savedPhotoCount).fill(null),
        ...photos,
        ...Array<null>(PHOTO_LABELS.length - savedPhotoCount - photos.length).fill(null),
      ]
    })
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

  const addFiles = (files: FileList | readonly File[] | null) => {
    const selectedFiles = Array.from(files ?? [])
    const photos = selectedFiles.filter((file) => file.type.startsWith("image/"))

    if (photos.length === 0) {
      if (selectedFiles.length > 0) setMessage("Choisissez uniquement des fichiers image.")
      if (fileInputRef.current) fileInputRef.current.value = ""
      return
    }

    if (cameraSlot !== null) {
      setPhoto(cameraSlot, photos[0])
    } else {
      const availableSlots = PHOTO_LABELS
        .map((_, index) => index)
        .filter((index) => !visibleSavedPhotos[index] && !photoSlots[index])
      const photosToAdd = photos.slice(0, availableSlots.length)

      setPhotoSlots((current) => {
        const next = [...current]
        photosToAdd.forEach((photo, index) => {
          next[availableSlots[index]] = photo
        })
        return next
      })

      if (availableSlots.length === 0) {
        setMessage("Les quatre emplacements photo sont déjà remplis.")
      } else if (photos.length > photosToAdd.length) {
        setMessage(`Seulement ${photosToAdd.length} photo${photosToAdd.length === 1 ? "" : "s"} ajoutée${photosToAdd.length === 1 ? "" : "s"} : la limite est de quatre photos.`)
      }
    }

    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  const handlePhotoDrag = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return
    event.preventDefault()
    event.dataTransfer.dropEffect = nextEmptySlot >= 0 ? "copy" : "none"
    setIsDraggingPhotos(true)
  }

  const handlePhotoDragLeave = (event: DragEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return
    setIsDraggingPhotos(false)
  }

  const handlePhotoDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDraggingPhotos(false)
    addFiles(event.dataTransfer.files)
  }

  const openCamera = async (slot: number) => {
    if (slot < 0 || capturing || saving || purging || loadingGallery) return
    // On Android the system camera intent ignores CameraDirection.Rear.
    if (platform !== "ios") {
      setCameraReady(false)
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
      queueCandidateFacePhotoSelection(candidateId, photo.serverPhotoId)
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
      setMessage("La photo de face a été mise à jour sur cette tablette. Elle sera synchronisée automatiquement avec le serveur.")
    } catch (error) {
      setMessage(userFacingError(error, "Impossible de modifier la photo de face."))
    } finally {
      setSettingFacePhotoId(undefined)
    }
  }

  const makePendingPhotoFace = async (photo: SavedPhotoTile) => {
    if (candidateId === undefined || !photo.pendingUploadId || photo.pendingPhotoIndex === undefined) return
    const upload = pendingUploads.find((item) => item.id === photo.pendingUploadId)
    const selectedPhoto = upload?.photos[photo.pendingPhotoIndex]
    if (!upload || !selectedPhoto) return
    setMessage("")
    try {
      const updatedUpload = {
        ...upload,
        photos: [selectedPhoto, ...upload.photos.filter((_, index) => index !== photo.pendingPhotoIndex)],
        makePrimary: true,
        updatedAt: new Date().toISOString(),
      }
      await queueCandidatePhotos(updatedUpload)
      await archiveCandidatePhotos(updatedUpload)
      setLocalFacePhotoKey(`${upload.id}-0`)
      const thumbnail = await rememberCandidateFacePhoto(candidateId, selectedPhoto).catch(() => null)
      if (thumbnail) {
        await rememberNearbyFacePhoto({
          id: crypto.randomUUID(),
          candidateId,
          candidateNumber: candidateNumber.trim(),
          candidateName: candidateName.trim(),
          createdAt: new Date().toISOString(),
          photo: thumbnail,
        })
        void pumpNearbyPhotos()
      }
      setMessage("La photo de face a été mise à jour sur cette tablette. Elle sera synchronisée automatiquement avec le serveur.")
    } catch {
      setMessage("Impossible de modifier la photo de face.")
    }
  }

  const clearCandidate = () => {
    selectionRequestRef.current += 1
    setSelectedCandidate(undefined)
    setCandidateNumber("")
    setCandidateNumberError("")
    setCandidateName("")
    setGallery(undefined)
    setArchives(undefined)
    setPhotoSlots(PHOTO_LABELS.map(() => null))
    setSettingFacePhotoId(undefined)
    setDraftFacePhoto(undefined)
    setLocalFacePhotoKey(undefined)
  }

  const handleSecretPhotoReset = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (purging) return
    const now = event.timeStamp
    const taps = [...secretTitleTapsRef.current.filter((time) => now - time <= 2500), now]
    secretTitleTapsRef.current = taps
    if (taps.length < 6) return
    secretTitleTapsRef.current = []

    const pin = window.prompt("Réinitialisation d’urgence de la tablette\n\nEntrez le NIP pour continuer :")
    if (pin === null) return
    if (pin.trim() !== "13415") {
      setMessage("NIP invalide. Aucune donnée n’a été supprimée.")
      return
    }
    if (!window.confirm("Effacer définitivement de cette tablette toutes les entrevues, photos, brouillons, résultats, décisions, notes et numéros attribués localement? Les noms des candidats seront conservés. Cette action est irréversible.")) return

    setPurging(true)
    setMessage("Réinitialisation complète de la tablette en cours…")
    closeCamera()
    void purgeAllTabletWork(pin.trim()).then(() => {
      clearCandidate()
      setPendingUploads([])
      window.alert("Toutes les données de travail locales ont été effacées de cette tablette.")
      window.location.replace("/")
    }).catch((error) => {
      clearCandidate()
      setPendingUploads([])
      setMessage(userFacingError(error, "La réinitialisation locale n’a pas pu être terminée."))
    }).finally(() => setPurging(false))
  }

  const saveAndContinue = async () => {
    if (saving || purging || loadingGallery) return
    setMessage("")
    const number = candidateNumber.trim()
    const name = candidateName.trim()
    const previousNumber = selectedCandidate?.candidate_number?.trim() ?? ""
    const numberChanged = candidateId !== undefined && number !== previousNumber
    if (hasSavedPhotos && draftPhotoCount === 0 && !numberChanged) {
      clearCandidate()
      return
    }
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
    if (!hasSavedPhotos && !facePhoto && !(numberChanged && draftPhotoCount === 0)) {
      setMessage("Prenez la photo de face dans le premier emplacement.")
      return
    }

    const upload = {
      id: crypto.randomUUID(),
      candidateId,
      assignNumber: numberChanged || !selectedCandidate?.candidate_number,
      candidateNumber: number,
      candidateName: name,
      photos: photoSlots.filter((photo): photo is Blob => photo !== null),
      makePrimary: Boolean(draftFacePhoto),
    }
    setSaving(true)
    try {
      const createdAt = new Date().toISOString()
      if (numberChanged && candidateId !== undefined) {
        queueCandidateNumberChange({
          candidateId,
          candidateNumber: number,
          previousCandidateNumber: previousNumber,
          updatedAt: createdAt,
        })
        let numberWasAccepted = !online
        if (online) {
          try {
            await updateCandidateNumber(candidateId, number)
            removePendingCandidateNumberChange(candidateId, createdAt)
            numberWasAccepted = true
          } catch (error) {
            if (error instanceof ApiError && [400, 404, 409].includes(error.status)) {
              removePendingCandidateNumberChange(candidateId, createdAt)
            }
            if (error instanceof ApiError && error.status === 409 && upload.photos.length > 0) {
              setCandidateNumberError(error.message)
              setMessage(`${error.message} Les photos seront tout de même enregistrées pour le candidat sélectionné.`)
            } else {
              throw error
            }
          }
        }
        if (numberWasAccepted) {
          await Promise.all([
            updateCachedCandidateNumber(candidateId, number),
            updatePendingCandidatePhotoNumber(candidateId, number),
          ])
          moveCandidateNotes(previousNumber, number, candidateId)
          if (!online) {
            setMessage("Le nouveau numéro est enregistré sur cette tablette et sera synchronisé automatiquement.")
          }
          setSelectedCandidate((current) => current?.id === candidateId
            ? { ...current, candidate_number: number }
            : current)
        }
      }

      if (upload.photos.length > 0) {
        await archiveCandidatePhotos(upload)
        await queueCandidatePhotos({ ...upload, createdAt, updatedAt: createdAt })
        const selectedFacePhoto = draftFacePhoto ?? (!hasSavedPhotos ? facePhoto : null)
        if (candidateId !== undefined && selectedFacePhoto) {
          const thumbnail = await rememberCandidateFacePhoto(candidateId, selectedFacePhoto).catch(() => null)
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
      }
    } catch (error) {
      setMessage(userFacingError(error, "Impossible d’enregistrer les modifications du candidat."))
      return
    } finally {
      setSaving(false)
    }

    clearCandidate()
    setMessage(upload.assignNumber
      ? "Numéro et photos enregistrés sur cet appareil. Ils seront synchronisés ensemble."
      : "Photos ajoutées sur cet appareil. Elles seront synchronisées dès que possible.")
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
        {pendingUploads.filter((upload) => upload.lastError).map((upload) => {
          const uploadError = userFacingError(
            upload.lastError,
            "La synchronisation des photos a échoué.",
            { hideNetworkErrorWhenOffline: true },
          )
          return uploadError ? (
            <p key={upload.id} role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold">
              {upload.candidateName} · Nº {upload.candidateNumber} · {uploadError}
            </p>
          ) : null
        })}

        <section className="rounded-3xl border border-[#dfe8d8] bg-white p-5 shadow-[0_18px_50px_rgba(43,70,28,0.08)] sm:p-8">
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <CandidatePicker
                online={online}
                selectedName={selectedCandidate ? candidateName : undefined}
                onSelect={(candidate) => {
                  selectionRequestRef.current += 1
                  selectCandidate(candidate, pendingUploads, candidate.id !== selectedCandidate?.id)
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

            <div
              onDragEnter={handlePhotoDrag}
              onDragOver={handlePhotoDrag}
              onDragLeave={handlePhotoDragLeave}
              onDrop={handlePhotoDrop}
              className={`relative rounded-3xl border-2 border-dashed p-2 transition sm:p-3 ${isDraggingPhotos
                ? "border-[#5d861b] bg-[#edf5e5] ring-4 ring-[#668f20]/15"
                : "border-transparent"}`}
            >
              <p className={`mb-2 text-center text-sm font-black transition ${isDraggingPhotos ? "text-[#416414]" : "text-[#64715f]"}`}>
                {isDraggingPhotos ? "Déposez les photos ici" : "Sur un ordinateur, glissez-déposez vos photos ici"}
              </p>
              <div className="grid min-h-44 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {photoLabels.map((label, index) => {
                const tile = displayedPhotoTiles[index]
                const savedPhoto = tile?.kind === "saved" ? tile.saved : undefined
                const draftSlot = tile?.kind === "draft" ? tile.slot : undefined
                const photo = tile?.photo
                const isPrimary = index === 0 && Boolean(photo)
                return (
                  <div
                    key={tile?.key ?? label}
                    className={`space-y-2 rounded-2xl p-2 transition ${isPrimary && photo ? "bg-[#edf3e7] ring-2 ring-[#8baa5d]" : ""}`}
                  >
                    <p className={`text-sm font-black ${isPrimary ? "text-[#486718]" : "text-[#64715f]"}`}>
                      {isPrimary ? "Photo de face du candidat" : label}
                    </p>
                    {photo ? (
                      <>
                        <div>
                          <PhotoPreview
                            photo={photo}
                            label={isPrimary ? "Photo de face du candidat" : label}
                            onRemove={draftSlot === undefined ? undefined : () => removePhoto(draftSlot)}
                          />
                        </div>
                        {savedPhoto?.serverPhotoId !== undefined && (
                          <button
                            type="button"
                            disabled={settingFacePhotoId !== undefined}
                            onClick={() => void makeSavedPhotoFace(savedPhoto)}
                            className="w-full rounded-xl bg-[#486718] px-3 py-3 text-sm font-black text-white disabled:cursor-wait disabled:opacity-50"
                          >
                            {settingFacePhotoId === savedPhoto.serverPhotoId ? "Mise à jour…" : "Utiliser comme photo de face"}
                          </button>
                        )}
                        {savedPhoto?.serverPhotoId === undefined && savedPhoto?.pendingUploadId && (
                          <button
                            type="button"
                            onClick={() => void makePendingPhotoFace(savedPhoto)}
                            className="w-full rounded-xl bg-[#486718] px-3 py-3 text-sm font-black text-white"
                          >
                            Utiliser comme photo de face
                          </button>
                        )}
                        {draftSlot !== undefined && (
                          <button
                            type="button"
                            onClick={() => makeDraftPhotoFace(draftSlot)}
                            className="w-full rounded-xl bg-[#486718] px-3 py-3 text-sm font-black text-white"
                          >
                            Utiliser comme photo de face
                          </button>
                        )}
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
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                disabled={nextEmptySlot < 0 || capturing || saving || purging || loadingGallery}
                onClick={() => void openCamera(nextEmptySlot)}
                className="w-full rounded-2xl bg-[#5d861b] px-6 py-5 text-xl font-black text-white shadow-[0_14px_35px_rgba(67,101,20,0.28)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                📷 Prendre une photo
              </button>
              <button
                type="button"
                disabled={nextEmptySlot < 0 || capturing || saving || purging || loadingGallery}
                onClick={() => fileInputRef.current?.click()}
                className="w-full rounded-2xl border-2 border-[#5d861b] bg-white px-6 py-5 text-xl font-black text-[#4f7818] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Choisir des photos
              </button>
            </div>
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

      <input ref={fileInputRef} type="file" accept="image/*" multiple capture={platform === "android" ? undefined : "environment"} className="hidden" onChange={(event) => { addFiles(event.target.files); closeCamera() }} />
    </main>
  )
}

function PhotoPreview({
  photo,
  label,
  onRemove,
}: {
  photo: Blob | string
  label: string
  onRemove?: () => void
}) {
  const [expanded, setExpanded] = useState(false)

  const url = useMemo(
    () => typeof photo === "string"
      ? photo
      : URL.createObjectURL(photo),
    [photo]
  )

  useEffect(() => {
    if (typeof photo === "string") return
    return () => URL.revokeObjectURL(url)
  }, [photo, url])

  useEffect(() => {
    if (!expanded) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false)
    }

    window.addEventListener("keydown", handleKeyDown)

    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [expanded])

  return (
    <>
      <div className="relative overflow-hidden rounded-2xl bg-black">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label={`Agrandir ${label.toLowerCase()}`}
          className="relative block w-full cursor-zoom-in"
        >
          <img
            src={url}
            alt={label}
            loading={onRemove ? undefined : "lazy"}
            className="h-44 w-full object-cover object-center"
          />

          <span className="absolute bottom-2 right-2 grid h-9 w-9 place-items-center rounded-full bg-black/60 text-white">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M8 3H5a2 2 0 0 0-2 2v3" />
              <path d="M16 3h3a2 2 0 0 1 2 2v3" />
              <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
              <path d="M3 16v3a2 2 0 0 0 2 2h3" />
            </svg>
          </span>
        </button>

        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Supprimer la ${label.toLowerCase()}`}
            className="absolute right-2 top-2 grid h-10 w-10 place-items-center rounded-full bg-black/70 text-xl font-bold text-white"
          >
            ×
          </button>
        )}
      </div>

      {expanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={label}
          onClick={() => setExpanded(false)}
          className="fixed inset-0 z-100 flex flex-col bg-black/95 text-white"
        >
          <div
            className="flex shrink-0 items-center justify-between gap-4 px-5 py-4"
            onClick={(event) => event.stopPropagation()}
          >
            <span className="text-lg font-bold">
              {label}
            </span>

            <button
              type="button"
              autoFocus
              onClick={() => setExpanded(false)}
              className="rounded-full bg-white/15 px-5 py-3 font-bold"
            >
              Fermer ×
            </button>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
            <img
              src={url}
              alt={label}
              onClick={(event) => event.stopPropagation()}
              className="h-full w-full object-contain"
            />
          </div>
        </div>
      )}
    </>
  )
}
