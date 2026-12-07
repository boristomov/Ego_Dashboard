import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Loader2, RotateCcw, Search, UserX } from "lucide-react";
import { useAuth } from "../../context/Auth";
import { tr, type Course, type Lang } from "../../lib/training/types";
import { allCourses, courseProgress } from "../../lib/training/progress";
import { fetchTeamTraining, resetTraining, type TeamPerson } from "../../lib/trainingApi";

const W = {
  staff: { en: "Staff", zh: "员工" },
  basicsDone: { en: "Recording basics done", zh: "已完成录制基础" },
  allRequired: { en: "All required training done", zh: "必修全部完成" },
  cantSignIn: { en: "Can't sign in yet", zh: "尚不能登录" },
  search: { en: "Search name or staff ID", zh: "搜索姓名或员工编号" },
  allSites: { en: "All sites", zh: "所有地点" },
  dueOnly: { en: "Only people with training due", zh: "只看有待完成培训的人" },
  person: { en: "Person", zh: "人员" },
  last: { en: "Last activity", zh: "最近活动" },
  noAccount: { en: "No account", zh: "无账号" },
  noAccountHint: {
    en: "To do the training, a person needs an egodash account linked to their entry in Staff (Data operations › Accounts › invite).",
    zh: "要完成培训，此人需要一个关联到员工记录的 egodash 账号（数据运营 › 账号 › 邀请）。",
  },
  notRequired: { en: "not required", zh: "非必修" },
  redo: { en: "Ask to redo", zh: "要求重做" },
  redoConfirm: { en: "Clear this course? They will have to pass it again.", zh: "清除这门课程？此人需要重新通过。" },
  others: { en: "Other accounts", zh: "其他账号" },
  failed: { en: "Could not load the team:", zh: "无法加载团队：" },
  legend: { en: "✓ done · ↻ changed since passed · n/m lessons · ● required", zh: "✓ 已完成 · ↻ 通过后有更新 · n/m 节课 · ● 必修" },
  nobody: { en: "Nobody matches.", zh: "没有匹配的人。" },
  readOnly: { en: "View as is read-only.", zh: "“以…身份查看”为只读。" },
} as const;

