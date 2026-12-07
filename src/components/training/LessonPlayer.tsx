import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Gamepad2,
  Lightbulb,
  ListChecks,
  Loader2,
  MonitorSmartphone,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import { tr, type Course, type Lang, type Lesson, type Step, type TrainingProject } from "../../lib/training/types";
import { lessonPath, lessonState, coursePath } from "../../lib/training/progress";
import type { Passes } from "../../lib/trainingApi";
import { TrainingVisual } from "./Visuals";
import { UI } from "./ui";

type Props = {
  course: Course;
  lesson: Lesson;
  lang: Lang;
  passes: Passes;
  project?: TrainingProject;
  /** Saves a pass; resolves when stored (or rejects with a reason). */
  onPass: (p: { correct: number; total: number; attempts: number }) => Promise<void>;
  canSave: boolean;
  /** Why a pass can't be saved, when it can't. */
  cantSaveReason?: string;
  practiceAvailable: boolean;
};

export function LessonPlayer({ course, lesson, lang, passes, project, onPass, canSave, cantSaveReason, practiceAvailable }: Props) {
  const L = (k: keyof typeof UI) => UI[k][lang];
  const [rawStep, setStep] = useState(0);
  const total = lesson.steps.length + 1; // the check is the last page
  // The page is keyed by lesson, but never index past this lesson's steps.
  const step = Math.min(rawStep, total - 1);
  const onCheck = step === lesson.steps.length;
  const state = lessonState(course, lesson, passes);
  const idx = course.lessons.findIndex((l) => l.id === lesson.id);
  const next = course.lessons[idx + 1];
  const navigate = useNavigate();

  useEffect(() => {
    setStep(0);
    window.scrollTo?.(0, 0);
    document.querySelector("main")?.scrollTo?.({ top: 0 });
  }, [lesson.id, course.id]);

  useEffect(() => {
    document.querySelector("main")?.scrollTo?.({ top: 0, behavior: "smooth" });
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input,textarea,select")) return;
      if (e.key === "ArrowRight" && step < total - 1) setStep((s) => s + 1);
      if (e.key === "ArrowLeft" && step > 0) setStep((s) => s - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, total]);

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
        <Link to={coursePath(course)} className="inline-flex items-center gap-1 hover:text-text">
          <ArrowLeft size={15} /> {tr(course.title, lang)}
        </Link>
        <span className="text-text-dim">·</span>
        <span>
          {lang === "zh" ? `第 ${idx + 1} 课，共 ${course.lessons.length} 课` : `Lesson ${idx + 1} of ${course.lessons.length}`}
        </span>
        {state === "done" && (
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-ok/40 bg-ok/10 px-2 py-0.5 text-xs font-semibold text-emerald-300">
            <Check size={12} /> {L("passed")}
          </span>
        )}
        {state === "review" && (
          <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-xs font-semibold text-amber-200">
            <RotateCcw size={12} /> {L("updated")}
          </span>
        )}
      </div>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{tr(lesson.title, lang)}</h1>
        <p className="mt-1 text-sm text-text-muted">{tr(lesson.summary, lang)}</p>
      </div>

      <StepDots total={total} at={step} onPick={setStep} lang={lang} />

      {onCheck ? (
        <QuizPanel
          key={`${course.id}/${lesson.id}`}
          lesson={lesson}
          lang={lang}
          passedBefore={state === "done"}
          canSave={canSave}
          cantSaveReason={cantSaveReason}
          onPass={onPass}
          next={
            next
              ? { label: tr(next.title, lang), go: () => navigate(lessonPath(course, next)) }
              : { label: L("backToCourse"), go: () => navigate(coursePath(course)) }
          }
        />
      ) : (
        <StepView step={lesson.steps[step]} lang={lang} project={project} practiceAvailable={practiceAvailable} />
      )}

      <div className="sticky bottom-0 -mx-3 flex items-center justify-between gap-2 border-t border-border bg-bg/95 px-3 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:px-4">
        <button className="btn" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
          <ArrowLeft size={15} /> {L("back")}
        </button>
        <span className="text-xs text-text-dim">
          {onCheck ? L("check") : `${step + 1} / ${lesson.steps.length}`}
        </span>
        {!onCheck ? (
          <button className="btn !border-accent/50 !bg-accent/15 !text-accent-hover" onClick={() => setStep((s) => s + 1)}>
            {step === lesson.steps.length - 1 ? (
              <>
                <ListChecks size={15} /> {L("toCheck")}
              </>
            ) : (
              <>
                {L("next")} <ArrowRight size={15} />
              </>
            )}
          </button>
        ) : (
          <span className="w-[5.5rem]" />
        )}
      </div>
    </div>
  );
}

