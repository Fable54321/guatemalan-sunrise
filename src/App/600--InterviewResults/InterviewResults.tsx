import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  getCompletedInterview,
  getCompletedInterviews,
  getIncompleteInterviews,
  overallInterviewScore,
  type CompletedInterviewSummary,
} from "../../api/candidateInterviewResults";
import { SignInRequired } from "../../api/recruitmentSession";
import { getCachedCandidateRoster } from "../../offline/interviewDb";
import {
  candidateFullName,
  candidateIsTaken,
  getCandidateResultsRoster,
  type RosterCandidate,
} from "../../api/candidateRoster";
import CandidateFacePhoto from "../CandidateFacePhoto";
import { preloadCandidateFacePhotos } from "../../offline/candidateFacePhotoCache";
import { subscribeToNearbyInterviews } from "../../offline/nearbyInterviewDb";
import { subscribeToCandidateDecisions } from "../../offline/candidateDecisionDb";
import { userFacingError } from "../../utils/userFacingError";
import {
  getPendingCandidatePhotos,
  subscribeToPendingCandidatePhotos,
} from "../../offline/candidatePhotoDb";

import { listArchivedCandidatePhotoBatches } from "../../native/nativeArchive";
const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();

type ScoredInterviewSummary = CompletedInterviewSummary & {
  overallScore?: number | null;
};

type ResultsSort = "grade" | "date";

const MINIMUM_VISIBLE_SCORE = 60;

const hasVisibleScore = (score: number | null | undefined) =>
  score == null || score >= MINIMUM_VISIBLE_SCORE;

const interviewTimestamp = (completedAt?: string) => {
  const timestamp = Date.parse(completedAt ?? "");
  return Number.isNaN(timestamp) ? -1 : timestamp;
};

const preloadPhotoUrl = (url: string) =>
  new Promise<void>((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      resolve();
    };
    const timeout = window.setTimeout(finish, 8000);
    image.onload = () => {
      if (typeof image.decode === "function") {
        void image.decode().catch(() => undefined).finally(finish);
      } else {
        finish();
      }
    };
    image.onerror = finish;
    image.src = url;
    if (image.complete) {
      if (image.naturalWidth > 0 && typeof image.decode === "function") {
        void image.decode().catch(() => undefined).finally(finish);
      } else {
        finish();
      }
    }
  });

const waitForNextPaint = () =>
  new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });

async function preloadPhotoUrls(urls: Iterable<string | null | undefined>) {
  if (!navigator.onLine) return;
  const queue = [...new Set([...urls].filter((url): url is string => Boolean(url)))];
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (nextIndex < queue.length) {
      const url = queue[nextIndex++];
      await preloadPhotoUrl(url);
    }
  });
  await Promise.race([
    Promise.all(workers),
    new Promise<void>((resolve) => window.setTimeout(resolve, 10000)),
  ]);
}

const sectionLabels: Record<string, string> = {
  pascal: "Pascal",
  giovanna: "Giovanna",
  walter: "Walter",
};

function TakenCheckmark() {
  return (
    <span
      title="Candidat retenu"
      className="absolute right-3 top-3 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#5d861b] text-white shadow-sm"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
      >
        <path
          d="m3 8 3.2 3.2L13 4.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="sr-only">Candidat retenu</span>
    </span>
  );
}

