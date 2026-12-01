import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core"

export type NearbyEndpoint = {
  id: string
  name: string
}

export type NearbySyncStatus = {
  active: boolean
  advertising: boolean
  discovering: boolean
  starting: boolean
  nearbyCount: number
  endpoints: NearbyEndpoint[]
  error?: string
}

type NearbySyncPlugin = {
  start(): Promise<NearbySyncStatus>
  stop(): Promise<NearbySyncStatus>
  getStatus(): Promise<NearbySyncStatus>
  addListener(
    eventName: "statusChanged",
    listener: (status: NearbySyncStatus) => void,
  ): Promise<PluginListenerHandle>
}

const nearbySync = registerPlugin<NearbySyncPlugin>("NearbySync")

export const isNearbySyncAvailable = () => Capacitor.getPlatform() === "android"
export const startNearbySync = () => nearbySync.start()
export const getNearbySyncStatus = () => nearbySync.getStatus()
export const onNearbySyncStatus = (listener: (status: NearbySyncStatus) => void) =>
  nearbySync.addListener("statusChanged", listener)