/** Everyone's training, for Leads and Devs: people down, courses across. */
export function TeamTraining({ lang }: { lang: Lang }) {
  const L = (k: keyof typeof W) => W[k][lang];
  const { viewAs } = useAuth();
  const [people, setPeople] = useState<TeamPerson[] | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [site, setSite] = useState("");
  const [dueOnly, setDueOnly] = useState(false);

  const load = useCallback(() => {
    fetchTeamTraining()
      .then((d) => {
        setPeople(d.people);
        setCourses(allCourses(d.projects));
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);

  const rows = useMemo(() => {
    if (!people) return [];
    const q = query.trim().toLowerCase();
    return people
      .filter((p) => !site || p.site === site)
      .filter((p) => !q || `${p.name} ${p.code || ""}`.toLowerCase().includes(q))
      .filter((p) => !dueOnly || p.required.some((id) => {
        const c = courses.find((x) => x.id === id);
        return c && courseProgress(c, p.lessons).state !== "done";
      }));
  }, [people, query, site, dueOnly, courses]);

  if (error) return <div className="rounded-xl border border-err/40 bg-err/10 px-3 py-2 text-sm text-red-200">{L("failed")} {error}</div>;
  if (!people)
    return (
      <div className="flex items-center gap-2 text-sm text-text-muted">
        <Loader2 size={14} className="animate-spin" /> …
      </div>
    );

  const staff = people.filter((p) => p.code);
  const basics = courses.find((c) => c.id === "basics");
  const basicsDone = basics ? staff.filter((p) => courseProgress(basics, p.lessons).state === "done").length : 0;
  const allDone = staff.filter((p) =>
    p.required.every((id) => {
      const c = courses.find((x) => x.id === id);
      return !c || courseProgress(c, p.lessons).state === "done";
    }),
  ).length;
  const noAccount = staff.filter((p) => !p.account).length;
  const sites = [...new Set(people.map((p) => p.site).filter(Boolean))] as string[];

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={L("basicsDone")} value={`${basicsDone} / ${staff.length}`} />
        <Stat label={L("allRequired")} value={`${allDone} / ${staff.length}`} />
        <Stat label={L("cantSignIn")} value={String(noAccount)} tone={noAccount ? "warn" : undefined} hint={noAccount ? L("noAccountHint") : undefined} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-dim" />
          <input className="input-base !py-2 !pl-9 !text-sm" placeholder={L("search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {sites.length > 1 && (
          <select className="input-base !w-auto !py-2 !text-sm" value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="">{L("allSites")}</option>
            {sites.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-input px-3 py-2 text-sm text-text-muted">
          <input type="checkbox" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} />
          {L("dueOnly")}
        </label>
      </div>

      {rows.length ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-panel/60">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs font-semibold uppercase tracking-[0.1em] text-text-dim">
                <th className="px-4 py-3">{L("person")}</th>
                {courses.map((c) => (
                  <th key={c.id} className="px-3 py-3">
                    {tr(c.title, lang)}
                  </th>
                ))}
                <th className="px-3 py-3">{L("last")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.key} className="border-b border-border/50 align-middle last:border-0 hover:bg-panel-hover/50">
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-text">
                      {p.name}
                      {p.staffRole === "lead" && (
                        <span className="rounded border border-accent/50 bg-accent/15 px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wider text-accent-hover">Lead</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-text-dim">
                      {p.code && <span className="font-mono text-cyan-300">{p.code}</span>}
                      {p.site && <span>{p.site}</span>}
                      {!p.code && <span>{L("others")}</span>}
                      {!p.account && (
                        <span className="inline-flex items-center gap-1 text-amber-300" title={L("noAccountHint")}>
                          <UserX size={12} /> {L("noAccount")}
                        </span>
                      )}
                    </div>
                  </td>
                  {courses.map((c) => (
                    <td key={c.id} className="px-3 py-3">
                      <Cell person={p} course={c} lang={lang} readOnly={!!viewAs} onReset={load} />
                    </td>
                  ))}
                  <td className="px-3 py-3 text-xs text-text-dim">{p.updatedAt ? new Date(p.updatedAt).toLocaleDateString() : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">{L("nobody")}</div>
      )}
      <p className="text-xs text-text-dim">{L("legend")}</p>
    </div>
  );
}

function Cell({ person, course, lang, readOnly, onReset }: { person: TeamPerson; course: Course; lang: Lang; readOnly: boolean; onReset: () => void }) {
  const L = (k: keyof typeof W) => W[k][lang];
  const p = courseProgress(course, person.lessons);
  const required = person.required.includes(course.id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const attempts = Object.entries(person.lessons)
    .filter(([k]) => k.startsWith(`${course.id}/`))
    .reduce((a, [, v]) => a + Math.max(0, (v.attempts || 1) - 1), 0);

  const reset = async () => {
    if (readOnly) return setErr(L("readOnly"));
    if (!window.confirm(`${person.name}: ${tr(course.title, lang)}. ${L("redoConfirm")}`)) return;
    setBusy(true);
    try {
      await resetTraining(person.key, course.id);
      onReset();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const body =
    p.state === "done" ? (
      <span className="inline-flex items-center gap-1 rounded-full border border-ok/40 bg-ok/10 px-2 py-0.5 text-xs font-semibold text-emerald-300">
        <Check size={12} /> {p.total}/{p.total}
      </span>
    ) : p.done + p.review === 0 ? (
      <span className={`text-xs ${required ? "text-amber-300" : "text-text-dim"}`}>{required ? `0/${p.total}` : "—"}</span>
    ) : (
      <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${p.review ? "border-warn/40 bg-warn/10 text-amber-200" : "border-border text-text"}`}>
        {p.review > 0 && <RotateCcw size={11} />}
        {p.done}/{p.total}
      </span>
    );

  return (
    <div className="flex items-center gap-1.5" title={attempts ? `${attempts} ${lang === "zh" ? "次答错后重试" : "retries after wrong answers"}` : undefined}>
      {required && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-label="required" />}
      {!required && <span className="h-1.5 w-1.5" />}
      {body}
      {p.done + p.review > 0 && (
        <button
          className="rounded p-1 text-text-dim opacity-60 transition hover:bg-input hover:text-text hover:opacity-100"
          onClick={() => void reset()}
          disabled={busy}
          title={L("redo")}
          aria-label={L("redo")}
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
        </button>
      )}
      {err && <span className="text-[0.65rem] text-red-300">{err}</span>}
    </div>
  );
}

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: "warn"; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-panel/60 px-4 py-3" title={hint}>
      <div className="text-sm text-text-muted">{label}</div>
      <div className={`text-2xl font-semibold ${tone === "warn" ? "text-amber-300" : "text-text"}`}>{value}</div>
    </div>
  );
}

/** One line per required course, for the Staff table and the like. */
export function TrainingChips({ person, courses, lang = "en" }: { person: TeamPerson | undefined; courses: Course[]; lang?: Lang }) {
  if (!person) return <span className="text-text-dim">—</span>;
  const req = courses.filter((c) => person.required.includes(c.id));
  if (!req.length) return <span className="text-text-dim">—</span>;
  return (
    <Link to="/training/team" className="flex flex-wrap gap-1" title={lang === "zh" ? "打开团队培训" : "Open team training"}>
      {req.map((c) => {
        const p = courseProgress(c, person.lessons);
        const tone =
          p.state === "done"
            ? "border-ok/40 bg-ok/10 text-emerald-300"
            : p.review
              ? "border-warn/40 bg-warn/10 text-amber-200"
              : p.done
                ? "border-border text-text"
                : "border-warn/30 text-amber-300";
        return (
          <span key={c.id} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${tone}`}>
            {p.state === "done" && <Check size={11} />}
            {tr(c.title, lang)} {p.state === "done" ? "" : `${p.done}/${p.total}`}
          </span>
        );
      })}
    </Link>
  );
}
