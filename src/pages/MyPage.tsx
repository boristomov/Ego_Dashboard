import { useEffect, useMemo, useState } from "react";
import { Gauge, Loader2 } from "lucide-react";
import { useAuth } from "../context/Auth";
import { fetchStats } from "../lib/projectsApi";
import { summarise, type StatsDoc } from "../lib/performance";
import { PersonDashboard } from "../components/PersonDashboard";
import { MyTrainingCard } from "../components/training/MyTrainingCard";

/**
 * An operator's own dashboard: hours and takes against target, which takes
 * were accepted and why not, breaks, hand steadiness and calibration, and what
 * to work on. Only ever their own figures: the Worker filters by the person
 * the account is linked to.
 */
export function MyPage() {
  const { session } = useAuth();
  const [days, setDays] = useState<number | "all">(14);
  const [doc, setDoc] = useState<StatsDoc | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const to = new Date().toISOString().slice(0, 10);
    setDoc(null);
    const req =
      days === "all"
        ? { all: true, me: true }
        : { from: new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10), to, me: true };
    fetchStats(req)
      .then((d) => {
        setDoc(d);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load your figures"));
  }, [days]);

  const me = useMemo(() => (doc ? summarise(doc)[0] : undefined), [doc]);

  return (
    <div className="mx-auto grid max-w-5xl gap-5 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-12 w-12 place-items-center rounded-2xl border border-accent/30 bg-accent/10 text-accent-hover">
          <Gauge size={22} />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Hi {session?.name || "there"}</h1>
          <p className="text-sm text-text-muted">Your recording, {days === "all" ? "all time" : `the last ${days} days`}</p>
        </div>
        <div className="ml-auto flex rounded-lg border border-border bg-panel p-0.5">
          {([7, 14, 30, "all"] as const).map((r) => (
            <button
              key={r}
              onClick={() => setDays(r)}
              className={`rounded-md px-3 py-1.5 text-sm ${days === r ? "bg-accent/20 text-accent-hover" : "text-text-muted hover:text-text"}`}
            >
              {r === "all" ? "All time" : `${r} days`}
            </button>
          ))}
        </div>
      </div>
      <MyTrainingCard />
      {error && <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</div>}
      {!doc && !error && (
        <div className="flex items-center gap-2 text-sm text-text-muted">
          <Loader2 size={14} className="animate-spin" /> Loading your figures…
        </div>
      )}
      {doc && !me && <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-text-muted">No takes in this period yet.</div>}
      {me && <PersonDashboard p={me} />}
    </div>
  );
}
