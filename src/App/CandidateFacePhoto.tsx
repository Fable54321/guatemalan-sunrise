import { useEffect, useState } from "react"
import { getCachedCandidateFacePhoto } from "../offline/interviewDb"
import { subscribeToCandidateFacePhotos } from "../offline/candidateFacePhotos"

export default function CandidateFacePhoto({
  candidateId,
  photoUrl,
  online,
  label = "",
  className,
}: {
  candidateId?: number
  photoUrl?: string | null
  online: boolean
  label?: string
  className: string
}) {
  const [localPhoto, setLocalPhoto] = useState<{ candidateId: number; url: string }>()
  const [failed, setFailed] = useState<string[]>([])
  const [revision, setRevision] = useState(0)
  const localUrl = localPhoto?.candidateId === candidateId ? localPhoto?.url : undefined

  useEffect(() => subscribeToCandidateFacePhotos(() => setRevision((value) => value + 1)), [])

  useEffect(() => {
    if (candidateId === undefined) return
    let active = true
    let url: string | undefined
    void getCachedCandidateFacePhoto(candidateId).then((photo) => {
      if (!active || !photo) return
      url = URL.createObjectURL(photo)
      setLocalPhoto({ candidateId, url })
    }).catch(() => undefined)
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [candidateId, revision])

  const sources = online ? [photoUrl, localUrl] : [localUrl, photoUrl]
  const source = sources.find((url) => url && !failed.includes(url))
  return (
    <div className={`grid place-items-center overflow-hidden bg-[#e8eee3] ${className}`}>
      {source ? (
        <img
          src={source}
          alt={label}
          loading="lazy"
          decoding="async"
          onError={() => setFailed((current) => [...current, source])}
          className="h-full min-h-0 w-full object-cover"
        />
      ) : label ? (
        <span className="px-3 text-center text-sm font-bold text-[#64715f]">Photo non disponible</span>
      ) : (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 text-[#7b8e68]" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="12" cy="8" r="3" />
          <path d="M5 20v-1a7 7 0 0 1 14 0v1" />
        </svg>
      )}
    </div>
  )
}
