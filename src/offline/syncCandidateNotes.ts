import { saveCandidateNote } from "../api/candidatePhotos"
import { SignInRequired } from "../api/recruitmentSession"
import { acknowledgeCandidateNote, migrateLegacyCandidateNotes, readPendingCandidateNotes } from "./candidateNoteDb"

const activeNotes = new Map<string, Promise<void>>()

async function syncNote(candidateNumber: string) {
  while (navigator.onLine) {
    const pending = readPendingCandidateNotes()
    if (!Object.hasOwn(pending, candidateNumber)) return
    const note = pending[candidateNumber]
    await saveCandidateNote(candidateNumber, note)
    if (acknowledgeCandidateNote(candidateNumber, note)) return
  }
}

export function syncCandidateNote(candidateNumber: string) {
  const active = activeNotes.get(candidateNumber)
  if (active) return active
  const sync = syncNote(candidateNumber).finally(() => activeNotes.delete(candidateNumber))
  activeNotes.set(candidateNumber, sync)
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
