import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { InterviewSection } from "../../api/candidateInterviews";
import {
  getCurrentInterviewFormDefinition,
} from "../../offline/interviewQuestionsCache";
import PendingSyncNotice from "./PendingSyncNotice";
import NearbyTabletStatus from "./NearbyTabletStatus";

function activeSections(
  definition: Awaited<ReturnType<typeof getCurrentInterviewFormDefinition>>,
) {
  const sectionIdsWithFields = new Set([
    ...definition.questions.map((question) => question.section_id),
    ...definition.practical_tasks.map((task) => task.section_id),
  ]);

  return definition.sections
    .filter((section) => sectionIdsWithFields.has(section.id))
    .sort(
      (left, right) =>
        left.display_order - right.display_order || left.id - right.id,
    );
}

const Home = () => {
  const [sections, setSections] = useState<InterviewSection[]>([]);
  const [loadingSections, setLoadingSections] = useState(true);

  useEffect(() => {
    let active = true;

    const loadSections = async () => {
      const definition = await getCurrentInterviewFormDefinition();
      if (active) setSections(activeSections(definition));
    };

    void loadSections()
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingSections(false);
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="relative min-h-screen overflow-hidden bg-[#f3f6ef] px-5 py-10 text-[#24351e] sm:px-8">
      <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-[#dceabd]/70 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -left-32 h-96 w-96 rounded-full bg-[#e8efd9] blur-3xl" />

      <div className="relative mx-auto flex min-h-[calc(100vh-5rem)] w-full max-w-3xl flex-col items-center">
        <header className="flex flex-col items-center gap-3 text-center">
          <h1 className="text-5xl font-semibold text-shadow-lg sm:text-7xl">
            Recrutement
          </h1>
          <p className="font-bold text-[#64715f]">Choisissez une section</p>
        </header>
        <PendingSyncNotice />
        <NearbyTabletStatus />

        <section
          className="w-full max-w-xl pb-10 sm:pb-14 pt-4"
          aria-label="Sections de l’entrevue"
        >
          <div className="space-y-4">
            <Link
              to="/candidate-photos"
              className="group block rounded-[1.75rem] border border-[#dbe5d4] bg-secondary p-6 text-white shadow-[0_14px_40px_rgba(43,70,28,0.18)] backdrop-blur transition hover:-translate-y-1 sm:p-8"
            >
              <span className="mb-5 grid h-12 w-12 place-items-center rounded-2xl bg-[#edf3e7] text-[#668f20]">
                <svg
                  viewBox="0 0 24 24"
                  className="h-6 w-6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path
                    d="M8.5 6 10 4h4l1.5 2H19a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h3.5Z"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle cx="12" cy="13" r="4" />
                </svg>
              </span>
              <span className="flex items-end justify-between gap-4">
                <span className="text-2xl font-black tracking-tight sm:text-3xl">
                  Prise de photo
                </span>
                <span
                  aria-hidden="true"
                  className="text-2xl text-white transition-transform group-hover:translate-x-1"
                >
                  →
                </span>
              </span>
            </Link>

            {loadingSections ? (
              <div className="rounded-[1.75rem] border border-[#dbe5d4] bg-white p-7 text-center font-bold text-[#64715f] shadow-sm">
                Chargement des sections…
              </div>
            ) : sections.length === 0 ? (
              <div className="rounded-[1.75rem] border border-red-200 bg-white p-7 text-center font-bold text-red-800 shadow-sm">
                Aucune section d’entrevue n’est disponible.
              </div>
            ) : (
              sections.map((section, index) => (
                <SectionLink
                  key={section.id}
                  section={section}
                  primary={index === 0}
                />
              ))
            )}

            <div className="grid gap-3  sm:grid-cols-2">
              <Link
                to="/recovery-upload"
                className="rounded-2xl border border-[#b9cf9f] bg-[#eef5e7] px-5 py-4 text-center text-[1.15rem] font-black text-[#416414] shadow-sm sm:col-span-2"
              >
                Envoyer les archives de cette tablette
              </Link>
              <Link
                to="/interview-results"
                className="rounded-2xl border text-[1.35rem] border-[#dbe5d4] bg-white px-5 py-4 text-center font-black text-[#35482e] shadow-sm sm:col-span-2"
              >
                Résultats des entrevues
              </Link>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
};

function SectionLink({
  section,
  primary,
}: {
  section: InterviewSection;
  primary: boolean;
}) {
  return (
    <Link
      to={`/interviews/new?section=${encodeURIComponent(section.code)}`}
      className={
        primary
          ? "group block rounded-[1.75rem] border border-[#b9cf9f] bg-[#eef5e7] p-6 text-[#2f451f] shadow-[0_20px_50px_rgba(67,101,20,0.35)] transition hover:-translate-y-1 sm:p-8"
          : "group block rounded-[1.75rem] border border-[#b9cf9f] bg-[#eef5e7] p-6 text-[#2f451f] shadow-[0_14px_35px_rgba(43,70,28,0.16)] transition hover:-translate-y-1 sm:p-8"
      }
    >
      <span className="flex items-center justify-between gap-4">
        <span className="text-2xl font-black tracking-tight sm:text-3xl">
          {section.name}
        </span>
        <span
          aria-hidden="true"
          className={`text-2xl transition-transform group-hover:translate-x-1 text-[#668f20]`}
        >
          →
        </span>
      </span>
    </Link>
  );
}

export default Home;
