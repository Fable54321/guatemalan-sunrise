import { useEffect, useState } from "react"
import {
  isNearbySyncAvailable,
  onNearbySyncStatus,
  startNearbySync,
  type NearbySyncStatus,
} from "../../native/nearbySync"

export default function NearbyTabletStatus() {
  const [status, setStatus] = useState<NearbySyncStatus>()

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

    void startNearbySync()
      .then((nextStatus) => {
        if (active) setStatus(nextStatus)
      })
      .catch((error) => {
        if (!active) return
        setStatus({
          active: false,
          advertising: false,
          discovering: false,
          starting: false,
          nearbyCount: 0,
          endpoints: [],
          error: error instanceof Error ? error.message : "Partage à proximité indisponible.",
        })
      })

    return () => {
      active = false
      void removeListener?.()
    }
  }, [])

  if (!status) return null

  const label = status.error
    ? "Partage entre tablettes indisponible"
    : status.starting
      ? "Activation du partage entre tablettes…"
      : status.nearbyCount > 0
        ? `${status.nearbyCount} tablette${status.nearbyCount > 1 ? "s" : ""} à proximité`
        : "Recherche des autres tablettes…"

  return (
    <div
      role="status"
      title={status.error}
      className={`mt-4 flex items-center gap-3 rounded-full border px-5 py-3 text-lg font-bold shadow-sm ${
        status.error
          ? "border-amber-200 bg-amber-50 text-amber-900"
          : "border-[#cfdcc5] bg-white text-[#486718]"
      }`}
    >
      <span className={`h-3 w-3 shrink-0 rounded-full ${
        status.error ? "bg-amber-500" : status.nearbyCount > 0 ? "bg-green-500" : "animate-pulse bg-[#7da33b]"
      }`} />
      {label}
    </div>
  )
}
