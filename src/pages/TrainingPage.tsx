import { useEffect, useMemo, useState } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Briefcase,
  Check,
  CircleDashed,
  ExternalLink,
  Gamepad2,
  GraduationCap,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useAuth } from "../context/Auth";
import { tr, type Course, type Lang } from "../lib/training/types";
import {
  allCourses,
  courseById,
  coursePath,
  courseProgress,
  initialLang,
  lessonPath,
  lessonState,
  passKey,
  storeLang,
} from "../lib/training/progress";
import { TRAINING_CONFIGURED, type Passes } from "../lib/trainingApi";
import { useMyTraining, type MyTrainingState } from "../hooks/useMyTraining";
import { LessonPlayer } from "../components/training/LessonPlayer";
import { TeamTraining } from "../components/training/TeamTraining";
import { UI } from "../components/training/ui";
import { ProgressBar } from "../components/training/ProgressBar";
import { ScaledScreen, TWIN_URL } from "./TwinPage";

/**
 * Training: the recording manual every person in Staff works through, and one
 * module per project. Everyone signed in can open it; passes are kept for
 * staff (Devs, Leads, operators) by the registry Worker, and Leads see the
 * whole team's progress on the Team tab.
 *
 *   /training                      courses
 *   /training/team                 everyone's progress (Leads, Devs)
 *   /training/practice             the station UI twin
 *   /training/basics[/<lesson>]    Recording basics
 *   /training/quality[/<lesson>]   Data quality
 *   /training/project/<id>[/<lesson>]
 */
