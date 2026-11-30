import { Capacitor, registerPlugin } from "@capacitor/core"

const apiBaseUrl = (import.meta.env.VITE_API_URL || "http://localhost:3000").replace(/\/$/, "")
const recruitmentSession = registerPlugin<{ persistCookies(): Promise<void> }>("RecruitmentSession")

async function persistSessionCookies() {
  if (Capacitor.getPlatform() === "android") {
    await recruitmentSession.persistCookies().catch(() => undefined)
  }
}

export class SignInRequired extends Error {
  constructor() {
    super("Connectez-vous pour synchroniser les données.")
    this.name = "SignInRequired"
  }
}

function sessionRequest(path: string, init?: RequestInit) {
  return fetch(`${apiBaseUrl}${path}`, { ...init, credentials: "include" })
}

let refresh: Promise<boolean> | undefined
let sessionVersion = 0

function refreshSession() {
  refresh ??= sessionRequest("/auth/refresh", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
  }).then(async (response) => {
    if (response.status === 401 || response.status === 403) return false
    if (!response.ok) throw new Error("Impossible de renouveler la session.")
    await persistSessionCookies()
    sessionVersion += 1
    return true
  }).finally(() => {
    refresh = undefined
  })

  return refresh
}

export async function recruitmentRequest(path: string, init?: RequestInit) {
  const version = sessionVersion
  const response = await sessionRequest(path, init)
  if (response.status !== 401) return response
  if (version === sessionVersion && !await refreshSession()) throw new SignInRequired()

  const retry = await sessionRequest(path, init)
  if (retry.status === 401) throw new SignInRequired()
  return retry
}

export async function signInForSync(username: string, password: string) {
  const response = await sessionRequest("/auth/login", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  })

  if (response.status === 401) throw new Error("Nom d’utilisateur ou mot de passe incorrect.")
  if (!response.ok) throw new Error("Impossible de se connecter au portail.")

  sessionVersion += 1
  await persistSessionCookies()
  const session = await recruitmentRequest("/auth/me", { signal: AbortSignal.timeout(15000) })
  if (!session.ok) throw new Error("Impossible de vérifier la session.")
}
