import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Clock,
  Download,
  DownloadCloud,
  Eye,
  EyeOff,
  FlaskConical,
  HardDrive,
  ImageOff,
  KeyRound,
  Loader2,
  MapPin,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Timer,
  Trash2,
} from "lucide-react";
import { useAuth } from "../context/Auth";
import { SignInDialog } from "./admin/RegistryAuthBar";
import { Modal } from "./admin/formKit";
import { VideoPlayerModal } from "./VideoPlayerModal";
import { REGISTRY_WRITE_CONFIGURED } from "../lib/registryApi";
import {
  PROJECTS_CONFIGURED,
  ProjectsApiError,
  deleteProjectItem,
  fetchProject,
  hasProjectsSession,
  projectFileUrl,
  relabelProjectItem,
  relabelProjectSites,
  signInProjects,
  type ProjectCheck,
  type ProjectClip,
  type ProjectDoc,
  type ProjectFile,
  type ProjectTask,
  type SampleSession,
} from "../lib/projectsApi";
import { formatBytes, formatDateTime, formatDuration, formatHours } from "../lib/session";
import { COLLECTION_SITES, describeRules } from "../lib/registry";
import { badgeRank, fileBadge } from "../lib/projectFiles";
import { ProjectDownloadModal } from "./ProjectDownloadModal";
import { QaBadge, QaChecklist, QaStrip, checkLabel } from "./QaChecklist";
import { IntegrityPanel, IntegrityPills } from "./VideoIntegrityPanel";
import { itemFlagKey, matchesFlagFilter, useFlags, type FlagFilter } from "../context/Flags";
import { FlagNote, FlagsSignInHint, ReviewButtons, ReviewChips, flagFilterOptions, useMarkCounts } from "./FlagControl";

/** Reload the index (and its file grant) this long before the grant runs out. */
const GRANT_MARGIN_S = 15 * 60;

/** One card shape for both sets: a Wirestock clip or a sample take. */
export type Item = {
  id: string;
  title: string;
  subtitle: string;
  taskAsRecorded?: string | null;
  description?: string | null;
  start: Date | null;
  durationSec: number | null;
  station: string | null;
  resolution: string;
  fps: unknown;
  checksPassed?: boolean | null;
  checks?: ProjectCheck[];
  inDelivery?: boolean;
  preview?: string | null;
  thumb?: string | null;
  /** The folder the item's files sit in. */
  prefix: string;
  session: string;
  rawPrefix?: string | null;
  files: ProjectFile[];
  sample: boolean;
  relabel?: ProjectClip["relabel"];
  siteRelabel?: ProjectClip["site_relabel"];
  qa?: ProjectClip["qa"];
  /** Station takes (take.json): still uploading, and the worst check. */
  upload?: ProjectClip["upload"];
  verdict?: ProjectClip["verdict"];
  integrity?: ProjectClip["integrity"];
};

function fromClip(c: ProjectClip): Item {
  return {
    id: c.clip_id,
    title: c.task_name,
    subtitle: c.clip_id,
    taskAsRecorded: c.task_as_recorded && c.task_as_recorded !== c.task_name ? c.task_as_recorded : null,
    description: c.description,
    start: c.start_time_utc ? new Date(c.start_time_utc) : null,
    durationSec: c.duration_s,
    station: c.station,
    resolution: c.resolution,
    fps: c.fps,
    checksPassed: c.checks_passed,
    checks: c.checks,
    inDelivery: c.in_delivery,
    preview: c.preview,
    thumb: c.thumb,
    prefix: c.prefix,
    session: c.session,
    rawPrefix: c.raw_prefix,
    files: c.files,
    sample: false,
    relabel: c.relabel,
    siteRelabel: c.site_relabel,
    qa: c.qa,
    upload: c.upload,
    verdict: c.verdict,
    integrity: c.integrity,
  };
}

/**
 * A preview clip's first frame as a card picture, fetched only once the card is
 * near the screen: a video has no loading="lazy", and a hundred of them at once
 * held up the one being watched.
 */