function StepDots({ total, at, onPick, lang }: { total: number; at: number; onPick: (i: number) => void; lang: Lang }) {
  return (
    <div className="flex items-center gap-1.5" aria-label="Progress">
      {Array.from({ length: total }).map((_, i) => (
        <button
          key={i}
          onClick={() => onPick(i)}
          aria-label={i === total - 1 ? UI.check[lang] : `${i + 1}`}
          className={`h-2 flex-1 rounded-full transition ${i < at ? "bg-accent/70" : i === at ? "bg-accent-hover" : "bg-border"} ${
            i === total - 1 ? "max-w-[3rem] !rounded-md" : ""
          }`}
        />
      ))}
    </div>
  );
}

function StepView({ step, lang, project, practiceAvailable }: { step: Step; lang: Lang; project?: TrainingProject; practiceAvailable: boolean }) {
  return (
    <article className="grid gap-4 rounded-2xl border border-border bg-panel/60 p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{tr(step.title, lang)}</h2>
      {step.visual && (
        <div className="overflow-hidden rounded-xl border border-border">
          <TrainingVisual visual={step.visual} lang={lang} project={project} />
        </div>
      )}
      {step.body?.map((b, i) => (
        <p key={i} className="text-[0.95rem] leading-relaxed text-text">
          {tr(b, lang)}
        </p>
      ))}
      {step.bullets && (
        <ul className="grid gap-2">
          {step.bullets.map((b, i) => (
            <li key={i} className="flex gap-2.5 text-[0.95rem] leading-relaxed">
              <span className="mt-2 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent" />
              <span>{tr(b, lang)}</span>
            </li>
          ))}
        </ul>
      )}
      {step.screen && (
        <div className="grid gap-2">
          {step.screen.map((s, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan-500/25 bg-cyan-500/5 px-3 py-2">
              <span className="inline-flex items-center gap-1 text-[0.7rem] font-semibold uppercase tracking-wider text-cyan-300/80">
                <MonitorSmartphone size={13} /> {tr(s.where, lang)}
              </span>
              <span className="font-mono text-[0.88rem] text-cyan-100">{tr(s.text, lang)}</span>
            </div>
          ))}
        </div>
      )}
      {(step.doList || step.dontList) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {step.doList && (
            <div className="rounded-xl border border-ok/35 bg-ok/5 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-emerald-300">
                <CheckCircle2 size={16} /> {UI.do[lang]}
              </div>
              <ul className="grid gap-1.5 text-[0.9rem]">
                {step.doList.map((d, i) => (
                  <li key={i}>{tr(d, lang)}</li>
                ))}
              </ul>
            </div>
          )}
          {step.dontList && (
            <div className="rounded-xl border border-err/35 bg-err/5 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-red-300">
                <XCircle size={16} /> {UI.dont[lang]}
              </div>
              <ul className="grid gap-1.5 text-[0.9rem]">
                {step.dontList.map((d, i) => (
                  <li key={i}>{tr(d, lang)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {step.warn && (
        <div className="flex gap-2.5 rounded-xl border border-err/45 bg-err/10 p-3 text-[0.92rem] text-red-100">
          <AlertTriangle size={18} className="mt-0.5 flex-shrink-0 text-red-300" />
          <span>{tr(step.warn, lang)}</span>
        </div>
      )}
      {step.tip && (
        <div className="flex gap-2.5 rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-3 text-[0.9rem] text-cyan-50">
          <Lightbulb size={17} className="mt-0.5 flex-shrink-0 text-cyan-300" />
          <span>{tr(step.tip, lang)}</span>
        </div>
      )}
      {step.practice && practiceAvailable && (
        <Link
          to="/training/practice"
          className="flex items-center gap-2.5 rounded-xl border border-accent/40 bg-accent/10 p-3 text-[0.9rem] text-accent-hover transition hover:bg-accent/20"
        >
          <Gamepad2 size={18} className="flex-shrink-0" />
          <span className="flex-1">{tr(step.practice, lang)}</span>
          <ArrowRight size={16} />
        </Link>
      )}
    </article>
  );
}

function QuizPanel({
  lesson,
  lang,
  passedBefore,
  canSave,
  cantSaveReason,
  onPass,
  next,
}: {
  lesson: Lesson;
  lang: Lang;
  passedBefore: boolean;
  canSave: boolean;
  cantSaveReason?: string;
  onPass: Props["onPass"];
  next: { label: string; go: () => void };
}) {
  const L = (k: keyof typeof UI) => UI[k][lang];
  const n = lesson.quiz.length;
  const [picked, setPicked] = useState<(number | null)[]>(() => Array(n).fill(null));
  const [checked, setChecked] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<"no" | "yes" | "failed">("no");
  const [error, setError] = useState<string | null>(null);

  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (checked) result.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [checked]);

  const right = useMemo(() => lesson.quiz.map((q, i) => picked[i] === q.answer), [picked, lesson.quiz]);
  const correct = right.filter(Boolean).length;
  const allAnswered = picked.every((p) => p != null);
  const passed = checked && correct === n;

  const save = async (tries: number) => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await onPass({ correct: n, total: n, attempts: tries });
      setSaved("yes");
    } catch (e) {
      setSaved("failed");
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const check = async () => {
    const tries = attempts + 1;
    setAttempts(tries);
    setChecked(true);
    if (lesson.quiz.every((q, i) => picked[i] === q.answer)) await save(tries);
  };

  const retry = () => {
    setPicked((p) => p.map((v, i) => (right[i] ? v : null)));
    setChecked(false);
  };

  return (
    <section className="grid gap-4 rounded-2xl border border-accent/30 bg-panel/60 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <ListChecks size={18} className="text-accent-hover" />
        <h2 className="text-lg font-semibold">{L("checkTitle")}</h2>
        <span className="ml-auto text-xs text-text-dim">{L("allRight")}</span>
      </div>
      {passedBefore && !checked && <p className="text-sm text-text-muted">{L("passedBefore")}</p>}
      {lesson.quiz.map((q, qi) => {
        const isRight = right[qi];
        return (
          <fieldset key={qi} className="grid gap-2">
            <legend className="mb-2 text-[0.97rem] font-medium">
              {qi + 1}. {tr(q.q, lang)}
            </legend>
            {q.options.map((o, oi) => {
              const chosen = picked[qi] === oi;
              const tone = !checked || !chosen ? "" : isRight ? "!border-ok/60 !bg-ok/10" : "!border-err/60 !bg-err/10";
              return (
                <button
                  key={oi}
                  type="button"
                  disabled={checked && (isRight || passed)}
                  onClick={() => {
                    if (checked) setChecked(false);
                    setPicked((p) => p.map((v, i) => (i === qi ? oi : v)));
                  }}
                  className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left text-[0.93rem] transition ${
                    chosen ? "border-accent/60 bg-accent/10" : "border-border bg-input hover:border-accent/30"
                  } ${tone}`}
                >
                  <span className={`mt-0.5 grid h-5 w-5 flex-shrink-0 place-items-center rounded-full border ${chosen ? "border-accent bg-accent/30" : "border-text-dim"}`}>
                    {chosen && <span className="h-2 w-2 rounded-full bg-accent-hover" />}
                  </span>
                  <span>{tr(o, lang)}</span>
                </button>
              );
            })}
            {checked && picked[qi] != null && (
              <div className={`flex gap-2 rounded-lg px-3 py-2 text-[0.88rem] ${isRight ? "bg-ok/10 text-emerald-100" : "bg-err/10 text-red-100"}`}>
                {isRight ? <Check size={16} className="mt-0.5 flex-shrink-0 text-emerald-300" /> : <X size={16} className="mt-0.5 flex-shrink-0 text-red-300" />}
                <span>
                  {isRight ? "" : `${L("notQuite")} `}
                  {tr(q.why, lang)}
                </span>
              </div>
            )}
          </fieldset>
        );
      })}

      {!checked && (
        <button className="btn justify-center !border-accent/50 !bg-accent/20 !py-2.5 !text-accent-hover disabled:opacity-40" disabled={!allAnswered} onClick={() => void check()}>
          <ListChecks size={16} /> {L("checkAnswers")}
        </button>
      )}
      <div ref={result} />
      {checked && !passed && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/40 bg-warn/10 p-3">
          <span className="text-sm text-amber-100">
            {correct} / {n} {L("rightTryAgain")}
          </span>
          <button className="btn ml-auto" onClick={retry}>
            <RotateCcw size={15} /> {L("tryAgain")}
          </button>
        </div>
      )}
      {passed && (
        <div className="grid gap-3 rounded-xl border border-ok/45 bg-ok/10 p-4">
          <div className="flex items-center gap-2 text-base font-semibold text-emerald-200">
            <CheckCircle2 size={20} /> {L("passedNow")}
          </div>
          <p className="text-sm text-emerald-100/80">
            {saving ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 size={14} className="animate-spin" /> {L("saving")}
              </span>
            ) : !canSave ? (
              cantSaveReason || L("notSaved")
            ) : saved === "yes" ? (
              L("saved")
            ) : saved === "failed" ? (
              <span className="text-red-200">
                {L("saveFailed")} {error}
              </span>
            ) : null}
          </p>
          {saved === "failed" && (
            <button className="btn w-fit" onClick={() => void save(attempts)}>
              <RotateCcw size={15} /> {L("saveAgain")}
            </button>
          )}
          <button className="btn w-fit !border-accent/50 !bg-accent/20 !text-accent-hover" onClick={next.go}>
            {next.label} <ArrowRight size={15} />
          </button>
        </div>
      )}
    </section>
  );
}
