// Performance, for Leads and Devs: one card per person with what they
// recorded, how much was accepted, their breaks and their most common issue.
// Opening a person shows the same dashboard they see themselves.
//
// Data: GET /stats on ego-projects (the per-take ledger, kept current from
// the stations' take cards). Figures are computed in src/lib/performance.ts.

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Coffee, Loader2, RefreshCw, Users } from "lucide-react";
import { fetchStats, hasProjectsSession } from "../../lib/projectsApi";
import { fmtHours, reasonLabel, summarise, type PersonSummary, type StatsDoc } from "../../lib/performance";
import { PersonDashboard } from "../PersonDashboard";

const RANGES = [7, 14, 30, "all"] as const;
type Range = (typeof RANGES)[number];
const rangeLabel = (r: Range) => (r === "all" ? "All time" : `${r} days`);
const rangeSub = (r: Range) => (r === "all" ? "all time" : `last ${r} days`);

export function PerformanceBoard() {
  const [days, setDays] = useState<Range>(14);
  const [doc, setDoc] = useState<StatsDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [site, setSite] = useState("");
  const [project, setProject] = useState("");
  const [tests, setTests] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!hasProjectsSession()) {
      setError("Sign in to see performance.");
      return;
    }
    const to = new Date().toISOString().slice(0, 10);
    const from = days === "all" ? undefined : new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
    setLoading(true);
    fetchStats(days === "all" ? { all: true } : { from, to })
      .then((d) => {
        setDoc(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load performance"))
      .finally(() => setLoading(false));
  }, [days]);
  useEffect(load, [load]);

  const people = useMemo(() => (doc ? summarise(doc, { includeTests: tests, site: site || undefined, project: project || undefined }) : []), [doc, tests, site, project]);
  const sites = useMemo(() => [...new Set((doc?.operators || []).map((o) => o.site).concat((doc?.takes || []).map((t) => t.site || "")).filter(Boolean))].sort(), [doc]);
  const team = useMemo(() => {
    const takes = people.reduce((a, p) => a + p.takes, 0);
    const ok = people.reduce((a, p) => a + p.okTakes, 0);
    return {
      accepted: people.reduce((a, p) => a + p.acceptedSec, 0),
      recorded: people.reduce((a, p) => a + p.recordedSec, 0),
      takes,
      okPct: takes ? (100 * ok) / takes : null,
      active: people.filter((p) => p.takes > 0).length,
    };
  }, [people]);
  const person = people.find((p) => p.key === open);

  if (person) {
    return (
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn" onClick={() => setOpen(null)}>
            <ArrowLeft size={14} /> Everyone
          </button>
          <div>
            <div className="text-xl font-semibold text-text">{person.name}</div>
            <div className="text-sm text-text-muted">
              {[person.code, person.role === "lead" ? "Lead" : "Operator", person.site, person.stations.length ? `station ${person.stations.join(", ")}` : null].filter(Boolean).join(" · ")}
            </div>
          </div>
          <span className="ml-auto text-sm text-text-dim">{days === "all" ? "All time" : `Last ${days} days`}</span>
        </div>
        <PersonDashboard p={person} />
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-border bg-panel p-0.5">
          {RANGES.map((r) => (
            <button
              key={r}
              onClick={() => setDays(r)}
              className={`rounded-md px-3 py-1.5 text-sm ${days === r ? "bg-accent/20 text-accent-hover" : "text-text-muted hover:text-text"}`}
            >
              {rangeLabel(r)}
            </button>
          ))}
        </div>
        <select className="input-base !w-auto !py-1.5" value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">All sites</option>
          {sites.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select className="input-base !w-auto !py-1.5" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">All projects</option>
          {(doc?.projects || []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm text-text-muted">
          <input type="checkbox" checked={tests} onChange={(e) => setTests(e.target.checked)} /> Include TEST takes
        </label>
        <button className="btn ml-auto" onClick={load} disabled={loading}>
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</div>}
      {!doc && !error && (
        <div className="flex items-center gap-2 text-sm text-text-muted">
          <Loader2 size={14} className="animate-spin" /> Loading performance…
        </div>
      )}

      {doc && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Accepted footage" value={fmtHours(team.accepted)} sub={`of ${fmtHours(team.recorded)} recorded`} />
            <Stat label="Takes" value={team.takes.toLocaleString()} sub={rangeSub(days)} />
            <Stat label="Accepted" value={team.okPct == null ? "—" : `${Math.round(team.okPct)}%`} sub="of takes" />
            <Stat label="People recording" value={String(team.active)} sub={site || "all sites"} />
          </div>
          {!people.length && <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">No takes in this period.</div>}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {people.map((p) => (
              <PersonCard key={p.key} p={p} onOpen={() => setOpen(p.key)} />
            ))}
          </div>
          <p className="text-xs text-text-dim">
            Accepted means no project rule failed. Breaks are gaps of more than 15 minutes between takes (longer than 3 hours
            counts as off shift). Hand and calibration figures come from takes recorded on the updated stations.
          </p>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-border bg-panel/60 p-4">
      <div className="text-xs font-semibold uppercase tracking-wider text-text-dim">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-text">{value}</div>
      {sub && <div className="text-sm text-text-muted">{sub}</div>}
    </div>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function PersonCard({ p, onOpen }: { p: PersonSummary; onOpen: () => void }) {
  const peak = Math.max(...p.days.map((d) => d.recordedSec), 1);
  const top = p.issues[0];
  const okTone = p.acceptedPct == null ? "text-text" : p.acceptedPct >= 90 ? "text-emerald-300" : p.acceptedPct >= 75 ? "text-amber-300" : "text-red-300";
  const breakTone = p.breakSharePct == null ? "text-text" : p.breakSharePct <= 15 ? "text-text" : p.breakSharePct <= 25 ? "text-amber-300" : "text-red-300";
  return (
    <button type="button" onClick={onOpen} className="flex flex-col gap-3 rounded-xl border border-border bg-panel/60 p-4 text-left transition hover:border-accent/40">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 flex-shrink-0 place-items-center rounded-full border border-accent/40 bg-accent/15 text-sm font-semibold text-accent-hover">
          {initials(p.name)}
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2 truncate text-base font-semibold text-text">
            {p.name}
            {p.role === "lead" && (
              <span className="rounded border border-accent/50 bg-accent/15 px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wider text-accent-hover">
                Lead
              </span>
            )}
          </div>
          <div className="truncate text-sm text-text-muted">
            {[p.code, p.site, p.stations.length ? `station ${p.stations.join(", ")}` : null].filter(Boolean).join(" · ")}
          </div>
        </div>
      </div>
      <div className={`flex h-10 items-end ${p.days.length > 31 ? "gap-0" : "gap-[2px]"}`} title="Recorded per day (accepted in accent, to redo in red)">
        {p.days.map((d) => (
          <span key={d.date} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${d.date}: ${fmtHours(d.acceptedSec)} accepted, ${d.takes} takes`}>
            {d.recordedSec - d.acceptedSec > 0 && <span className="block rounded-t-sm bg-red-400/80" style={{ height: `${((d.recordedSec - d.acceptedSec) / peak) * 100}%` }} />}
            {d.acceptedSec > 0 && <span className="block bg-accent" style={{ height: `${(d.acceptedSec / peak) * 100}%` }} />}
            {!d.takes && <span className="block h-[2px] bg-input" />}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <div className="text-xs text-text-dim">Accepted</div>
          <div className="font-semibold tabular-nums text-text">{fmtHours(p.acceptedSec)}</div>
        </div>
        <div>
          <div className="text-xs text-text-dim">Takes OK</div>
          <div className={`font-semibold tabular-nums ${okTone}`}>{p.acceptedPct == null ? "—" : `${Math.round(p.acceptedPct)}%`}</div>
        </div>
        <div>
          <div className="flex items-center gap-1 text-xs text-text-dim">
            <Coffee size={11} /> Breaks
          </div>
          <div className={`font-semibold tabular-nums ${breakTone}`}>{p.breakSharePct == null ? "—" : `${Math.round(p.breakSharePct)}%`}</div>
        </div>
      </div>
      <div className="flex items-center gap-1.5 text-sm">
        {top ? (
          <>
            <AlertTriangle size={13} className="text-amber-300" />
            <span className="text-text-muted">Most common: {reasonLabel(top.id)}</span>
            <span className="text-text-dim">({top.count})</span>
          </>
        ) : (
          <span className="flex items-center gap-1.5 text-text-dim">
            <Users size={13} /> No recurring issues
          </span>
        )}
      </div>
    </button>
  );
}
