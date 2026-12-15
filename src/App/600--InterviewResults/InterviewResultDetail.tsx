import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  getCompletedInterview,
  type CandidateDecision,
  type CompletedInterviewDetail,
  type CompletedInterviewSummary,
} from "../../api/candidateInterviewResults";
import { SignInRequired } from "../../api/recruitmentSession";
import { cacheCompletedInterview } from "../../offline/interviewDb";
import CandidateFacePhoto from "../CandidateFacePhoto";
import { saveCandidateDecisionOffline } from "../../offline/candidateDecisions";
import { subscribeToCandidateDecisions } from "../../offline/candidateDecisionDb";
import { userFacingError } from "../../utils/userFacingError";
import { formatGuatemalaPhone } from "../../utils/phoneNumbers";

function displayValue(value: unknown): string {
  if (value === true) return "Oui";
  if (value === false) return "Non";
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map(displayValue).join(", ");
  if (typeof value === "object")
    return Object.values(value as Record<string, unknown>)
      .map(displayValue)
      .join(", ");
  return String(value);
}

export default function InterviewResultDetail() {
  const { interviewId = "" } = useParams();
  const location = useLocation();
  const summary = (
    location.state as { interview?: CompletedInterviewSummary } | null
  )?.interview;
  const [interview, setInterview] = useState<CompletedInterviewDetail>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [decision, setDecision] = useState<CandidateDecision | null>(null);
  const [notTakenComment, setNotTakenComment] = useState("");
  const [savingDecision, setSavingDecision] = useState(false);
  const [decisionMessage, setDecisionMessage] = useState("");
  const [decisionError, setDecisionError] = useState("");

  useEffect(
    () => subscribeToCandidateDecisions(() => setReload((value) => value + 1)),
    [],
  );

  useEffect(() => {
    let active = true;
    void getCompletedInterview(interviewId)
      .then((result) => {
        if (!active) return;
        setInterview({
          ...result,
          candidateNumber:
            result.candidateNumber || summary?.candidateNumber || "",
          candidateName:
            result.candidateName === "Candidat"
              ? (summary?.candidateName ?? result.candidateName)
              : result.candidateName,
          phoneNumber1: result.phoneNumber1 || summary?.phoneNumber1,
          phoneNumber2: result.phoneNumber2 || summary?.phoneNumber2,
          photoUrl: result.photoUrl || summary?.photoUrl,
        });
        setDecision(result.decision);
        setNotTakenComment(result.notTakenComment);
      })
      .catch((cause) => {
        if (!active) return;
        setError(
          cause instanceof SignInRequired
            ? "Connectez-vous au portail pour consulter cette entrevue."
            : userFacingError(cause, "Impossible de charger cette entrevue.", {
                hideNetworkErrorWhenOffline: true,
              }),
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [interviewId, reload, summary]);

  const groups = useMemo(() => {
    const sections = new Map<string, CompletedInterviewDetail["answers"]>();
    for (const answer of interview?.answers ?? []) {
      const answers = sections.get(answer.section) ?? [];
      answers.push(answer);
      sections.set(answer.section, answers);
    }
    return [...sections.entries()];
  }, [interview]);

  const header = interview ?? summary;
  const isComplete = (header?.sectionCodes.length ?? 0) >= 3;
  const phoneNumbers = [header?.phoneNumber1, header?.phoneNumber2]
    .map(formatGuatemalaPhone)
    .filter((phoneNumber, index, values) =>
      Boolean(phoneNumber) && values.indexOf(phoneNumber) === index,
    );

  const persistDecision = async () => {
    if (!interview?.candidateId || !decision || savingDecision) return;
    if (
      decision === "blacklisted" &&
      interview.decision !== "blacklisted" &&
      !window.confirm(
        `Ajouter ${interview.candidateName} \u00e0 la liste noire? Ce candidat ne devra plus \u00eatre consid\u00e9r\u00e9.`,
      )
    )
      return;

    setSavingDecision(true);
    setDecisionMessage("");
    setDecisionError("");
    try {
      const saved = await saveCandidateDecisionOffline({
        candidateId: interview.candidateId,
        candidateNumber: interview.candidateNumber,
        candidateName: interview.candidateName,
        decision,
        notTakenComment,
      });
      setDecision(saved.decision);
      setNotTakenComment(saved.notTakenComment);
      setInterview((current) =>
        current
          ? {
              ...current,
              decision: saved.decision,
              notTakenComment: saved.notTakenComment,
              decisionUpdatedAt: saved.updatedAt,
            }
          : current,
      );
      await cacheCompletedInterview({
        ...interview,
        decision: saved.decision,
        notTakenComment: saved.notTakenComment,
        decisionUpdatedAt: saved.updatedAt,
      }).catch(() => undefined);
      setDecisionMessage(
        "Décision enregistrée sur cette tablette. Elle sera partagée par Bluetooth et synchronisée automatiquement avec le serveur.",
      );
    } catch (cause) {
      setDecisionError(
        userFacingError(cause, "Impossible d’enregistrer la décision.", {
          hideNetworkErrorWhenOffline: true,
        }),
      );
    } finally {
      setSavingDecision(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#f3f6ef] px-4 py-7 text-[#24351e] sm:px-8 sm:py-10">
      <div className="mx-auto max-w-4xl">
        <Link
          to="/resultats"
          className="text-sm font-black text-[#5d861b]"
        >
          ← Résultats
        </Link>

        {header && (
          <header className="mt-4 flex items-center gap-5 rounded-3xl border border-[#dbe5d4] bg-white p-5 shadow-sm sm:p-7">
            <Link
              to={`/candidate-photos?candidateId=${header.candidateId}`}
              aria-label={`Voir les photos de ${header.candidateName}`}
              className="relative shrink-0 cursor-pointer rounded-2xl"
            >
              <CandidateFacePhoto
                candidateId={header.candidateId}
                photoUrl={header.photoUrl}
                online={navigator.onLine}
                label={`Photo de ${header.candidateName}`}
                className="h-24 w-24 rounded-2xl sm:h-32 sm:w-32"
              />

              <span className="absolute bottom-1 right-1 grid h-8 w-8 place-items-center rounded-full bg-black/60 text-sm text-white">
                ↗
              </span>
            </Link>
            <div className="min-w-0">
              <p className="text-sm font-black uppercase tracking-[0.12em] text-[#668f20]">
                {isComplete
                  ? "Entrevue terminée"
                  : `Résultat du candidat · ${header.sectionCodes.length}/3 sections reçues`}
              </p>
              <h1 className="mt-1 wrap-break-word text-2xl font-black leading-tight sm:text-4xl">
                {header.candidateName}
              </h1>
              <p className="mt-2 font-bold text-[#64715f]">
                {header.candidateNumber
                  ? `Nº ${header.candidateNumber}`
                  : "Numéro non disponible"}
              </p>
              {phoneNumbers.length > 0 ? (
                <div className="mt-2 space-y-1 text-sm font-bold text-[#53634e]">
                  {phoneNumbers.map((phoneNumber, index) => (
                    <p key={phoneNumber}>
                      <span className="text-[#64715f]">
                        Téléphone{phoneNumbers.length > 1 ? ` ${index + 1}` : ""} :{" "}
                      </span>
                      <a
                        href={`tel:${phoneNumber.replace(/\s/g, "")}`}
                        className="text-[#4f7818] underline decoration-[#b9cf9f] underline-offset-2"
                      >
                        {phoneNumber}
                      </a>
                    </p>
                  ))}
                </div>
              ) : (
                <p className="mt-2 text-sm font-bold text-[#64715f]">
                  Pas de numéro disponible
                </p>
              )}
              {header.completedAt && (
                <p className="mt-1 text-sm font-semibold text-[#7b8677]">
                  {new Date(header.completedAt).toLocaleString("fr-CA")}
                </p>
              )}
            </div>
          </header>
        )}

        {!navigator.onLine && (
          <p
            role="status"
            className="mt-4 rounded-xl border border-[#c9d9bc] bg-[#edf3e7] px-4 py-3 font-bold text-[#486718]"
          >
            Mode hors ligne : vous consultez la copie enregistrée sur cette
            tablette.
          </p>
        )}

        {loading ? (
          <p className="mt-6 rounded-2xl bg-white p-8 text-center font-bold">
            Chargement des résultats…
          </p>
        ) : error ? (
          <div className="mt-6 rounded-2xl border border-red-200 bg-white p-6 text-center">
            <p role="alert" className="font-bold text-red-800">
              {error}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError("");
                setReload((value) => value + 1);
              }}
              className="mt-4 rounded-xl bg-[#4f7818] px-5 py-3 text-sm font-black text-white"
            >
              Réessayer
            </button>
          </div>
        ) : interview ? (
          <div className="mt-6 space-y-6">
         
            {isComplete && (
              <section className="rounded-2xl border border-[#cfdcc5] bg-white p-5 shadow-sm sm:p-6">
              <fieldset>
                <legend className="text-xl font-black">
                  {"D\u00e9cision"}
                </legend>
                <p className="mt-1 text-sm font-semibold text-[#64715f]">
                  Choisissez une seule option pour ce candidat.
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  {(
                    [
                      {
                        value: "taken",
                        label: "Retenu",
                        description: "Poursuivre avec ce candidat.",
                        selected: "border-green-500 bg-green-50 text-green-900",
                      },
                      {
                        value: "not_taken",
                        label: "Non retenu",
                        description: "Peut demeurer un bon choix plus tard.",
                        selected: "border-amber-500 bg-amber-50 text-amber-950",
                      },
                      {
                        value: "blacklisted",
                        label: "Liste noire",
                        description: "Ne plus consid\u00e9rer ce candidat.",
                        selected: "border-red-500 bg-red-50 text-red-900",
                      },
                    ] as const
                  ).map((option) => (
                    <label
                      key={option.value}
                      className={`cursor-pointer rounded-xl border-2 p-4 transition ${decision === option.value ? option.selected : "border-[#dbe5d4] hover:border-[#b9cf9f]"}`}
                    >
                      <input
                        type="radio"
                        name="candidate-decision"
                        value={option.value}
                        checked={decision === option.value}
                        onChange={() => {
                          setDecision(option.value);
                          setDecisionMessage("");
                          setDecisionError("");
                        }}
                        className="sr-only"
                      />
                      <span className="block font-black">{option.label}</span>
                      <span className="mt-1 block text-sm font-semibold opacity-80">
                        {option.description}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {decision === "not_taken" && (
                <label className="mt-5 block">
                  <span className="font-black">
                    {"Pourquoi le candidat n\u2019est-il pas retenu?"}
                  </span>
                  <span className="mt-1 block text-sm font-semibold text-[#64715f]">
                    Notez ce qui pourrait en faire un bon choix dans le futur.
                  </span>
                  <textarea
                    value={notTakenComment}
                    onChange={(event) => {
                      setNotTakenComment(event.target.value);
                      setDecisionMessage("");
                      setDecisionError("");
                    }}
                    rows={4}
                    maxLength={5000}
                    placeholder={
                      "Raison, contexte ou conditions \u00e0 reconsid\u00e9rer\u2026"
                    }
                    className="mt-3 w-full resize-y rounded-xl border border-[#d9e3d2] bg-[#fbfcfa] px-4 py-3 leading-6 outline-none focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/10"
                  />
                </label>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  disabled={!decision || savingDecision}
                  onClick={() => void persistDecision()}
                  className="rounded-xl bg-[#4f7818] px-5 py-3 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingDecision
                    ? "Enregistrement\u2026"
                    : "Enregistrer la d\u00e9cision"}
                </button>
                {decisionMessage && (
                  <p role="status" className="font-bold text-green-800">
                    {decisionMessage}
                  </p>
                )}
                {decisionError && (
                  <p role="alert" className="font-bold text-red-800">
                    {decisionError}
                  </p>
                )}
              </div>
              </section>
            )}

            {interview.generalInformationComment && (
              <section className="rounded-2xl border border-[#cfdcc5] bg-[#f8fbf5] p-5 sm:p-6">
                <h2 className="text-lg font-black">Commentaire général</h2>
                <p className="mt-2 whitespace-pre-wrap leading-7 text-[#53634e]">
                  {interview.generalInformationComment}
                </p>
              </section>
            )}

            {groups.map(([section, answers]) => (
              <section key={section}>
                <h2 className="mb-3 text-xl font-black">{section}</h2>
                <div className="space-y-3">
                  {answers.map((answer) => (
                    <article
                      key={answer.id}
                      className="rounded-2xl border border-[#dbe5d4] bg-white p-5 shadow-sm"
                    >
                      <h3 className="font-bold leading-6 text-[#53634e]">
                        {answer.question}
                      </h3>
                      <p className="mt-3 whitespace-pre-wrap text-lg font-black leading-7">
                        {displayValue(answer.value)}
                      </p>
                    </article>
                  ))}
                </div>
              </section>
            ))}

            {groups.length === 0 && !interview.generalInformationComment && (
              <p className="rounded-2xl border border-[#dbe5d4] bg-white p-8 text-center font-bold">
                Aucun résultat détaillé n’est disponible.
              </p>
            )}
          </div>
        ) : null}
      </div>
    </main>
  );
}
