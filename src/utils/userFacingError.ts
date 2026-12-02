const NETWORK_ERROR = /failed to fetch|fetch failed|network\s*error|network request failed|load failed|internet disconnected|connection (?:failed|refused|reset)|timeout|timed out|err_(?:network|internet|connection)/i
const FRENCH_ERROR = /impossible|erreur|échec|invalide|introuvable|connexion|serveur|entrevue|synchronisation|tablette|données|autorisez|ajoutez|sélectionnez|numéro|déjà|requis|requise|aucune|veuillez|réessayez/i

export function isNetworkError(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  return error instanceof TypeError || NETWORK_ERROR.test(message)
}

export function userFacingError(
  error: unknown,
  fallback: string,
  options: { hideNetworkErrorWhenOffline?: boolean } = {},
) {
  if (options.hideNetworkErrorWhenOffline && !navigator.onLine && isNetworkError(error)) return ""
  const message = error instanceof Error ? error.message.trim() : typeof error === "string" ? error.trim() : ""
  if (isNetworkError(error)) return "Impossible de joindre le serveur. Vérifiez la connexion Internet et réessayez."
  if (message && FRENCH_ERROR.test(message)) return message
  return fallback
}