function PreviewStill({ src, onError }: { src: string; onError: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((seen) => seen.some((x) => x.isIntersecting) && setNear(true), { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return (
    <video
      ref={ref}
      src={near ? src : undefined}
      preload="metadata"
      muted
      playsInline
      className="h-full w-full object-cover"
      onError={() => near && onError()}
    />
  );
}

/** What ended a station take, in words ("the Stop button (touch)", "pedal key Space", ...). */
function stoppedByText(by: { source: string; pointer?: string; key?: string }): string {
  const how = by.pointer === "touch" ? " (touch)" : by.pointer === "mouse" ? " (mouse or remote screen)" : "";
  switch (by.source) {
    case "button": return `the Stop button${how}`;
    case "panel": return `the panel's Stop button${how}`;
    case "key": return by.key ? `pedal / key ${by.key}` : "a pedal / key";
    case "gesture": return "the 🤟 gesture";
    case "shutdown": return "a recorder shutdown";
    case "api": return "the recorder API";
    default: return "unknown (older station software)";
  }
}

/** Why a station take shows its 15 s monitoring snippet instead of the full video. */
function stationFallbackNote(item: Item, hasFull: boolean): string {
  const ageDays = item.start ? (Date.now() - item.start.getTime()) / 86_400_000 : 0;
  const svo = item.files.some((f) => f.name === "recording.svo2");
  const why = !hasFull
    ? svo
      ? "this station saves in a format (SVO2) that browsers cannot play"
      : "the station has not uploaded it"
    : item.upload === "pending"
      ? "the station is still uploading it"
      : ageDays > 30
        ? "it is over 30 days old and has no playable copy"
        : "it could not be loaded";
  return `Full video unavailable: ${why}. Showing the 15 s monitoring snippet instead.`;
}

function fromSample(s: SampleSession): Item {
  return {
    id: s.session,
    title: s.task_name,
    subtitle: s.session,
    start: s.start_time_utc ? new Date(s.start_time_utc) : null,
    durationSec: s.duration_s,
    station: s.station ? `rig-${s.station}` : null,
    resolution: s.resolution,
    fps: s.fps,
    preview: s.preview,
    thumb: s.thumb,
    prefix: s.prefix,
    session: s.session,
    rawPrefix: s.raw_prefix,
    files: s.files,
    sample: true,
  };
}

const BADGE_TONE: Record<string, string> = {
  "MP4 L": "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
  "MP4 R": "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
  MCAP: "border-accent/50 bg-accent/15 text-accent-hover",
  SVO2: "border-info/50 bg-info/15 text-indigo-200",
  SIDECAR: "border-cyan-500/50 bg-cyan-500/10 text-cyan-300",
  META: "border-cyan-500/50 bg-cyan-500/10 text-cyan-300",
  CALIB: "border-cyan-500/50 bg-cyan-500/10 text-cyan-300",
};
const BADGE_DEFAULT = "border-slate-400/40 bg-slate-400/10 text-slate-300";

/**
 * "Client view" for screen-sharing on client calls: the browser exactly as a client login shows it.
 * Mirrors the projects Worker's viewIndex for clients: only the delivery's entries, without the
 * internal fields (INTERNAL_FIELDS in infra/projects/worker.js), and every admin-only control off.
 */
const CLIENT_VIEW_KEY = "egodash:projectClientView";
const CLIENT_HIDDEN_FIELDS = [
  "checks", "checks_passed", "sync", "quality_status", "interim", "capture_format", "raw_prefix", "task_as_recorded",
  "relabel", "in_delivery", "qa", "preview_dropped_pct",
];

function asClientDoc(doc: ProjectDoc): ProjectDoc {
  const strip = <T extends object>(list?: T[]) =>
    list
      ?.filter((e) => (e as { in_delivery?: boolean }).in_delivery !== false)
      .map((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !CLIENT_HIDDEN_FIELDS.includes(k))) as T);
  return { ...doc, admin: false, tasks: undefined, index: { ...doc.index, clips: strip(doc.index.clips), sessions: strip(doc.index.sessions) } };
}

/** Whether the links of `prev` can go on being used for `next` (same project and rights, not about to lapse). */
function grantStillGood(prev: ProjectDoc, next: ProjectDoc): boolean {
  return prev.project === next.project && prev.admin === next.admin && prev.grantExp - 2 * GRANT_MARGIN_S > Date.now() / 1000;
}

export function ProjectBrowser({ project, title }: { project: string; title: string }) {
  const { session, isAdmin } = useAuth();
  const [signedIn, setSignedIn] = useState(hasProjectsSession);
  const [rawDoc, setDoc] = useState<ProjectDoc | null>(null);
  const [clientView, setClientView] = useState(() => {
    try {
      return localStorage.getItem(CLIENT_VIEW_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleClientView = () =>
    setClientView((on) => {
      try {
        localStorage.setItem(CLIENT_VIEW_KEY, on ? "0" : "1");
      } catch {
        /* storage off: the switch still works for this page */
      }
      return !on;
    });
  // Everything below renders from `doc`: in client view, the client's version of it.
  const canSeeClientView = !!rawDoc?.admin;
  const asClient = clientView && canSeeClientView;
  const doc = useMemo(() => (rawDoc && asClient ? asClientDoc(rawDoc) : rawDoc), [rawDoc, asClient]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [showSignIn, setShowSignIn] = useState(false);
  const [search, setSearch] = useState("");
  const [task, setTask] = useState("");
  const [checks, setChecks] = useState<"all" | "pass" | "fail" | "delivery" | "unchecked">("all");
  const [failing, setFailing] = useState("");
  const [flagFilter, setFlagFilter] = useState<FlagFilter>("all");
  const flags = useFlags();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [showDownload, setShowDownload] = useState(false);
  const toggleSelected = useCallback(
    (id: string) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );

  const load = useCallback(async () => {
    if (!PROJECTS_CONFIGURED || !hasProjectsSession()) {
      setSignedIn(false);
      return;
    }
    setLoading(true);
    try {
      const next = await fetchProject(project);
      // Every answer carries a new grant, and every file link is built from it:
      // keep the one in use until it nears its end, or each refresh would change
      // the address of a video being watched (it starts over) and of every thumbnail.
      setDoc((prev) => (prev && grantStillGood(prev, next) ? { ...next, grant: prev.grant, grantExp: prev.grantExp } : next));
      setError(null);
      setEmpty(false);
    } catch (e) {
      if (e instanceof ProjectsApiError && e.status === 404) {
        setEmpty(true);
        setError(null);
        return;
      }
      if (e instanceof ProjectsApiError && e.status === 401) setSignedIn(false);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [project]);

  useEffect(() => {
    setDoc(null);
    setEmpty(false);
    if (signedIn) load();
  }, [signedIn, load]);

  // New takes arrive from the stations within minutes: refresh every 30 s
  // while the page is in front, and say how many arrived.
  const seen = useRef<Set<string> | null>(null);
  const [arrived, setArrived] = useState(0);
  useEffect(() => {
    if (!rawDoc) return;
    const ids = [...(rawDoc.index.clips || []).map((c) => c.clip_id), ...(rawDoc.index.sessions || []).map((x) => x.session)];
    if (seen.current) {
      const fresh = ids.filter((id) => !seen.current!.has(id)).length;
      if (fresh) setArrived((n) => n + fresh);
    }
    seen.current = new Set(ids);
  }, [rawDoc]);
  useEffect(() => {
    if (!signedIn) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [signedIn, load]);

  // File links ride on the grant; renew it before it lapses.
  useEffect(() => {
    if (!doc) return;
    const ms = (doc.grantExp - GRANT_MARGIN_S) * 1000 - Date.now();
    const id = window.setTimeout(load, Math.max(10_000, ms));
    return () => window.clearTimeout(id);
  }, [doc, load]);

  const removeItem = useCallback((id: string) => {
    setSelected((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setDoc((d) =>
      d && {
        ...d,
        index: {
          ...d.index,
          clips: d.index.clips?.filter((c) => c.clip_id !== id),
          sessions: d.index.sessions?.filter((s) => s.session !== id),
        },
      },
    );
  }, []);

  const replaceClip = useCallback((entry: ProjectClip) => {
    setDoc((d) =>
      d && {
        ...d,
        index: {
          ...d.index,
          clips: d.index.clips?.map((c) => (c.clip_id === entry.clip_id ? { ...entry, in_delivery: c.in_delivery } : c)),
        },
      },
    );
  }, []);

  const items = useMemo<Item[]>(() => {
    if (!doc) return [];
    // Newest recordings first.
    const newest = (a: Item, b: Item) => (b.start?.getTime() ?? 0) - (a.start?.getTime() ?? 0);
    return [...(doc.index.clips ?? []).map(fromClip), ...(doc.index.sessions ?? []).map(fromSample)].sort(newest);
  }, [doc]);

  const tasks = useMemo(() => [...new Set(items.map((i) => i.title))].sort(), [items]);
  const hasChecks = !!doc?.admin && items.some((i) => i.checks);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (task && i.title !== task) return false;
      if (!asClient && checks === "pass" && i.checksPassed !== true) return false;
      if (!asClient && checks === "fail" && i.checksPassed !== false) return false;
      if (!asClient && checks === "delivery" && !i.inDelivery) return false;
      if (!asClient && checks === "unchecked" && i.checks?.length) return false;
      if (!asClient && failing && !i.checks?.some((c) => c.id === failing && c.ok === false)) return false;
      if (q && !`${i.title} ${i.subtitle} ${i.description ?? ""}`.toLowerCase().includes(q)) return false;
      if (flags.enabled && !asClient && !matchesFlagFilter(flagFilter, itemFlagKey(project, i), flags)) return false;
      return true;
    });
  }, [items, search, task, checks, failing, flags, flagFilter, project, asClient]);

  // Which checks fail, and on how many recordings: the QA summary's chips.
  const failCounts = useMemo(() => {
    const n = new Map<string, number>();
    for (const i of items) for (const c of i.checks ?? []) if (c.ok === false) n.set(c.id, (n.get(c.id) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  const flagKeys = useMemo(() => items.map((i) => itemFlagKey(project, i)), [items, project]);
  const markCounts = useMarkCounts(flagKeys);

  const stats = useMemo(() => {
    let sec = 0;
    let bytes = 0;
    let passing = 0;
    for (const i of shown) {
      sec += i.durationSec ?? 0;
      bytes += i.files.reduce((n, f) => n + (f.bytes || 0), 0);
      if (i.checksPassed) passing++;
    }
    return { sec, bytes, passing };
  }, [shown]);

  const picked = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected]);
  const [showSite, setShowSite] = useState(false);
  const allShownSelected = shown.length > 0 && shown.every((i) => selected.has(i.id));

  if (!PROJECTS_CONFIGURED) {
    return (
      <div className="panel p-6 text-sm text-text-muted">
        Project deliveries are not deployed yet (no <code>VITE_PROJECTS_ENDPOINT</code>).
      </div>
    );
  }

  if (!signedIn) {
    return (
      <div className="panel flex flex-col items-start gap-3 p-6">
        <div className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck size={18} className="text-accent-hover" /> Sign in to open {title}
        </div>
        <p className="max-w-2xl text-sm text-text-muted">
          {isAdmin
            ? "Project deliveries use the same sign-in as Data operations and Monitoring."
            : "Enter your password again to open your project's recordings."}
        </p>
        {isAdmin ? (
          REGISTRY_WRITE_CONFIGURED ? (
            <button type="button" className="btn btn-accent" onClick={() => setShowSignIn(true)}>
              <KeyRound size={15} /> Sign in
            </button>
          ) : (
            <p className="text-sm text-amber-300">The registry Worker, which handles admin sign-in, is not deployed.</p>
          )
        ) : session ? (
          <ClientReauth email={session.email} onDone={() => setSignedIn(true)} />
        ) : null}
        {showSignIn && (
          <SignInDialog
            title={`Sign in to open ${title}`}
            onClose={() => setShowSignIn(false)}
            onSuccess={() => {
              setShowSignIn(false);
              setSignedIn(true);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {doc && (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-base font-semibold">
              {doc.index.title}
              {items.some((i) => i.sample) && <SampleChip />}
            </div>
            {doc.index.subtitle && <p className="mt-0.5 text-[0.78rem] text-text-muted">{doc.index.subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 text-[0.7rem] text-text-dim">
            <span>Updated {formatDateTime(new Date(doc.index.updated_at))}</span>
            <button
              type="button"
              className="btn !border-accent/40 !text-accent-hover hover:!bg-accent/10"
              onClick={() => setShowDownload(true)}
              disabled={!(picked.length || shown.length)}
              title={picked.length ? "Download the selected recordings" : "Download every recording shown"}
            >
              <DownloadCloud size={13} />
              {picked.length ? "Download selected" : "Download all"}
              <span className="ml-0.5 rounded-full bg-accent/20 px-1.5 text-[0.6rem] font-semibold tabular-nums">
                {picked.length || shown.length}
              </span>
            </button>
            {doc.admin && !asClient && (
              <button
                type="button"
                className="btn"
                onClick={() => setShowSite(true)}
                disabled={!(picked.length || shown.length)}
                title={picked.length ? "Correct the site of the selected recordings" : "Correct the site of every recording shown"}
              >
                <MapPin size={13} /> Set site
              </button>
            )}
            {canSeeClientView && (
              <button
                type="button"
                className={asClient ? "btn-accent" : "btn"}
                onClick={toggleClientView}
                aria-pressed={asClient}
                title={asClient ? "Showing what the client sees. Click to show checks, flags and admin controls again." : "Show the page as the client sees it: no checks, warnings, flags or admin controls (for screen-sharing)"}
                aria-label={asClient ? "Show admin details" : "Show as the client sees it"}
              >
                {asClient ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            )}
            <button type="button" className="btn" onClick={load} disabled={loading}>
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
            </button>
          </div>
        </div>
      )}

      {arrived > 0 && (
        <button
          type="button"
          onClick={() => setArrived(0)}
          className="self-start rounded-full border border-accent/50 bg-accent/15 px-3 py-1 text-sm font-semibold text-accent-hover"
          title="Takes that arrived from the stations since you opened this page. Click to dismiss."
        >
          {arrived} new take{arrived === 1 ? "" : "s"} just arrived
        </button>
      )}

      {doc && describeRules(doc.meta?.rules).length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-panel/60 px-3 py-2 text-sm">
          <span className="mr-1 font-semibold text-text-muted">Project rules{doc.meta?.version ? ` (v${doc.meta.version})` : ""}:</span>
          {describeRules(doc.meta?.rules).map((r) => (
            <span key={r} className="rounded-md border border-border bg-input/60 px-2 py-0.5 text-xs text-text-muted">
              {r}
            </span>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={items.some((i) => i.sample) ? "Takes" : "Recordings"} value={shown.length.toLocaleString()} />
        <Stat label="Footage" value={formatHours(stats.sec)} />
        <Stat label="Size" value={formatBytes(stats.bytes)} />
        {hasChecks ? (
          <Stat label="All checks pass" value={`${stats.passing} / ${shown.length}`} />
        ) : items.some((i) => i.sample) ? (
          <Stat label="Frame rate" value={items[0]?.fps ? `${String(items[0].fps)} fps` : "—"} />
        ) : (
          <Stat label="Resolution" value={items[0]?.resolution ?? "—"} />
        )}
      </div>

      {hasChecks && !asClient && failCounts.length > 0 && (
        <div className="panel flex flex-wrap items-center gap-1.5 px-3 py-2 text-[0.72rem]">
          <span className="mr-1 font-semibold uppercase tracking-wider text-text-muted">Most common failures</span>
          {failCounts.slice(0, 8).map(([id, n]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFailing((f) => (f === id ? "" : id))}
              className={`rounded-md border px-2 py-0.5 transition ${
                failing === id ? "border-red-400 bg-red-500/30 text-white" : "border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20"
              }`}
              title={failing === id ? "Show every recording again" : `Show only the recordings failing ${checkLabel(id)}`}
            >
              {checkLabel(id)} <span className="font-mono tabular-nums">{n}</span>
            </button>
          ))}
        </div>
      )}

      <div className="panel flex flex-wrap items-center gap-2 p-3">
        <label className="relative min-w-[14rem] flex-1">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-dim" />
          <input
            className="input-base !py-1.5 !pl-8"
            placeholder="Search task, id or description"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <select className="input-base !w-auto !py-1.5" value={task} onChange={(e) => setTask(e.target.value)}>
          <option value="">All tasks</option>
          {tasks.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        {hasChecks && (
          <select className="input-base !w-auto !py-1.5" value={checks} onChange={(e) => setChecks(e.target.value as typeof checks)}>
            <option value="all">All recordings</option>
            <option value="pass">All checks pass</option>
            <option value="fail">Some checks fail</option>
            {items.some((i) => !i.checks?.length && !i.sample) && <option value="unchecked">QA not run yet</option>}
            {items.some((i) => i.inDelivery) && <option value="delivery">In client delivery</option>}
          </select>
        )}
        {hasChecks && !asClient && failCounts.length > 0 && (
          <select className="input-base !w-auto !py-1.5" value={failing} onChange={(e) => setFailing(e.target.value)} aria-label="Failing check">
            <option value="">Any check</option>
            {failCounts.map(([id, n]) => (
              <option key={id} value={id}>
                Fails: {checkLabel(id)} ({n})
              </option>
            ))}
          </select>
        )}
        {flags.enabled && !asClient && (
          <select
            className="input-base !w-auto !py-1.5"
            value={flagFilter}
            onChange={(e) => setFlagFilter(e.target.value as FlagFilter)}
            aria-label="Filter by review"
          >
            {flagFilterOptions(markCounts, items.length).map((o) => (
              <option key={o.value} value={o.value}>
                {o.value === "all" ? "Reviewed or not" : o.label}
              </option>
            ))}
          </select>
        )}
        {!asClient && <FlagsSignInHint />}
        <button
          type="button"
          className="btn !py-1.5"
          disabled={!shown.length}
          onClick={() =>
            setSelected((prev) => {
              const next = new Set(prev);
              for (const i of shown) {
                if (allShownSelected) next.delete(i.id);
                else next.add(i.id);
              }
              return next;
            })
          }
        >
          {allShownSelected ? "Unselect shown" : "Select shown"}
        </button>
        {picked.length > 0 && (
          <button type="button" className="btn !py-1.5" onClick={() => setSelected(new Set())}>
            Clear selection ({picked.length})
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-md border border-err/30 bg-err/10 px-3 py-2 text-[0.8rem] text-err">
          <AlertCircle size={14} /> {error}
        </div>
      )}

      {!doc && loading ? (
        <div className="grid place-items-center py-20 text-sm text-text-muted">
          <div className="flex items-center gap-2">
            <Loader2 size={16} className="animate-spin" /> Loading {title}…
          </div>
        </div>
      ) : (doc && shown.length === 0) || (!doc && empty) ? (
        <div className="rounded-md border border-border bg-panel p-8 text-center text-text-muted">
          {items.length ? "No recordings match the filters." : "Nothing published here yet."}
        </div>
      ) : (
        doc && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {shown.map((i) => (
              <ItemCard
                // A station take's id changes once its station is known; its folder does not,
                // so a video being watched stays open.
                key={i.prefix.startsWith("legacy:") ? i.prefix : i.id}
                item={i}
                doc={doc}
                showRecordedAs={isAdmin && !asClient}
                onDeleted={removeItem}
                onRelabeled={replaceClip}
                selected={selected.has(i.id)}
                onToggle={toggleSelected}
              />
            ))}
          </div>
        )
      )}

      {showDownload && doc && (
        <ProjectDownloadModal
          doc={doc}
          title={title}
          items={picked.length ? picked : shown}
          scope={picked.length ? "selected" : "shown"}
          onClose={() => setShowDownload(false)}
        />
      )}

      {showSite && doc && (
        <SiteRelabelModal
          project={project}
          items={(picked.length ? picked : shown).filter((i) => !i.sample)}
          scope={picked.length ? "selected" : "shown"}
          onDone={(entries) => {
            for (const e of entries) replaceClip(e);
          }}
          onClose={() => setShowSite(false)}
        />
      )}
    </div>
  );
}

/** Admins: set the site of many recordings at once (the station's site menu was wrong). */
function SiteRelabelModal({
  project,
  items,
  scope,
  onDone,
  onClose,
}: {
  project: string;
  items: Item[];
  scope: "selected" | "shown";
  onDone: (entries: ProjectClip[]) => void;
  onClose: () => void;
}) {
  const [site, setSite] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<number | null>(null);
  const now = useMemo(() => {
    const n = new Map<string, number>();
    for (const i of items) {
      const s = i.qa?.site || "no site";
      n.set(s, (n.get(s) ?? 0) + 1);
    }
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);
  const toChange = site ? items.filter((i) => (i.qa?.site || "") !== site).length : 0;
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      let changed = 0;
      const ids = items.map((i) => i.id);
      for (let k = 0; k < ids.length; k += 500) {
        const r = await relabelProjectSites(project, ids.slice(k, k + 500), site);
        onDone(r.entries);
        changed += r.changed;
      }
      setResult(changed);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Set site" subtitle={`${items.length} recording${items.length === 1 ? "" : "s"} ${scope}`} icon={MapPin} onClose={busy ? () => {} : onClose} width="max-w-lg">
      <div className="flex flex-col gap-3 px-5 py-4 text-[0.8rem] text-text-muted">
        <p>
          Now: {now.map(([s, n]) => `${n} ${s}`).join(" · ")}
        </p>
        <label className="flex flex-col gap-1">
          <span>Where these were recorded</span>
          <select className="input-base" value={site} onChange={(e) => setSite(e.target.value)} disabled={busy || result !== null} autoFocus>
            <option value="">Choose a site…</option>
            {COLLECTION_SITES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <p className="text-[0.72rem] text-text-dim">
          The site check is judged again against the project's sites. Each recording keeps a note of the site it had and
          who changed it; clients never see the note.
        </p>
        {error && (
          <div className="flex items-center gap-2 rounded-md border border-err/30 bg-err/10 px-3 py-2 text-err">
            <AlertCircle size={14} /> {error}
          </div>
        )}
        {result !== null && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-300">
            {result} recording{result === 1 ? "" : "s"} now say {site}.
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            {result !== null ? "Close" : "Cancel"}
          </button>
          {result === null && (
            <button type="button" className="btn-accent" onClick={() => void apply()} disabled={!site || !toChange || busy}>
              {busy ? <Loader2 size={14} className="animate-spin" /> : <MapPin size={14} />}
              {site ? ` Set ${toChange} to ${site}` : " Set site"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function ClientReauth({ email, onDone }: { email: string; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await signInProjects(email, password);
          onDone();
        } catch (err) {
          setError(err instanceof ProjectsApiError && err.status === 401 ? "Wrong password." : String((err as Error).message));
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        type="password"
        className="input-base !w-56 !py-1.5"
        placeholder="Password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <button type="submit" className="btn btn-accent" disabled={busy || !password}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />} Open
      </button>
      {error && <span className="text-[0.75rem] text-err">{error}</span>}
    </form>
  );
}

function TaskPicker({
  project,
  item,
  tasks,
  onDone,
}: {
  project: string;
  item: Item;
  tasks: ProjectTask[];
  onDone: (entry: ProjectClip | null) => void;
}) {
  const [choice, setChoice] = useState(item.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = tasks.some((t) => t.name === item.title) ? tasks : [{ name: item.title }, ...tasks];
  const save = async () => {
    if (choice === item.title) return onDone(null);
    setBusy(true);
    setError(null);
    try {
      onDone((await relabelProjectItem(project, item.id, choice)).entry);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <select
          autoFocus
          className="input-base !w-auto min-w-0 flex-1 !py-1 text-[0.78rem]"
          value={choice}
          disabled={busy}
          onChange={(e) => setChoice(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            if (e.key === "Escape") onDone(null);
          }}
          aria-label="Task"
        >
          {names.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-accent !px-2 !py-1 text-[0.7rem]" disabled={busy} onClick={() => void save()}>
          {busy ? <Loader2 size={12} className="animate-spin" /> : "Save"}
        </button>
        <button type="button" className="btn !px-2 !py-1 text-[0.7rem]" disabled={busy} onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
      {error && <span className="text-[0.65rem] text-err">{error}</span>}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="panel px-4 py-3">
      <div className="text-[0.62rem] font-semibold uppercase tracking-widest text-text-muted">{label}</div>
      <div className="mt-1 text-xl font-bold tabular-nums text-text">{value}</div>
    </div>
  );
}

function SampleChip() {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-950/70 px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wider text-amber-200"
      title="Takes from the same rigs. Not part of the Wirestock delivery."
    >
      <FlaskConical size={10} /> Sample data
    </span>
  );
}

const ItemCard = memo(function ItemCard({
  item,
  doc,
  showRecordedAs,
  onDeleted,
  onRelabeled,
  selected,
  onToggle,
}: {
  item: Item;
  doc: ProjectDoc;
  showRecordedAs: boolean;
  onDeleted: (id: string) => void;
  onRelabeled: (entry: ProjectClip) => void;
  selected: boolean;
  onToggle: (id: string) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [thumbBroken, setThumbBroken] = useState(false);
  const [previewBroken, setPreviewBroken] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [relabeling, setRelabeling] = useState(false);
  const canRelabel = doc.admin && !item.sample && !!doc.tasks?.length;
  const bytes = item.files.reduce((n, f) => n + (f.bytes || 0), 0);
  const main = item.files.find((f) => fileBadge(f.name, item.id) === "MP4 L");
  // A take straight from a station: its preview is the 15 s monitoring snippet,
  // so the browser plays the full left-eye video and keeps the snippet as a fallback.
  const fromStation = item.prefix.startsWith("raw:") || item.prefix.startsWith("legacy:");
  const fullKey = main && !item.sample ? `${item.prefix}/${main.name}` : null;
  const canPlay = !!item.preview || !!fullKey;
  const flagKey = itemFlagKey(doc.project, item);

  return (
    <div
      className={`group flex flex-col overflow-hidden rounded-xl border-2 bg-panel transition ${
        selected
          ? "border-accent/70"
          : doc.admin && (item.verdict === "fail" || item.checksPassed === false)
            ? "border-red-500/45 hover:border-red-400/70"
            : doc.admin && (item.verdict === "warn" || item.checks?.some((c) => c.status === "warn"))
              ? "border-amber-400/40 hover:border-amber-300/70"
              : "border-border hover:border-text-muted"
      }`}
    >
      <div
        className={`relative aspect-video w-full overflow-hidden bg-black ${canPlay ? "cursor-pointer" : ""}`}
        onClick={() => canPlay && setPlaying(true)}
        role={canPlay ? "button" : undefined}
        aria-label={canPlay ? `Play ${item.subtitle}` : undefined}
      >
        {item.thumb && !thumbBroken ? (
          <img
            src={projectFileUrl(doc, item.thumb)}
            alt={item.subtitle}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition group-hover:scale-[1.02]"
            onError={() => setThumbBroken(true)}
          />
        ) : item.preview && !previewBroken ? (
          // Takes straight from the stations have a preview clip before their
          // thumbnail: its first frame stands in (preload="metadata" fetches only a little).
          <PreviewStill src={`${projectFileUrl(doc, item.preview)}#t=0.5`} onError={() => setPreviewBroken(true)} />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-input text-text-dim">
            <ImageOff size={26} />
          </div>
        )}
        {canPlay && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/0 transition group-hover:bg-black/30">
            <div className="grid h-12 w-12 place-items-center rounded-full border-2 border-white/70 bg-black/40 text-white opacity-0 transition group-hover:opacity-100">
              <Play size={20} className="ml-0.5" strokeWidth={2} />
            </div>
          </div>
        )}
        <div className="absolute left-2 top-2 flex gap-1">
          {item.sample ? (
            <SampleChip />
          ) : doc.admin ? (
            <QaBadge checks={item.checks} />
          ) : null}
          {doc.admin && item.upload === "pending" && (
            <span
              className="inline-flex items-center gap-1 rounded-md border border-white/25 bg-black/60 px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wider text-white/90 backdrop-blur"
              title="Just recorded: the station is still uploading the files. The checks may change when the upload completes."
            >
              <Loader2 size={10} className="animate-spin" /> Uploading
            </span>
          )}
          {doc.admin && item.inDelivery && (
            <span className="inline-flex items-center gap-1 rounded-md border border-sky-400/50 bg-sky-500/25 px-2 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wider text-sky-100 backdrop-blur">
              Client delivery
            </span>
          )}
          {doc.admin && <ReviewChips flagKey={flagKey} />}
        </div>
        {(!item.sample || !!item.fps) && (
          <div className="absolute bottom-2 left-2">
            <span className="rounded-md border border-white/15 bg-black/55 px-1.5 py-0.5 font-mono text-[0.6rem] text-white/90 backdrop-blur">
              {item.sample
                ? `${String(item.fps)} fps`
                : `${item.resolution}${item.fps ? ` · ${String(item.fps)} fps` : ""} · stereo`}
            </span>
          </div>
        )}
        {item.durationSec != null && (
          <div className="absolute bottom-2 right-2">
            <span className="rounded-md border border-white/15 bg-black/55 px-1.5 py-0.5 font-mono text-[0.62rem] text-white/90 backdrop-blur">
              {formatDuration(item.durationSec)}
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 px-3 py-2.5">
        <div className="flex items-start gap-2">
          <button
            type="button"
            role="checkbox"
            aria-checked={selected}
            aria-label={`Select ${item.subtitle} for download`}
            title={selected ? "Remove from the download" : "Add to the download"}
            onClick={() => onToggle(item.id)}
            className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border text-[0.62rem] font-bold transition ${
              selected ? "border-accent bg-accent text-bg" : "border-text-dim hover:border-accent"
            }`}
          >
            {selected ? "✓" : ""}
          </button>
          <div className="min-w-0 flex-1">
            {relabeling && doc.tasks ? (
              <TaskPicker
                project={doc.project}
                item={item}
                tasks={doc.tasks}
                onDone={(entry) => {
                  setRelabeling(false);
                  if (entry) onRelabeled(entry);
                }}
              />
            ) : canRelabel ? (
              <button
                type="button"
                className="block max-w-full truncate text-left text-[0.85rem] font-semibold text-text decoration-dotted underline-offset-2 hover:text-accent-hover hover:underline"
                title={`${item.title}: click to change the task`}
                onClick={() => setRelabeling(true)}
              >
                {item.title}
              </button>
            ) : (
              <div className="truncate text-[0.85rem] font-semibold text-text" title={item.title}>
                {item.title}
              </div>
            )}
            {doc.admin && item.relabel && (
              <div className="mt-0.5 text-[0.65rem] text-sky-300" title={item.relabel.by ? `by ${item.relabel.by}` : undefined}>
                Relabelled{item.relabel.from ? ` from “${item.relabel.from}”` : ""}; updating its files
              </div>
            )}
            <div className="mt-0.5 truncate font-mono text-[0.68rem] text-text-muted">{item.subtitle}</div>
            {showRecordedAs && item.taskAsRecorded && (
              <div className="mt-0.5 text-[0.65rem] text-amber-300">Recorded as “{item.taskAsRecorded}”</div>
            )}
            {doc.admin && <FlagNote flagKey={flagKey} />}
          </div>
          {doc.admin && <ReviewButtons flagKey={flagKey} label={`${item.title} · ${item.subtitle}`} />}
          {doc.admin && (
            <button
              type="button"
              className="btn shrink-0 !px-1.5 !py-1 text-text-dim hover:border-err/60 hover:text-err disabled:opacity-40"
              onClick={() => setDeleting(true)}
              disabled={!item.rawPrefix}
              title={item.rawPrefix ? "Delete this recording everywhere" : "Not deletable until the publisher records its raw folder"}
              aria-label={`Delete ${item.subtitle}`}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.65rem] text-text-dim">
          <span className="inline-flex items-center gap-1">
            <Clock size={10} /> {formatDateTime(item.start)}
          </span>
          <span className="inline-flex items-center gap-1">
            <Timer size={10} /> {formatDuration(item.durationSec)}
          </span>
          <span className="inline-flex items-center gap-1">
            <HardDrive size={10} /> {formatBytes(bytes)}
          </span>
          {item.station && <span>{item.station}</span>}
        </div>

        {item.description && (
          <p
            className={`text-[0.74rem] leading-relaxed text-text-muted ${expanded ? "" : "line-clamp-4"} cursor-pointer`}
            onClick={() => setExpanded((x) => !x)}
            title={expanded ? undefined : "Show the full description"}
          >
            {item.description}
          </p>
        )}

        {doc.admin && !item.sample && (
          <div className="flex flex-col gap-1.5">
            {item.integrity && (
              <details className="rounded-md border border-border bg-input/40 px-2 py-1 text-[0.74rem]">
                <summary className="flex cursor-pointer select-none flex-wrap items-center gap-1.5 text-text-muted">
                  <span>Delivered video</span>
                  <IntegrityPills v={item.integrity} compact />
                </summary>
                <div className="mt-2">
                  <IntegrityPanel v={item.integrity} narrow />
                </div>
              </details>
            )}
            <QaStrip checks={item.checks} durationSec={item.durationSec} hasVideoCheck={!!item.integrity} />
            {item.qa && (item.qa.site || item.qa.operator || item.qa.stopped_by) && (
              <div className="text-[0.66rem] text-text-dim">
                {item.qa.site && <>Site {item.qa.site}{item.siteRelabel?.from && item.siteRelabel.from !== item.qa.site ? ` (was ${item.siteRelabel.from})` : ""}</>}
                {item.qa.site && item.qa.operator && " · "}
                {item.qa.operator && <>operator {item.qa.operator}</>}
                {item.qa.stopped_by && <>{(item.qa.site || item.qa.operator) && " · "}stopped by {stoppedByText(item.qa.stopped_by)}</>}
              </div>
            )}
            <QaChecklist checks={item.checks} />
          </div>
        )}

        <div className="mt-auto flex flex-wrap gap-1 pt-1">
          {item.files
            .map((f) => ({ f, label: fileBadge(f.name, item.id) }))
            .sort((a, b) => badgeRank(a.label) - badgeRank(b.label))
            .map(({ f, label }) => (
              <a
                key={f.name}
                href={projectFileUrl(doc, `${item.prefix}/${f.name}`, true)}
                target="_blank"
                rel="noopener"
                title={`${f.label || f.name} · ${formatBytes(f.bytes)}${f.sha256 ? `\nsha256 ${f.sha256}` : ""}`}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-wider transition hover:brightness-125 hover:saturate-150 ${BADGE_TONE[label] ?? BADGE_DEFAULT}`}
              >
                {label}
                <Download size={10} strokeWidth={3} className="opacity-60" />
              </a>
            ))}
        </div>
      </div>

      {playing && (item.preview || fullKey) && (
        <VideoPlayerModal
          src={projectFileUrl(doc, item.preview || fullKey!)}
          fullSrc={fullKey ? projectFileUrl(doc, fullKey) : undefined}
          fullOnly={fromStation}
          fallbackNote={fromStation ? stationFallbackNote(item, !!fullKey) : undefined}
          downloadSrc={main ? projectFileUrl(doc, `${item.prefix}/${main.name}`, true) : undefined}
          downloadBytes={main?.bytes ?? 0}
          title={item.title}
          subtitle={`${item.subtitle}  ·  ${formatDuration(item.durationSec)}${item.sample ? "  ·  sample data" : ""}`}
          onClose={() => setPlaying(false)}
        />
      )}

      {deleting && (
        <DeleteDialog
          item={item}
          project={doc.project}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            setDeleting(false);
            onDeleted(item.id);
          }}
        />
      )}
    </div>
  );
});

function DeleteDialog({
  item,
  project,
  onClose,
  onDeleted,
}: {
  item: Item;
  project: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const armed = typed.trim() === item.session;

  return (
    <Modal title="Delete recording" subtitle={`${item.title} · ${item.subtitle}`} icon={Trash2} onClose={busy ? () => {} : onClose} width="max-w-lg">
      <form
        className="flex flex-col gap-3 px-5 py-4 text-[0.8rem] text-text-muted"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!armed) return;
          setBusy(true);
          setError(null);
          try {
            await deleteProjectItem(project, item.id);
            onDeleted();
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setBusy(false);
          }
        }}
      >
        <p>This removes the recording from the buckets:</p>
        <ul className="ml-4 list-disc space-y-1 font-mono text-[0.72rem] text-text">
          <li>raw: {item.rawPrefix}/</li>
          {item.prefix.startsWith("raw:") ? (
            <li>
              {project}: play/{item.prefix.slice("raw:".length)}/ (playable copy, if any)
            </li>
          ) : !item.prefix.startsWith("legacy:") ? (
            <li>
              {project}: {item.prefix}/
            </li>
          ) : null}
        </ul>
        <p>
          It disappears from this project for everyone, the publisher will not bring it back, and the station drops its
          local copy instead of uploading it again. The files stay in the buckets' version history for 90 days, so AWS
          can still restore them until then.
        </p>
        {item.upload === "pending" && (
          <p className="text-amber-300">
            The station has not finished uploading this take. If it uploads it later, the take stays out of this project
            and out of the delivery, but the files land in the raw bucket again.
          </p>
        )}
        <label className="flex flex-col gap-1">
          <span>
            Type the session id <span className="font-mono text-text">{item.session}</span> to confirm
          </span>
          <input
            className="input-base font-mono"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            disabled={busy}
          />
        </label>
        {error && (
          <div className="flex items-center gap-2 rounded-md border border-err/30 bg-err/10 px-3 py-2 text-err">
            <AlertCircle size={14} /> {error}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn border-err/60 bg-err/15 text-err hover:bg-err/25 disabled:opacity-40"
            disabled={!armed || busy}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Delete everywhere
          </button>
        </div>
      </form>
    </Modal>
  );
}

