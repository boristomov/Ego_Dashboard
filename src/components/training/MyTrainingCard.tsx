import { useMemo } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, GraduationCap, RotateCcw } from "lucide-react";
import { useMyTraining } from "../../hooks/useMyTraining";
import { allCourses, courseProgress, coursePath, initialLang, lessonPath } from "../../lib/training/progress";
import { tr } from "../../lib/training/types";
import { ProgressBar } from "./ProgressBar";

/** "Your training" on /me: each required course with its progress and a way in. */
export function MyTrainingCard() {
  const mine = useMyTraining();
  const lang = initialLang();
  const courses = useMemo(() => allCourses(mine.data?.projects || []), [mine.data]);
  const required = mine.data?.required || [];
  const req = courses.filter((c) => required.includes(c.id));
  if (!mine.data || !req.length) return null;
  const progress = req.map((c) => ({ c, p: courseProgress(c, mine.passes) }));
  const left = progress.reduce((n, { p }) => n + p.total - p.done, 0);
  const first = progress.find(({ p }) => p.next);

  return (
    <section className="grid gap-3 rounded-2xl border border-border bg-panel/60 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className={`grid h-10 w-10 place-items-center rounded-xl ${left ? "bg-accent/10 text-accent-hover" : "bg-ok/10 text-emerald-300"}`}>
          {left ? <GraduationCap size={20} /> : <Check size={20} />}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{lang === "zh" ? "你的培训" : "Your training"}</h2>
          <p className="text-sm text-text-muted">
            {left
              ? lang === "zh"
                ? `还有 ${left} 节必修课`
                : `${left} required ${left === 1 ? "lesson" : "lessons"} to go`
              : lang === "zh"
                ? "必修培训已全部完成"
                : "All your required training is done"}
          </p>
        </div>
        {first?.p.next ? (
          <Link to={lessonPath(first.c, first.p.next)} className="btn !border-accent/50 !bg-accent/20 !text-accent-hover">
            {lang === "zh" ? "继续" : "Continue"} <ArrowRight size={15} />
          </Link>
        ) : (
          <Link to="/training" className="btn">
            {lang === "zh" ? "打开培训" : "Open Training"} <ArrowRight size={15} />
          </Link>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {progress.map(({ c, p }) => (
          <Link key={c.id} to={coursePath(c)} className="rounded-xl border border-border bg-input/60 px-3 py-2 transition hover:border-accent/40">
            <div className="mb-1.5 flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{tr(c.title, lang)}</span>
              {p.review > 0 && <RotateCcw size={13} className="text-amber-300" />}
              <span className="text-xs text-text-muted">
                {p.done}/{p.total}
              </span>
            </div>
            <ProgressBar done={p.done} review={p.review} total={p.total} />
          </Link>
        ))}
      </div>
    </section>
  );
}
