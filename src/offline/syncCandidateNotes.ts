import { saveCandidateNote } from "../api/candidatePhotos"
import { SignInRequired } from "../api/recruitmentSession"
import { acknowledgeCandidateNote, migrateLegacyCandidateNotes, readPendingCandidateNotes } from "./candidateNoteDb"

const activeNotes = new Map<string, Promise<void>>()

async function syncNote(candidateKey: string) {
  while (navigator.onLine) {
    const pending = readPendingCandidateNotes()
    if (!Object.hasOwn(pending, candidateKey)) return
    const note = pending[candidateKey]
    await saveCandidateNote(candidateKey, note)
    if (acknowledgeCandidateNote(candidateKey, note)) return
  }
}

export function syncCandidateNote(candidateKey: string) {
  const active = activeNotes.get(candidateKey)
  if (active) return active
  const sync = syncNote(candidateKey).finally(() => activeNotes.delete(candidateKey))
  activeNotes.set(candidateKey, sync)
  return sync
}

export async function syncPendingCandidateNotes() {
  migrateLegacyCandidateNotes()
  const results = await Promise.allSettled(Object.keys(readPendingCandidateNotes()).map(syncCandidateNote))
  const failed = results.filter((result) => result.status === "rejected")
  const signIn = failed.find((result) => result.reason instanceof SignInRequired)
  if (signIn) throw signIn.reason
  if (failed.length > 0) throw new Error("La synchronisation de certaines notes a échoué.")
}
