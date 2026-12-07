import { useState, type FormEvent } from "react"
import { signInForSync } from "../../api/recruitmentSession"
import { userFacingError } from "../../utils/userFacingError"

export default function RecoverySignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent) {
    event.preventDefault()
    setSubmitting(true)
    setError("")
    try {
      await signInForSync(username.trim(), password)
      setPassword("")
      onSignedIn()
    } catch (cause) {
      setError(userFacingError(cause, "Impossible de se connecter."))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-6 grid gap-3 rounded-2xl border border-[#d9e5d0] bg-white p-5 shadow-sm">
      <h2 className="text-lg font-black">Connexion au portail</h2>
      <p className="text-sm font-semibold text-[#64715f]">
        Connectez-vous avant d’envoyer ou de consulter les archives.
      </p>
      <label className="grid gap-1 text-sm font-bold">
        Nom d’utilisateur
        <input
          required
          autoComplete="username"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          className="rounded-xl border border-[#cbdac0] px-4 py-3 outline-none focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/15"
        />
      </label>
      <label className="grid gap-1 text-sm font-bold">
        Mot de passe
        <input
          required
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="rounded-xl border border-[#cbdac0] px-4 py-3 outline-none focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/15"
        />
      </label>
      {error && <p role="alert" className="font-bold text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={submitting}
        className="rounded-xl bg-[#4f7818] px-5 py-3 font-black text-white disabled:opacity-50"
      >
        {submitting ? "Connexion…" : "Se connecter"}
      </button>
    </form>
  )
}