export function TrainingPage() {
  const { isTeam, role, viewAs } = useAuth();
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = (l: Lang) => {
    setLangState(l);
    storeLang(l);
  };
  const L = (k: keyof typeof UI) => UI[k][lang];
  const parts = (useParams()["*"] || "").split("/").filter(Boolean);
  const mine = useMyTraining();
  const twin = useTwinAvailable();

  const courses = useMemo(() => allCourses(mine.data?.projects || []), [mine.data]);
  const passes = mine.passes;
  const required = mine.data?.required || [];
  const canSave = TRAINING_CONFIGURED && !!mine.data?.person.tracked && !viewAs;

  let body: JSX.Element;
  let section: "home" | "team" | "practice" | "course" = "home";
  if (parts[0] === "team" && isTeam) {
    section = "team";
    body = <TeamTraining lang={lang} />;
  } else if (parts[0] === "practice") {
    section = "practice";
    body = <Practice lang={lang} available={twin} />;
  } else if (parts[0] === "project" || courses.some((c) => c.kind === "core" && c.id === parts[0])) {
    section = "course";
    const core = parts[0] !== "project";
    const courseId = core ? parts[0] : `project:${parts[1] || ""}`;
    const lessonId = core ? parts[1] : parts[2];
    const course = courseById(courses, courseId);
    if (!course) {
      body = mine.loading ? <Loading /> : <NotFound lang={lang} />;
    } else if (lessonId) {
      const lesson = course.lessons.find((l) => l.id === lessonId);
      body = lesson ? (
        <LessonPlayer
          key={`${course.id}/${lesson.id}`}
          course={course}
          lesson={lesson}
          lang={lang}
          passes={passes}
          project={mine.data?.projects.find((p) => p.id === course.projectId)}
          canSave={canSave}
          cantSaveReason={
            !TRAINING_CONFIGURED
              ? UI.notConfigured[lang]
              : mine.error
                ? `${UI.loadFailed[lang]} ${mine.error}`
                : viewAs
                  ? UI.viewAsNote[lang]
                  : undefined
          }
          practiceAvailable={twin}
          onPass={(r) => mine.pass(course.id, lesson.id, lesson.version, r)}
        />
      ) : (
        <NotFound lang={lang} />
      );
    } else {
      body = <CourseView course={course} lang={lang} passes={passes} required={required.includes(course.id)} />;
    }
  } else {
    body = (
      <Home
        lang={lang}
        courses={courses}
        passes={passes}
        required={required}
        mine={mine}
        role={role}
        twin={twin}
      />
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-5 py-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-11 w-11 place-items-center rounded-2xl border border-accent/30 bg-accent/10 text-accent-hover">
          <GraduationCap size={22} />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{L("training")}</h1>
          {section === "home" && <p className="hidden max-w-2xl text-sm text-text-muted sm:block">{L("intro")}</p>}
        </div>
        <div className="ml-auto flex rounded-lg border border-border bg-panel p-0.5" role="group" aria-label="Language">
          {(["en", "zh"] as const).map((l) => (
            <button
              key={l}
              onClick={() => setLang(l)}
              className={`rounded-md px-3 py-1.5 text-sm ${lang === l ? "bg-accent/20 text-accent-hover" : "text-text-muted hover:text-text"}`}
            >
              {l === "en" ? "EN" : "中文"}
            </button>
          ))}
        </div>
      </div>
      {section === "home" && <p className="-mt-3 text-sm text-text-muted sm:hidden">{L("intro")}</p>}

      {(section === "home" || section === "team") && isTeam && (
        <div className="flex gap-1 border-b border-border">
          <Tab to="/training" end icon={BookOpen} label={L("myTraining")} />
          <Tab to="/training/team" icon={Users} label={L("team")} />
        </div>
      )}

      {body}
    </div>
  );
}

function Tab({ to, label, icon: Icon, end }: { to: string; label: string; icon: typeof Users; end?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium ${
          isActive ? "border-accent text-accent-hover" : "border-transparent text-text-muted hover:text-text"
        }`
      }
    >
      <Icon size={15} /> {label}
    </NavLink>
  );
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

function useTwinAvailable(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`${TWIN_URL}twin-data/build.json`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((info: { commit?: string } | null) => alive && setOk(!!info?.commit))
      .catch(() => alive && setOk(false));
    return () => {
      alive = false;
    };
  }, []);
  return ok;
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

function Home({
  lang,
  courses,
  passes,
  required,
  mine,
  role,
  twin,
}: {
  lang: Lang;
  courses: Course[];
  passes: Passes;
  required: string[];
  mine: MyTrainingState;
  role: string;
  twin: boolean;
}) {
  const L = (k: keyof typeof UI) => UI[k][lang];
  const req = courses.filter((c) => required.includes(c.id));
  const rest = courses.filter((c) => !required.includes(c.id));
  const left = req.reduce((n, c) => {
    const p = courseProgress(c, passes);
    return n + (p.total - p.done);
  }, 0);
  const review = courses.some((c) => courseProgress(c, passes).review > 0);

  return (
    <div className="grid gap-5">
      {!TRAINING_CONFIGURED && <Banner tone="warn">{L("notConfigured")}</Banner>}
      {mine.error && (
        <Banner tone="warn">
          {L("loadFailed")} {mine.error}
        </Banner>
      )}
      {role === "client" && <Banner tone="info">{L("clientNote")}</Banner>}
      {mine.loading && <Loading />}

      {req.length > 0 && (
        <div className={`flex flex-wrap items-center gap-3 rounded-2xl border p-4 ${left ? "border-accent/30 bg-accent/5" : "border-ok/35 bg-ok/5"}`}>
          {left ? <CircleDashed size={22} className="text-accent-hover" /> : <Check size={22} className="text-emerald-300" />}
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{left ? `${L("requiredForYou")}: ${left} ${L("lessonsLeft")}` : L("allDone")}</div>
            {review && <div className="text-sm text-amber-200">{L("rulesChanged")}</div>}
          </div>
          {left > 0 && (() => {
            const c = req.find((x) => courseProgress(x, passes).next);
            const n = c && courseProgress(c, passes).next;
            return c && n ? (
              <Link to={lessonPath(c, n)} className="btn !border-accent/50 !bg-accent/20 !text-accent-hover">
                {L("continue")} <ArrowRight size={15} />
              </Link>
            ) : null;
          })()}
        </div>
      )}

      {req.length > 0 && <Section title={L("requiredForYou")} courses={req} passes={passes} lang={lang} required />}
      <Section title={req.length ? L("optional") : L("courses")} courses={rest} passes={passes} lang={lang} required={false} />

      <Link
        to="/training/practice"
        className="flex items-center gap-3 rounded-2xl border border-border bg-panel/60 p-4 transition hover:border-accent/40"
      >
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-cyan-500/10 text-cyan-300">
          <Gamepad2 size={20} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{L("practice")}</div>
          <div className="text-sm text-text-muted">{twin ? L("practiceIntro") : L("practiceMissing")}</div>
        </div>
        <ArrowRight size={16} className="text-text-dim" />
      </Link>
    </div>
  );
}

function Section({ title, courses, passes, lang, required }: { title: string; courses: Course[]; passes: Passes; lang: Lang; required: boolean }) {
  if (!courses.length) return null;
  return (
    <section className="grid gap-3">
      <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-text-dim">{title}</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {courses.map((c) => (
          <CourseCard key={c.id} course={c} passes={passes} lang={lang} required={required} />
        ))}
      </div>
    </section>
  );
}

function CourseCard({ course, passes, lang, required }: { course: Course; passes: Passes; lang: Lang; required: boolean }) {
  const L = (k: keyof typeof UI) => UI[k][lang];
  const p = courseProgress(course, passes);
  const minutes = course.lessons.reduce((a, l) => a + l.minutes, 0);
  const Icon = course.id === "basics" ? BookOpen : course.id === "quality" ? ShieldCheck : Briefcase;
  const target = p.next ? lessonPath(course, p.next) : coursePath(course);
  const cta = p.state === "done" ? L("open") : p.state === "todo" ? L("start") : p.review && p.done + p.review === p.total ? L("review") : L("continue");
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border bg-panel/60 p-4">
      <div className="flex items-start gap-3">
        <div className={`grid h-10 w-10 flex-shrink-0 place-items-center rounded-xl ${course.id === "basics" ? "bg-accent/10 text-accent-hover" : course.id === "quality" ? "bg-ok/10 text-emerald-300" : "bg-cyan-500/10 text-cyan-300"}`}>
          <Icon size={19} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={coursePath(course)} className="text-base font-semibold hover:underline">
              {tr(course.title, lang)}
            </Link>
            {required && <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider text-accent-hover">{L("required")}</span>}
          </div>
          <p className="mt-0.5 text-sm text-text-muted">{tr(course.summary, lang)}</p>
        </div>
      </div>
      <ProgressBar done={p.done} review={p.review} total={p.total} />
      <div className="flex items-center gap-2 text-xs text-text-muted">
        <StateChip state={p.state} lang={lang} />
        <span>
          {p.done}/{p.total} · {course.lessons.length} {L("lessons")} · ~{minutes} {L("min")}
        </span>
        <Link to={target} className="btn ml-auto !py-1.5 !text-xs">
          {cta} <ArrowRight size={13} />
        </Link>
      </div>
    </div>
  );
}

function StateChip({ state, lang }: { state: "done" | "review" | "started" | "todo"; lang: Lang }) {
  const L = (k: keyof typeof UI) => UI[k][lang];
  if (state === "done")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-ok/40 bg-ok/10 px-2 py-0.5 font-semibold text-emerald-300">
        <Check size={11} /> {L("done")}
      </span>
    );
  if (state === "review")
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 font-semibold text-amber-200">
        <RotateCcw size={11} /> {L("review")}
      </span>
    );
  if (state === "todo") return <span className="rounded-full border border-border px-2 py-0.5">{L("notStarted")}</span>;
  return null;
}

// ---------------------------------------------------------------------------
// A course: its lessons
// ---------------------------------------------------------------------------

function CourseView({ course, lang, passes, required }: { course: Course; lang: Lang; passes: Passes; required: boolean }) {
  const L = (k: keyof typeof UI) => UI[k][lang];
  const p = courseProgress(course, passes);
  return (
    <div className="grid grid-cols-1 gap-4">
      <Link to="/training" className="inline-flex w-fit items-center gap-1 text-sm text-text-muted hover:text-text">
        <ArrowLeft size={15} /> {L("training")}
      </Link>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-semibold">{tr(course.title, lang)}</h2>
            {required && <span className="rounded border border-accent/40 bg-accent/10 px-1.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider text-accent-hover">{L("required")}</span>}
          </div>
          <p className="mt-1 text-sm text-text-muted">{tr(course.summary, lang)}</p>
        </div>
        <div className="w-full sm:w-56">
          <ProgressBar done={p.done} review={p.review} total={p.total} />
          <div className="mt-1 text-right text-xs text-text-muted">
            {p.done}/{p.total}
          </div>
        </div>
      </div>
      <ol className="grid grid-cols-1 gap-2">
        {course.lessons.map((l, i) => {
          const s = lessonState(course, l, passes);
          const at = passes[passKey(course.id, l.id)]?.at;
          return (
            <li key={l.id}>
              <Link
                to={lessonPath(course, l)}
                className="flex items-center gap-3 rounded-xl border border-border bg-panel/60 px-4 py-3 transition hover:border-accent/40"
              >
                <span
                  className={`grid h-8 w-8 flex-shrink-0 place-items-center rounded-full text-sm font-semibold ${
                    s === "done" ? "bg-ok/15 text-emerald-300" : s === "review" ? "bg-warn/15 text-amber-200" : "bg-input text-text-muted"
                  }`}
                >
                  {s === "done" ? <Check size={16} /> : s === "review" ? <RotateCcw size={15} /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{tr(l.title, lang)}</span>
                  <span className="block text-sm text-text-muted">{tr(l.summary, lang)}</span>
                </span>
                <span className="hidden flex-shrink-0 text-right text-xs text-text-dim sm:block">
                  ~{l.minutes} {L("min")}
                  {at && <span className="block">{new Date(at).toLocaleDateString()}</span>}
                  {s === "review" && <span className="block text-amber-200">{L("updated")}</span>}
                </span>
                <ArrowRight size={16} className="flex-shrink-0 text-text-dim" />
              </Link>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Practice station (the twin)
// ---------------------------------------------------------------------------

function Practice({ lang, available }: { lang: Lang; available: boolean }) {
  const L = (k: keyof typeof UI) => UI[k][lang];
  const [key, setKey] = useState(0);
  const src = `${TWIN_URL}index.html`;
  return (
    <div className="grid gap-4">
      <Link to="/training" className="inline-flex w-fit items-center gap-1 text-sm text-text-muted hover:text-text">
        <ArrowLeft size={15} /> {L("training")}
      </Link>
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <Gamepad2 size={20} className="text-cyan-300" /> {L("practice")}
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-text-muted">{L("practiceIntro")}</p>
        <p className="mt-1 max-w-3xl text-sm text-text-muted">{L("practiceCamera")}</p>
      </div>
      {!available ? (
        <Banner tone="warn">{L("practiceMissing")}</Banner>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={() => setKey((k) => k + 1)}>
              <RotateCcw size={14} /> {L("startOver")}
            </button>
            <a className="btn" href={src} target="_blank" rel="noreferrer">
              <ExternalLink size={14} /> {L("fullScreen")}
            </a>
          </div>
          <ScaledScreen key={key} src={src} />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function Banner({ tone, children }: { tone: "warn" | "info"; children: React.ReactNode }) {
  return (
    <div
      className={`rounded-xl border px-3 py-2 text-sm ${
        tone === "warn" ? "border-warn/40 bg-warn/10 text-amber-100" : "border-cyan-500/30 bg-cyan-500/5 text-cyan-50"
      }`}
    >
      {children}
    </div>
  );
}

function Loading() {
  return (
    <div className="flex items-center gap-2 text-sm text-text-muted">
      <Loader2 size={14} className="animate-spin" /> …
    </div>
  );
}

function NotFound({ lang }: { lang: Lang }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">
      {lang === "zh" ? "没有找到这一课。" : "That lesson isn't here."}{" "}
      <Link to="/training" className="text-accent-hover underline">
        {UI.training[lang]}
      </Link>
    </div>
  );
}
