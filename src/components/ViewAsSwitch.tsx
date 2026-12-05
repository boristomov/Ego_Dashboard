import { useEffect, useRef, useState } from "react";
import { ChevronDown, Eye, Loader2, X } from "lucide-react";
import { useAuth } from "../context/Auth";
import { fetchRegistry, listAccounts, type Account } from "../lib/registryApi";
import type { Operator } from "../lib/registry";
import type { ViewAs } from "../lib/viewAs";

/**
 * Devs only: look at the dashboard as a Lead, an operator, a client or a
 * visitor sees it, to check each gets exactly what was meant. The Workers
 * answer as that role too, and refuse every change while a view is on.
 */
type Option = ViewAs & { hint?: string };

function useOptions(open: boolean) {
  const [opts, setOpts] = useState<{ leads: Option[]; operators: Option[]; clients: Option[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || opts) return;
    Promise.all([listAccounts({ asYourself: true }), fetchRegistry({ asYourself: true })])
      .then(([{ accounts }, reg]) => {
        const staff: Operator[] = ((reg as { operators?: Operator[] }).operators || []).filter((o) => o.state !== "retired");
        const byOp = new Map(staff.map((o) => [o.id, o]));
        const live = accounts.filter((a: Account) => !a.disabled);
        const leads: Option[] = live
          .filter((a) => a.role === "lead")
          .map((a) => {
            const p = a.operatorId ? byOp.get(a.operatorId) : undefined;
            return { role: "lead", label: `Lead · ${a.name}`, name: a.name, op: a.operatorId || null, hint: p ? `records as ${p.code}` : undefined };
          });
        // Everyone in Staff who records, with or without a dashboard account yet.
        const operators: Option[] = staff
          .filter((o) => (o.role || "operator") === "operator")
          .sort((a, b) => a.code.localeCompare(b.code))
          .map((o) => ({ role: "operator", label: `Operator · ${o.code} ${o.name}`, name: o.name, op: o.id, hint: o.site }));
        const clients: Option[] = live
          .filter((a) => a.role === "client")
          .map((a) => ({ role: "client", label: `Client · ${a.company || a.name}`, name: a.name, projects: a.projects || [], hint: (a.projects || []).join(", ") || "no projects" }));
        setOpts({ leads, operators, clients });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load the people to view as"));
  }, [open, opts]);
  return { opts, error };
}

export function ViewAsSwitch() {
  const { realSession, viewAs, setViewAs } = useAuth();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top: number; left: number; width: number } | null>(null);
  const { opts, error } = useOptions(open);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  // Fixed to the window, so the header's overflow never clips it on a narrow screen.
  const toggle = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) {
      const width = Math.min(320, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
      setAt({ top: r.bottom + 4, left, width });
    }
    setOpen((v) => !v);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  if (realSession?.role !== "dev") return null;

  const pick = (v: ViewAs | null) => {
    setOpen(false);
    setViewAs(v);
  };
  const Item = ({ o }: { o: Option | null }) => {
    const on = o ? viewAs?.label === o.label : !viewAs;
    return (
      <button
        type="button"
        onClick={() => pick(o ? { role: o.role, label: o.label, name: o.name, op: o.op ?? null, projects: o.projects } : null)}
        className={`flex w-full items-baseline justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-[0.8rem] ${
          on ? "bg-accent/15 text-text" : "text-text-muted hover:bg-panel-hover hover:text-text"
        }`}
      >
        <span className="truncate">{o ? o.label : "Dev (you)"}</span>
        {o?.hint && <span className="flex-shrink-0 text-[0.68rem] text-text-dim">{o.hint}</span>}
      </button>
    );
  };
  const Group = ({ title, items, empty }: { title: string; items: Option[]; empty?: string }) => (
    <div className="mt-2">
      <div className="px-2.5 pb-1 text-[0.6rem] font-semibold uppercase tracking-[0.16em] text-text-dim">{title}</div>
      {items.length ? items.map((o) => <Item key={o.label} o={o} />) : empty ? <p className="px-2.5 py-1 text-[0.72rem] text-text-dim">{empty}</p> : null}
    </div>
  );

  return (
    <div ref={box} className="relative">
      <button
        ref={btn}
        type="button"
        onClick={toggle}
        className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[0.72rem] font-medium transition ${
          viewAs ? "border-amber-400/50 bg-amber-400/10 text-amber-200" : "border-border bg-panel text-text-muted hover:text-text"
        }`}
        title="See the dashboard as another role sees it"
      >
        <Eye size={13} />
        <span className="hidden sm:inline">View as:</span>
        <span className="max-w-[10rem] truncate">{viewAs ? viewAs.label : "Dev"}</span>
        <ChevronDown size={12} />
      </button>
      {open && (
        <div
          style={at ? { top: at.top, left: at.left, width: at.width } : undefined}
          className="fixed z-[200] max-h-[70vh] overflow-y-auto rounded-lg border border-border bg-panel p-1.5 shadow-2xl"
        >
          <Item o={null} />
          <Group title="Lead" items={[{ role: "lead", label: "Lead", hint: "not linked to Staff" }, ...(opts?.leads || [])]} />
          {!opts && !error && (
            <div className="flex items-center gap-2 px-2.5 py-2 text-[0.72rem] text-text-dim">
              <Loader2 size={12} className="animate-spin" /> Loading people…
            </div>
          )}
          {error && <p className="px-2.5 py-2 text-[0.72rem] text-red-300">{error}</p>}
          {opts && (
            <>
              <Group title="Operator" items={opts.operators} empty="No operators in Staff yet" />
              <Group title="Client" items={opts.clients} empty="No client accounts" />
            </>
          )}
          <Group title="Not signed in" items={[{ role: "public", label: "Visitor", hint: "the public demo" }]} />
        </div>
      )}
    </div>
  );
}

/** The bar across the top while a view is on. */
export function ViewAsBanner() {
  const { viewAs, setViewAs, realSession } = useAuth();
  if (!viewAs || realSession?.role !== "dev") return null;
  return (
    <div className="flex flex-shrink-0 items-center justify-center gap-3 border-b border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-[0.75rem] text-amber-100">
      <Eye size={13} />
      <span>
        Viewing as <b>{viewAs.label}</b>: what they see, read-only. Saving is switched off.
      </span>
      <button type="button" onClick={() => setViewAs(null)} className="flex items-center gap-1 rounded border border-amber-400/50 px-2 py-0.5 hover:bg-amber-400/20">
        <X size={12} /> Back to Dev
      </button>
    </div>
  );
}