export default function InterviewResults() {
  const [interviews, setInterviews] = useState<ScoredInterviewSummary[]>([]);
  const [incompleteInterviews, setIncompleteInterviews] = useState<
    ScoredInterviewSummary[]
  >([]);
  const [showIncomplete] = useState(false);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<ResultsSort>("grade");
  const [loading, setLoading] = useState(true);
  const [incompleteLoading, setIncompleteLoading] = useState(true);
  const [error, setError] = useState("");
  const [incompleteError, setIncompleteError] = useState("");
  const [printProgress, setPrintProgress] = useState<{
    ready: number;
    total: number;
  } | null>(null);
  const [reload, setReload] = useState(0);
  const [candidatesWithoutInterview, setCandidatesWithoutInterview] = useState<
    RosterCandidate[]
  >([]);

  useEffect(() => {
    const unsubscribes = [
      subscribeToNearbyInterviews(() => setReload((value) => value + 1)),
      subscribeToCandidateDecisions(() => setReload((value) => value + 1)),
      subscribeToPendingCandidatePhotos(() => setReload((value) => value + 1)),
    ];

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, []);

  useEffect(() => {
    let active = true;
    const incompleteInterviewsRequest = getIncompleteInterviews();

    void incompleteInterviewsRequest
      .then(async (results) => {
        if (!active) return;
        const scoredResults = await Promise.all(
          results.map(async (interview) => ({
            ...interview,
            overallScore: await getCompletedInterview(interview.id)
              .then((detail) => overallInterviewScore(detail.answers) ?? null)
              .catch(() => null),
          })),
        );
        if (!active) return;
        setIncompleteInterviews(scoredResults);
        setIncompleteError("");
      })
      .catch((cause) => {
        if (!active) return;
        setIncompleteError(
          cause instanceof SignInRequired
            ? "Connectez-vous au portail pour consulter les entrevues incomplètes."
            : userFacingError(
                cause,
                "Impossible de charger les entrevues incomplètes.",
                { hideNetworkErrorWhenOffline: true },
              ),
        );
      })
      .finally(() => {
        if (active) setIncompleteLoading(false);
      });

    void Promise.all([
      getCompletedInterviews(),
      // The server roster exposes candidate_pictures through first_photo_url.
      // Prefer it so a completed upload cannot disappear when its local queue
      // entry is removed; retain the cached roster as the offline fallback.
      getCandidateResultsRoster().catch(() =>
        getCachedCandidateRoster().catch(() => null),
      ),
      getPendingCandidatePhotos().catch(() => []),
      incompleteInterviewsRequest.catch(() => []),
    ])
      .then(async ([results, roster, pendingPhotos, incompleteResults]) => {
        if (!active) return;

        const rosterById = new Map(
          roster?.map((candidate) => [candidate.id, candidate]) ?? [],
        );

        const summaries = results.map((interview) => {
          const candidate =
            interview.candidateId === undefined
              ? undefined
              : rosterById.get(interview.candidateId);

          return {
            ...interview,
            candidateNumber:
              interview.candidateNumber || candidate?.candidate_number || "",

            candidateName:
              interview.candidateName === "Candidat" && candidate
                ? candidateFullName(candidate)
                : interview.candidateName,

            phoneNumber1:
              candidate?.phone_number_1 || interview.phoneNumber1,

            phoneNumber2:
              candidate?.phone_number_2 || interview.phoneNumber2,

            photoUrl:
              interview.photoUrl || candidate?.first_photo_url || undefined,

            // The results roster reflects the current database value. Let a
            // confirmed `is_taken` override any older cached/local decision.
            decision:
              candidate && candidateIsTaken(candidate)
                ? "taken"
                : interview.decision,
          };
        });

        const scoredSummaries = await Promise.all(
          summaries.map(async (interview) => ({
            ...interview,
            overallScore: await getCompletedInterview(interview.id)
              .then((detail) => overallInterviewScore(detail.answers) ?? null)
              .catch(() => null),
          })),
        );

        if (!active) return;

        // Identify candidates who already have completed interviews.
        const interviewedCandidateIds = new Set(
          scoredSummaries
            .map((interview) => interview.candidateId)
            .filter((id) => id !== undefined),
        );

        // Identify candidates with locally pending pictures.
        const pendingCandidateIds = new Set(
          pendingPhotos
            .filter((upload) => upload.photos.length > 0)
            .map((upload) => upload.candidateId)
            .filter((id) => id !== undefined),
        );

        const incompleteResultByCandidateId = new Map(
          incompleteResults.flatMap((interview) =>
            interview.candidateId === undefined
              ? []
              : [[interview.candidateId, interview] as const],
          ),
        );

        // Keep taken candidates visible even without a completed interview.
        const candidatesWithoutInterview = (roster ?? []).filter(
          (candidate) => !interviewedCandidateIds.has(candidate.id),
        );

        const candidatesWithPhotos = await Promise.all(
          candidatesWithoutInterview.map(async (candidate) => {
            if (
              candidateIsTaken(candidate) ||
              incompleteResultByCandidateId.get(candidate.id)?.decision ===
                "taken"
            ) {
              return candidate;
            }

            // Picture already known by the server or cached roster.
            if (candidate.first_photo_url) {
              return candidate;
            }

            // Picture waiting to be synchronized.
            if (pendingCandidateIds.has(candidate.id)) {
              return candidate;
            }

            // Picture available in the tablet's native archive.
            const batches = await listArchivedCandidatePhotoBatches(
              candidate.id,
            ).catch(() => []);

            if (batches.some((batch) => batch.urls.length > 0)) {
              return candidate;
            }

            return null;
          }),
        );

        if (!active) return;

        const visibleCandidates = candidatesWithPhotos.filter(
          (candidate): candidate is RosterCandidate => candidate !== null,
        );
        const candidateIds = [
          ...scoredSummaries.map((interview) => interview.candidateId),
          ...incompleteResults.map((interview) => interview.candidateId),
          ...visibleCandidates.map((candidate) => candidate.id),
        ].filter((candidateId): candidateId is number => candidateId !== undefined);

        await Promise.all([
          preloadCandidateFacePhotos(candidateIds),
          preloadPhotoUrls([
            ...scoredSummaries.map((interview) => interview.photoUrl),
            ...incompleteResults.map((interview) => interview.photoUrl),
            ...visibleCandidates.map((candidate) => candidate.first_photo_url),
          ]),
        ]);

        if (!active) return;
        setInterviews(scoredSummaries);
        setCandidatesWithoutInterview(visibleCandidates);
      })
      .catch((cause) => {
        if (!active) return;

        setError(
          cause instanceof SignInRequired
            ? "Connectez-vous au portail pour consulter les résultats."
            : userFacingError(cause, "Impossible de charger les résultats.", {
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
  }, [reload]);

  const visibleInterviews = useMemo(() => {
    const query = normalize(search).trim();
    const interviewsMeetingScoreThreshold = interviews.filter(
      (interview) => hasVisibleScore(interview.overallScore),
    );
    const matchingInterviews = query
      ? interviewsMeetingScoreThreshold.filter(
          (interview) =>
            normalize(interview.candidateName).includes(query) ||
            normalize(interview.candidateNumber).includes(query),
        )
      : interviewsMeetingScoreThreshold;

    return [...matchingInterviews].sort((left, right) => {
      if (sortBy === "date") {
        const dateDifference =
          interviewTimestamp(right.completedAt) -
          interviewTimestamp(left.completedAt);
        if (dateDifference !== 0) return dateDifference;
      }

      const scoreDifference =
        (right.overallScore ?? -1) - (left.overallScore ?? -1);
      if (scoreDifference !== 0) return scoreDifference;
      return (right.completedAt ?? "").localeCompare(left.completedAt ?? "");
    });
  }, [interviews, search, sortBy]);



  const incompleteTakenCandidateIds = useMemo(
    () =>
      new Set(
        incompleteInterviews
          .filter(
            (interview) =>
              interview.decision === "taken" &&
              interview.candidateId !== undefined,
          )
          .map((interview) => interview.candidateId as number),
      ),
    [incompleteInterviews],
  );

  const takenCandidateCount = useMemo(
    () =>
      new Set([
        ...interviews
          .filter((interview) => interview.decision === "taken")
          .map((interview) => interview.candidateId ?? interview.id),
        ...candidatesWithoutInterview
          .filter(
            (candidate) =>
              candidateIsTaken(candidate) ||
              incompleteTakenCandidateIds.has(candidate.id),
          )
          .map((candidate) => candidate.id),
      ]).size,
    [interviews, candidatesWithoutInterview, incompleteTakenCandidateIds],
  );

  const rosterCandidatesWithoutInterviewIds = useMemo(
    () => new Set(candidatesWithoutInterview.map((candidate) => candidate.id)),
    [candidatesWithoutInterview],
  );

  const incompleteByCandidateId = useMemo(
    () =>
      new Map(
        incompleteInterviews.flatMap((interview) =>
          interview.candidateId === undefined
            ? []
            : [[interview.candidateId, interview] as const],
        ),
      ),
    [incompleteInterviews],
  );

  const incompleteInterviewsWithoutPhoto = useMemo(
    () =>
      incompleteInterviews.filter(
        (interview) =>
          hasVisibleScore(interview.overallScore) &&
          !interview.photoUrl &&
          (interview.candidateId === undefined ||
            !rosterCandidatesWithoutInterviewIds.has(interview.candidateId)),
      ),
    [incompleteInterviews, rosterCandidatesWithoutInterviewIds],
  );

  const photographedIncompleteInterviewsWithoutRoster = useMemo(
    () =>
      incompleteInterviews.filter(
        (interview) =>
          hasVisibleScore(interview.overallScore) &&
          Boolean(interview.photoUrl) &&
          (interview.candidateId === undefined ||
            !rosterCandidatesWithoutInterviewIds.has(interview.candidateId)),
      ),
    [incompleteInterviews, rosterCandidatesWithoutInterviewIds],
  );

  const visibleIncompleteInterviews = useMemo(() => {
    const query = normalize(search).trim();
    const matchingInterviews = query
      ? incompleteInterviewsWithoutPhoto.filter(
          (interview) =>
            normalize(interview.candidateName).includes(query) ||
            normalize(interview.candidateNumber).includes(query),
        )
      : incompleteInterviewsWithoutPhoto;

    return [...matchingInterviews].sort((left, right) =>
      (right.completedAt ?? "").localeCompare(left.completedAt ?? ""),
    );
  }, [incompleteInterviewsWithoutPhoto, search]);

  const visiblePhotographedIncompleteInterviews = useMemo(() => {
    const query = normalize(search).trim();
    return photographedIncompleteInterviewsWithoutRoster.filter(
      (interview) =>
        !query ||
        normalize(interview.candidateName).includes(query) ||
        normalize(interview.candidateNumber).includes(query),
    );
  }, [photographedIncompleteInterviewsWithoutRoster, search]);

  const visibleTakenCandidates = useMemo(() => {
    const query = normalize(search).trim();

    const matchingCandidates = candidatesWithoutInterview.filter((candidate) => {
      const partialInterview = incompleteByCandidateId.get(candidate.id);
      return (
        hasVisibleScore(partialInterview?.overallScore) &&
        (candidateIsTaken(candidate) ||
          incompleteTakenCandidateIds.has(candidate.id)) &&
        (!query ||
          normalize(candidateFullName(candidate)).includes(query) ||
          normalize(candidate.candidate_number ?? "").includes(query))
      );
    });

    return [...matchingCandidates].sort((left, right) =>
      candidateFullName(left).localeCompare(candidateFullName(right), "fr", {
        sensitivity: "base",
      }),
    );
  }, [
    candidatesWithoutInterview,
    incompleteByCandidateId,
    incompleteTakenCandidateIds,
    search,
  ]);

  const visiblePhotoOnlyCandidates = useMemo(() => {
    const query = normalize(search).trim();

    const matchingCandidates = candidatesWithoutInterview.filter((candidate) => {
      const partialInterview = incompleteByCandidateId.get(candidate.id);
      return (
        hasVisibleScore(partialInterview?.overallScore) &&
        !candidateIsTaken(candidate) &&
        !incompleteTakenCandidateIds.has(candidate.id) &&
        (!query ||
          normalize(candidateFullName(candidate)).includes(query) ||
          normalize(candidate.candidate_number ?? "").includes(query))
      );
    });

    return [...matchingCandidates].sort((left, right) =>
      candidateFullName(left).localeCompare(candidateFullName(right), "fr", {
        sensitivity: "base",
      }),
    );
  }, [
    candidatesWithoutInterview,
    incompleteByCandidateId,
    incompleteTakenCandidateIds,
    search,
  ]);

  const visibleCards = useMemo(() => {
    const cards = [
      ...visibleInterviews.map((interview) => ({
        key: `interview-${interview.id}`,
        name: interview.candidateName,
        score: interview.overallScore,
        completedAt: interview.completedAt,
      })),
      ...visibleTakenCandidates.map((candidate) => {
        const interview = incompleteByCandidateId.get(candidate.id);
        return {
          key: `taken-${candidate.id}`,
          name: candidateFullName(candidate),
          score: interview?.overallScore,
          completedAt: interview?.completedAt,
        };
      }),
      ...visiblePhotographedIncompleteInterviews.map((interview) => ({
        key: `photographed-${interview.id}`,
        name: interview.candidateName,
        score: interview.overallScore,
        completedAt: interview.completedAt,
      })),
      ...visiblePhotoOnlyCandidates.map((candidate) => {
        const interview = incompleteByCandidateId.get(candidate.id);
        return {
          key: `photo-only-${candidate.id}`,
          name: candidateFullName(candidate),
          score: interview?.overallScore,
          completedAt: interview?.completedAt,
        };
      }),
    ];

    cards.sort((left, right) => {
      if (sortBy === "date") {
        const dateDifference =
          interviewTimestamp(right.completedAt) -
          interviewTimestamp(left.completedAt);
        if (dateDifference !== 0) return dateDifference;
      } else {
        const scoreDifference = (right.score ?? -1) - (left.score ?? -1);
        if (scoreDifference !== 0) return scoreDifference;

        const dateDifference =
          interviewTimestamp(right.completedAt) -
          interviewTimestamp(left.completedAt);
        if (dateDifference !== 0) return dateDifference;
      }

      return left.name.localeCompare(right.name, "fr", {
        sensitivity: "base",
      });
    });

    return cards;
  }, [
    incompleteByCandidateId,
    sortBy,
    visibleInterviews,
    visiblePhotoOnlyCandidates,
    visiblePhotographedIncompleteInterviews,
    visibleTakenCandidates,
  ]);

  const visibleCardOrder = useMemo(
    () => new Map(visibleCards.map((card, index) => [card.key, index])),
    [visibleCards],
  );

  const printResults = async () => {
    if (printProgress) return;

    const activeSearch = search;
    setPrintProgress({ ready: 0, total: 0 });

    try {
      if (activeSearch) {
        setSearch("");
        await waitForNextPaint();
      }

      const photos = [
        ...document.querySelectorAll<HTMLImageElement>(
          ".results-print-list img",
        ),
      ];
      const total = photos.length;
      let ready = 0;
      setPrintProgress({ ready, total });

      await Promise.all(
        photos.map(async (photo) => {
          photo.loading = "eager";
          const source = photo.currentSrc || photo.src;
          if (source) await preloadPhotoUrl(source);
          ready += 1;
          setPrintProgress({ ready, total });
        }),
      );

      await waitForNextPaint();
      setPrintProgress(null);
      await waitForNextPaint();
      window.print();
    } finally {
      setPrintProgress(null);
      if (activeSearch) setSearch(activeSearch);
    }
  };

  const printPercentage = printProgress
    ? printProgress.total === 0
      ? 0
      : Math.round((printProgress.ready / printProgress.total) * 100)
    : 0;

  return (
    <main className="results-page min-h-screen bg-[#f3f6ef] px-4 py-7 text-[#24351e] sm:px-8 sm:py-10">
      <div className="results-screen mx-auto max-w-5xl">
        <Link to="/" className="text-sm font-black text-[#5d861b]">
          ← Accueil
        </Link>
        <header className="mt-3 mb-7">
          <p className="text-sm font-black uppercase tracking-[0.14em] text-[#668f20]">
            Suivi des candidats
          </p>

          <h1 className="mt-1 text-3xl font-black tracking-tight sm:text-5xl">
            Résultats des entrevues
          </h1>

          <p className="mt-2 font-semibold text-[#64715f]">
            Consultez les résultats et les photos des candidats.
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            {/* <button
      type="button"
      aria-pressed={showIncomplete}
      onClick={() => setShowIncomplete((value) => !value)}
      className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#4f7818] px-5 py-3 text-sm font-black text-white shadow-sm transition hover:bg-[#416414] focus:outline-none focus:ring-4 focus:ring-[#668f20]/25"
    >
      {showIncomplete
        ? "Voir les résultats"
        : `Voir entrevues incomplètes${incompleteLoading ? "…" : ` (${incompleteInterviewsWithoutPhoto.length})`}`}
    </button> */}
            <Link
              to="/recovery-inbox"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#b9cf9f] bg-white px-5 py-3 text-sm font-black text-[#416414] shadow-sm"
            >
              Archives reçues
            </Link>
            <button
              type="button"
              onClick={() => void printResults()}
              disabled={
                loading ||
                Boolean(error) ||
                visibleCards.length === 0 ||
                printProgress !== null
              }
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#b9cf9f] bg-white px-5 py-3 text-sm font-black text-[#416414] shadow-sm transition hover:border-[#668f20] hover:bg-[#f7faef] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {printProgress ? "Préparation…" : "Imprimer la liste"}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {showIncomplete ? (
              <span className="rounded-full bg-[#fff1cf] px-3 py-1.5 text-sm font-bold text-[#76550b]">
                {incompleteInterviewsWithoutPhoto.length} entrevues incomplètes
              </span>
            ) : (
              <>
                <span className="rounded-full bg-[#e5efd9] px-3 py-1.5 text-sm font-bold text-[#486718]">
                  {takenCandidateCount} candidat
                  {takenCandidateCount === 1 ? "" : "s"} retenu
                  {takenCandidateCount === 1 ? "" : "s"}.
                </span>
                <span className="rounded-full bg-white px-3 py-1.5 text-sm font-bold text-[#64715f] shadow-sm ring-1 ring-[#dbe5d4]">
                  {visibleCards.length} candidat
                  {visibleCards.length === 1 ? "" : "s"} affiché
                  {visibleCards.length === 1 ? "" : "s"}.
                </span>
              </>
            )}
          </div>

          {!showIncomplete && (
            <label className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-[#687565]">
              <span aria-hidden="true" className="text-[#668f20]">
                ↓
              </span>
              <span>Trier par</span>
              <select
                value={sortBy}
                onChange={(event) =>
                  setSortBy(event.target.value as ResultsSort)
                }
                className="min-h-11 rounded-xl border border-[#b9cf9f] bg-white px-3 py-2 font-black text-[#416414] shadow-sm outline-none focus:border-[#668f20] focus:ring-4 focus:ring-[#668f20]/15"
              >
                <option value="grade">Meilleures notes</option>
                <option value="date">Plus récentes</option>
              </select>
            </label>
          )}
        </header>

        {!navigator.onLine && (
          <p
            role="status"
            className="mb-5 rounded-xl border border-[#c9d9bc] bg-[#edf3e7] px-4 py-3 font-bold text-[#486718]"
          >
            Mode hors ligne : les résultats enregistrés sur cette tablette
            restent disponibles.
          </p>
        )}

        <label className="mb-7 block">
          <span className="sr-only">Rechercher par nom ou numéro</span>
          <div className="flex items-center gap-3 rounded-2xl border border-[#cfddc5] bg-white px-4 shadow-sm focus-within:border-[#668f20] focus-within:ring-4 focus-within:ring-[#668f20]/15">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="h-5 w-5 shrink-0 text-[#668f20]"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m16 16 4 4" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Rechercher par nom ou numéro…"
              className="min-w-0 flex-1 bg-transparent py-4 text-lg font-bold outline-none placeholder:font-semibold placeholder:text-[#8a9785]"
            />
          </div>
        </label>

        {loading || (showIncomplete && incompleteLoading) ? (
          <div className="rounded-2xl border border-[#dbe5d4] bg-white p-8 text-center font-bold shadow-sm">
            Chargement des entrevues…
          </div>
        ) : (showIncomplete ? incompleteError : error) ? (
          <div className="rounded-2xl border border-red-200 bg-white p-6 text-center shadow-sm">
            <p role="alert" className="font-bold text-red-800">
              {showIncomplete ? incompleteError : error}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError("");
                setIncompleteLoading(true);
                setIncompleteError("");
                setReload((value) => value + 1);
              }}
              className="mt-4 rounded-xl bg-[#4f7818] px-5 py-3 text-sm font-black text-white"
            >
              Réessayer
            </button>
          </div>
        ) : (
            showIncomplete
              ? visibleIncompleteInterviews.length === 0
              : visibleInterviews.length === 0 &&
                visibleTakenCandidates.length === 0 &&
                visiblePhotoOnlyCandidates.length === 0 &&
                visiblePhotographedIncompleteInterviews.length === 0
          ) ? (
          <p className="rounded-2xl border border-[#dbe5d4] bg-white p-8 text-center font-bold shadow-sm">
            {search
              ? "Aucune entrevue ne correspond à cette recherche."
              : showIncomplete
                ? "Aucune entrevue incomplète."
                : "Aucun résultat disponible."}
          </p>
        ) : showIncomplete ? (
          <section
            aria-label="Entrevues incomplètes"
            className="results-print-list grid gap-3 sm:grid-cols-2"
          >
            {visibleIncompleteInterviews.map((interview) => (
              <Link
                key={interview.id}
                to={`/resultats/${encodeURIComponent(interview.id)}`}
                state={{ interview }}
                className="group flex items-center gap-4 rounded-2xl border border-[#ead7a7] bg-white p-4 shadow-[0_10px_30px_rgba(43,70,28,0.08)] transition hover:-translate-y-0.5 hover:border-[#d7b85e] hover:shadow-[0_14px_34px_rgba(43,70,28,0.13)]"
              >
                <CandidateFacePhoto
                  candidateId={interview.candidateId}
                  photoUrl={interview.photoUrl}
                  online={navigator.onLine}
                  label={`Photo de ${interview.candidateName}`}
                  className="h-20 w-20 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <h2 className="wrap-break-word text-lg font-black leading-tight">
                    {interview.candidateName}
                  </h2>
                  <p className="mt-1 text-sm font-bold text-[#76550b]">
                    {interview.candidateNumber
                      ? `Nº ${interview.candidateNumber}`
                      : interview.candidateId === undefined
                        ? "Candidat à assigner"
                        : "Numéro non disponible"}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {interview.sectionCodes.map((code) => (
                      <span
                        key={code}
                        className="rounded-full bg-[#fff1cf] px-2.5 py-1 text-xs font-black text-[#76550b]"
                      >
                        {sectionLabels[code] ?? code}
                      </span>
                    ))}
                  </div>
                  {interview.completedAt && (
                    <p className="mt-2 text-xs font-semibold text-[#7b8677]">
                      Dernière section reçue le{" "}
                      {new Date(interview.completedAt).toLocaleDateString(
                        "fr-CA",
                      )}
                    </p>
                  )}
                </div>
                <div className="shrink-0 rounded-xl bg-[#fff7e4] px-3 py-2 text-center text-[#76550b]">
                  <span className="block text-[0.65rem] font-black uppercase tracking-wide">
                    Sections
                  </span>
                  <span className="block text-lg font-black leading-tight">
                    {interview.sectionCodes.length}/3
                  </span>
                </div>
                <span
                  aria-hidden="true"
                  className="text-2xl font-black text-[#9a741d] transition group-hover:translate-x-1"
                >
                  →
                </span>
              </Link>
            ))}
          </section>
        ) : (
          <section
            aria-label="Résultats des candidats"
            className="results-print-list grid gap-3 sm:grid-cols-2"
          >
            {visibleTakenCandidates.map((candidate) => {
              const partialInterview = incompleteByCandidateId.get(
                candidate.id,
              );
              const candidateName = candidateFullName(candidate);
              const photoUrl =
                partialInterview?.photoUrl ||
                candidate.first_photo_url ||
                undefined;

              return (
                <Link
                  key={`taken-${candidate.id}`}
                  to={
                    partialInterview
                      ? `/resultats/${encodeURIComponent(partialInterview.id)}`
                      : `/candidate-photos?candidateId=${candidate.id}`
                  }
                  state={
                    partialInterview
                      ? {
                          interview: {
                            ...partialInterview,
                            candidateName,
                            phoneNumber1:
                              candidate.phone_number_1 ||
                              partialInterview.phoneNumber1,
                            phoneNumber2:
                              candidate.phone_number_2 ||
                              partialInterview.phoneNumber2,
                            photoUrl,
                          },
                        }
                      : undefined
                  }
                  style={{
                    order: visibleCardOrder.get(`taken-${candidate.id}`) ?? 9999,
                  }}
                  className="group relative flex items-center gap-4 rounded-2xl border border-[#dbe5d4] bg-white p-4 shadow-[0_10px_30px_rgba(43,70,28,0.08)] transition hover:-translate-y-0.5 hover:border-[#b9cf9f] hover:shadow-[0_14px_34px_rgba(43,70,28,0.13)]"
                >
                  <TakenCheckmark />
                  <CandidateFacePhoto
                    candidateId={candidate.id}
                    photoUrl={photoUrl}
                    online={navigator.onLine}
                    label={`Photo de ${candidateName}`}
                    className="h-20 w-20 shrink-0 rounded-xl"
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="wrap-break-word text-lg font-black leading-tight">
                      {candidateName}
                    </h2>
                    <p className="mt-1 text-sm font-bold text-[#5d861b]">
                      {candidate.candidate_number
                        ? `Nº ${candidate.candidate_number}`
                        : "Numéro non disponible"}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-[#7b8677]">
                      {partialInterview
                        ? partialInterview.sectionCodes
                            .map((code) => sectionLabels[code] ?? code)
                            .join(" · ")
                        : "Aucune entrevue complétée"}
                    </p>
                  </div>
                  {partialInterview?.overallScore != null ? (
                    <div
                      className="shrink-0 rounded-xl bg-[#eef6df] px-3 py-2 text-center text-[#416414]"
                      aria-label={`Note de ${partialInterview.overallScore} sur 100`}
                    >
                      <span className="block text-[0.65rem] font-black uppercase tracking-wide">
                        Note
                      </span>
                      <span className="block text-lg font-black leading-tight">
                        {partialInterview.overallScore}
                        <span className="text-xs">/100</span>
                      </span>
                    </div>
                  ) : (
                    <div className="shrink-0 rounded-xl bg-[#eef6df] px-3 py-2 text-center text-[#416414]">
                      <span className="block text-[0.65rem] font-black uppercase tracking-wide">
                        Décision
                      </span>
                      <span className="block text-lg font-black leading-tight">
                        Retenu
                      </span>
                    </div>
                  )}
                  <span
                    aria-hidden="true"
                    className="text-2xl font-black text-[#668f20] transition group-hover:translate-x-1"
                  >
                    →
                  </span>
                </Link>
              );
            })}
            {visibleInterviews.map((interview) => (
              <Link
                key={interview.id}
                to={`/resultats/${encodeURIComponent(interview.id)}`}
                state={{ interview }}
                style={{
                  order:
                    visibleCardOrder.get(`interview-${interview.id}`) ?? 9999,
                }}
                className="group relative flex items-center gap-4 rounded-2xl border border-[#dbe5d4] bg-white p-4 shadow-[0_10px_30px_rgba(43,70,28,0.08)] transition hover:-translate-y-0.5 hover:border-[#b9cf9f] hover:shadow-[0_14px_34px_rgba(43,70,28,0.13)]"
              >
                {interview.decision === "taken" && <TakenCheckmark />}
                <CandidateFacePhoto
                  candidateId={interview.candidateId}
                  photoUrl={interview.photoUrl}
                  online={navigator.onLine}
                  label={`Photo de ${interview.candidateName}`}
                  className="h-20 w-20 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <h2 className="wrap-break-word text-lg font-black leading-tight">
                    {interview.candidateName}
                  </h2>
                  <p className="mt-1 text-sm font-bold text-[#5d861b]">
                    {interview.candidateNumber
                      ? `Nº ${interview.candidateNumber}`
                      : "Numéro non disponible"}
                  </p>
                  {interview.completedAt && (
                    <p className="mt-1 text-xs font-semibold text-[#7b8677]">
                      Terminée le{" "}
                      {new Date(interview.completedAt).toLocaleDateString(
                        "fr-CA",
                      )}
                    </p>
                  )}
                </div>
                {interview.overallScore !== undefined && (
                  <div
                    className="shrink-0 rounded-xl bg-[#eef6df] px-3 py-2 text-center text-[#416414]"
                    aria-label={
                      interview.overallScore === null
                        ? "Note non disponible"
                        : `Note de ${interview.overallScore} sur 100`
                    }
                  >
                    <span className="block text-[0.65rem] font-black uppercase tracking-wide">
                      Note
                    </span>
                    <span className="block text-lg font-black leading-tight">
                      {interview.overallScore === null
                        ? "—"
                        : interview.overallScore}
                      <span className="text-xs">/100</span>
                    </span>
                  </div>
                )}
                <span
                  aria-hidden="true"
                  className="text-2xl font-black text-[#668f20] transition group-hover:translate-x-1"
                >
                  →
                </span>
              </Link>
            ))}
            {visiblePhotographedIncompleteInterviews.map((interview) => (
              <Link
                key={`photographed-${interview.id}`}
                to={`/resultats/${encodeURIComponent(interview.id)}`}
                state={{ interview }}
                style={{
                  order:
                    visibleCardOrder.get(`photographed-${interview.id}`) ??
                    9999,
                }}
                className="group relative flex items-center gap-4 rounded-2xl border border-[#dbe5d4] bg-white p-4 shadow-[0_10px_30px_rgba(43,70,28,0.08)] transition hover:-translate-y-0.5 hover:border-[#b9cf9f] hover:shadow-[0_14px_34px_rgba(43,70,28,0.13)]"
              >
                {interview.decision === "taken" && <TakenCheckmark />}
                <CandidateFacePhoto
                  candidateId={interview.candidateId}
                  photoUrl={interview.photoUrl}
                  online={navigator.onLine}
                  label={`Photo de ${interview.candidateName}`}
                  className="h-20 w-20 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1">
                  <h2 className="wrap-break-word text-lg font-black leading-tight">
                    {interview.candidateName}
                  </h2>
                  <p className="mt-1 text-sm font-bold text-[#5d861b]">
                    {interview.candidateNumber
                      ? `Nº ${interview.candidateNumber}`
                      : "Numéro non disponible"}
                  </p>
                  <p className="mt-1 text-xs font-semibold text-[#7b8677]">
                    {interview.sectionCodes
                      .map((code) => sectionLabels[code] ?? code)
                      .join(" · ")}
                  </p>
                </div>
                {interview.overallScore != null ? (
                  <div
                    className="shrink-0 rounded-xl bg-[#eef6df] px-3 py-2 text-center text-[#416414]"
                    aria-label={`Note de ${interview.overallScore} sur 100`}
                  >
                    <span className="block text-[0.65rem] font-black uppercase tracking-wide">
                      Note
                    </span>
                    <span className="block text-lg font-black leading-tight">
                      {interview.overallScore}
                      <span className="text-xs">/100</span>
                    </span>
                  </div>
                ) : (
                  <div className="shrink-0 rounded-xl bg-[#f0f2ee] px-3 py-2 text-center text-[#64715f]">
                    <span className="block text-[0.65rem] font-black uppercase tracking-wide">
                      Sections
                    </span>
                    <span className="block text-lg font-black leading-tight">
                      {interview.sectionCodes.length}/3
                    </span>
                  </div>
                )}
                <span
                  aria-hidden="true"
                  className="text-2xl font-black text-[#668f20] transition group-hover:translate-x-1"
                >
                  →
                </span>
              </Link>
            ))}
            {visiblePhotoOnlyCandidates.map((candidate) => {
              const partialInterview = incompleteByCandidateId.get(
                candidate.id,
              );
              const candidateName = candidateFullName(candidate);
              const photoUrl =
                partialInterview?.photoUrl ||
                candidate.first_photo_url ||
                undefined;
              return (
                <Link
                  key={`photo-only-${candidate.id}`}
                  to={
                    partialInterview
                      ? `/resultats/${encodeURIComponent(partialInterview.id)}`
                      : `/candidate-photos?candidateId=${candidate.id}`
                  }
                  state={
                    partialInterview
                      ? {
                          interview: {
                            ...partialInterview,
                            candidateName,
                            phoneNumber1:
                              candidate.phone_number_1 ||
                              partialInterview.phoneNumber1,
                            phoneNumber2:
                              candidate.phone_number_2 ||
                              partialInterview.phoneNumber2,
                            photoUrl,
                          },
                        }
                      : undefined
                  }
                  style={{
                    order:
                      visibleCardOrder.get(`photo-only-${candidate.id}`) ??
                      9999,
                  }}
                  className="group flex items-center gap-4 rounded-2xl border border-[#dbe5d4] bg-white p-4 shadow-[0_10px_30px_rgba(43,70,28,0.08)] transition hover:-translate-y-0.5 hover:border-[#b9cf9f] hover:shadow-[0_14px_34px_rgba(43,70,28,0.13)]"
                >
                  <CandidateFacePhoto
                    candidateId={candidate.id}
                    photoUrl={photoUrl}
                    online={navigator.onLine}
                    label={`Photo de ${candidateName}`}
                    className="h-20 w-20 shrink-0 rounded-xl"
                  />

                  <div className="min-w-0 flex-1">
                    <h2 className="wrap-break-word text-lg font-black leading-tight">
                      {candidateName}
                    </h2>
                    <p className="mt-1 text-sm font-bold text-[#5d861b]">
                      {candidate.candidate_number
                        ? `Nº ${candidate.candidate_number}`
                        : "Numéro non disponible"}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-[#7b8677]">
                      {partialInterview
                        ? partialInterview.sectionCodes
                            .map((code) => sectionLabels[code] ?? code)
                            .join(" · ")
                        : "Photo disponible"}
                    </p>
                  </div>

                  {partialInterview?.overallScore != null ? (
                    <div
                      className="shrink-0 rounded-xl bg-[#eef6df] px-3 py-2 text-center text-[#416414]"
                      aria-label={`Note de ${partialInterview.overallScore} sur 100`}
                    >
                      <span className="block text-[0.65rem] font-black uppercase tracking-wide">
                        Note
                      </span>
                      <span className="block text-lg font-black leading-tight">
                        {partialInterview.overallScore}
                        <span className="text-xs">/100</span>
                      </span>
                    </div>
                  ) : (
                    <div className="shrink-0 rounded-xl bg-[#f0f2ee] px-3 py-2 text-center text-[#64715f]">
                      <span className="block text-[0.65rem] font-black uppercase tracking-wide">
                        {partialInterview ? "Sections" : "Dossier"}
                      </span>
                      <span className="block text-lg font-black leading-tight">
                        {partialInterview
                          ? `${partialInterview.sectionCodes.length}/3`
                          : "Photo"}
                      </span>
                    </div>
                  )}

                  <span
                    aria-hidden="true"
                    className="text-2xl font-black text-[#668f20] transition group-hover:translate-x-1"
                  >
                    →
                  </span>
                </Link>
              );
            })}
          </section>
        )}
      </div>
      {printProgress && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="print-progress-title"
          className="results-print-progress fixed inset-0 z-50 grid place-items-center bg-[#24351e]/45 p-5 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-3xl border border-[#dbe5d4] bg-white p-6 text-center shadow-2xl">
            <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[#eef6df] text-2xl text-[#4f7818]">
              🖨️
            </div>
            <h2
              id="print-progress-title"
              className="mt-4 text-xl font-black text-[#24351e]"
            >
              Préparation de l’impression
            </h2>
            <p className="mt-2 text-sm font-semibold text-[#64715f]" aria-live="polite">
              {printProgress.total === 0
                ? "Préparation de la liste…"
                : `${printProgress.ready} photo${printProgress.ready === 1 ? "" : "s"} sur ${printProgress.total}`}
            </p>
            <div
              role="progressbar"
              aria-label="Chargement des photos"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={printPercentage}
              className="mt-5 h-3 overflow-hidden rounded-full bg-[#e5efd9]"
            >
              <div
                className="h-full rounded-full bg-[#668f20] transition-[width] duration-200"
                style={{ width: `${printPercentage}%` }}
              />
            </div>
            <p className="mt-2 text-sm font-black text-[#4f7818]">
              {printPercentage}%
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
