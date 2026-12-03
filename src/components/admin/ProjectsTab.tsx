// Projects: what is being collected, for whom, under which rules, on which
// stations, and where it is stored.
//
// A project is a registry record (v3). Stations get one through an assignment
// with a projectId, normally locked, so the station screen shows the project as
// set by Data operations and offers only its tasks. Rules are the contract every
// take is checked against; takes stamp the project version they were made under.
//
// Documents (contract, SOP, checklist, taxonomy) are uploaded to
// projects/<id>/docs/ through the projects Worker; the project folder's other
// files (index.json, delivery.json, ...) are listed as artifacts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Briefcase,
  Database,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  LockOpen,
  MapPin,
  Monitor,
  Pencil,
  Plus,
  Upload,
} from "lucide-react";
import {
  activeAssignments,
  assignmentFor,
  COLLECTION_SITES,
  describeRules,
  WIRESTOCK_RULES,
  type Assignment,
  type Project,
  type ProjectRules,
  type ProjectState,
  type Registry,
} from "../../lib/registry";
import { deleteRecord, saveRecord } from "../../lib/registryApi";
import {
  fetchProjectFiles,
  fetchProjectStorage,
  projectKeyUrl,
  uploadProjectDoc,
  type ProjectFiles,
  type StorageSummary,
} from "../../lib/projectsApi";
import { isRecording, relativeAge, stationStatus, type StationHeartbeat } from "../../lib/stations";
import { Field, Modal, Note, Num, Pick, SaveBar, Section, Text, Area, newId, slugify, useDraft } from "./formKit";

const STATE_TONE: Record<ProjectState, string> = {
  active: "border-emerald-400/50 bg-emerald-500/15 text-emerald-200",
  draft: "border-border bg-input text-text-muted",
  paused: "border-amber-400/50 bg-amber-500/15 text-amber-200",
  closed: "border-border bg-input/40 text-text-dim",
};

const STATE_OPTIONS = [
  { value: "draft" as const, label: "Draft: being set up, not offered to stations" },
  { value: "active" as const, label: "Active: stations can record for it" },
  { value: "paused" as const, label: "Paused: kept, stations stop offering it" },
  { value: "closed" as const, label: "Closed: finished, kept for history" },
];

type Props = {
  registry: Registry;
  stations: StationHeartbeat[];
  referenceMs: number;
  canEdit: boolean;
  onChanged: () => void;
};

export function ProjectsTab({ registry, stations, referenceMs, canEdit, onChanged }: Props) {
  const projects = registry.projects || [];
  const [editing, setEditing] = useState<Project | "new" | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  const order: ProjectState[] = ["active", "paused", "draft", "closed"];
  const shown = [...projects]
    .filter((p) => showClosed || p.state !== "closed")
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.name.localeCompare(b.name));

  const stationsOf = useCallback(
    (id: string) =>
      activeAssignments(registry)
        .filter((a) => a.projectId === id && a.target.kind === "station")
        .map((a) => (a.target.kind === "station" ? a.target.station : ""))
        .sort((x, y) => Number(x) - Number(y)),
    [registry],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-text-muted">
          A project says what is collected, for whom, under which rules, on which stations, and where it is stored.
          Assign it to stations below each project: the station screen then shows it as set by Data operations and
          offers only its tasks. Every take is checked against the project's rules.
        </p>
        <div className="flex items-center gap-2">
          {projects.some((p) => p.state === "closed") && (
            <label className="flex items-center gap-1.5 text-sm text-text-muted">
              <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed
            </label>
          )}
          {canEdit && (
            <button className={BTN_PRIMARY} onClick={() => setEditing("new")}>
              <Plus size={16} /> New project
            </button>
          )}
        </div>
      </div>

      {!shown.length && (
        <div className="rounded-xl border border-dashed border-border bg-panel/30 px-4 py-8 text-center text-sm text-text-muted">
          No projects yet. {canEdit ? "Create one to assign it to stations." : "Sign in to create one."}
        </div>
      )}

      <div className="grid gap-3">
        {shown.map((p) => (
          <ProjectCard
            key={p.id}
            project={p}
            registry={registry}
            stationIds={stationsOf(p.id)}
            stations={stations}
            referenceMs={referenceMs}
            canEdit={canEdit}
            open={open === p.id}
            onToggle={() => setOpen(open === p.id ? null : p.id)}
            onEdit={() => setEditing(p)}
            onChanged={onChanged}
          />
        ))}
      </div>

      {editing && (
        <ProjectEditor
          existing={editing === "new" ? null : editing}
          registry={registry}
          onSaved={onChanged}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One project
// ---------------------------------------------------------------------------

function ProjectCard({
  project: p,
  registry,
  stationIds,
  stations,
  referenceMs,
  canEdit,
  open,
  onToggle,
  onEdit,
  onChanged,
}: {
  project: Project;
  registry: Registry;
  stationIds: string[];
  stations: StationHeartbeat[];
  referenceMs: number;
  canEdit: boolean;
  open: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const rules = describeRules(p.rules);
  const taskNames = (p.taskIds || []).map((id) => registry.tasks.find((t) => t.id === id)?.name || id);
  const byStation = new Map(stations.filter((s) => s.rig?.id).map((s) => [s.rig!.id!, s]));

  return (
    <div className={`rounded-xl border bg-panel/60 ${open ? "border-accent/40" : "border-border"}`}>
      <button type="button" onClick={onToggle} className="flex w-full flex-wrap items-start gap-x-6 gap-y-3 p-4 text-left">
        <div className="min-w-[16rem] flex-[2]">
          <div className="flex flex-wrap items-center gap-2">
            <Briefcase size={18} className="text-text-muted" />
            <h3 className="text-lg font-semibold text-text">{p.name}</h3>
            <span className={`rounded border px-1.5 py-0.5 text-[0.68rem] font-semibold uppercase tracking-wider ${STATE_TONE[p.state]}`}>
              {p.state}
            </span>
            {p.version ? <span className="text-xs text-text-dim">v{p.version}</span> : null}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-text-muted">
            {p.client?.name && <span>for {p.client.name}</span>}
            <span className="font-mono text-xs text-text-dim">{p.id}</span>
            {(p.sites || []).length > 0 && (
              <span className="inline-flex items-center gap-1">
                <MapPin size={12} /> {p.sites!.join(", ")}
              </span>
            )}
          </div>
          {rules.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {rules.map((r) => (
                <span key={r} className="rounded-md border border-border bg-input/60 px-2 py-0.5 text-xs text-text-muted">
                  {r}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="min-w-[12rem] flex-1">
          <div className="text-xs font-semibold uppercase tracking-wider text-text-dim">Stations</div>
          {stationIds.length ? (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {stationIds.map((n) => {
                const s = byStation.get(n);
                const st = s ? stationStatus(s, referenceMs) : "offline";
                return (
                  <span key={n} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-input/60 px-2 py-0.5 text-sm text-text">
                    <span className={`h-2 w-2 rounded-full ${st === "online" ? "bg-ok" : st === "attention" ? "bg-warn" : "bg-text-dim/50"}`} />
                    {n}
                    {s && isRecording(s, referenceMs) && <span className="text-[0.65rem] font-bold text-red-300">REC</span>}
                  </span>
                );
              })}
            </div>
          ) : (
            <div className="mt-1 text-sm text-text-dim">None assigned</div>
          )}
          <div className="mt-2 text-xs font-semibold uppercase tracking-wider text-text-dim">Tasks</div>
          <div className="mt-0.5 text-sm text-text-muted">
            {taskNames.length ? `${taskNames.length} task${taskNames.length === 1 ? "" : "s"}` : "Any active task"}
          </div>
        </div>
      </button>

      {open && (
        <div className="grid gap-5 border-t border-border p-4">
          {canEdit && (
            <div>
              <button className={BTN} onClick={onEdit}>
                <Pencil size={15} /> Edit project and rules
              </button>
            </div>
          )}
          {p.description && <p className="max-w-3xl text-sm text-text-muted">{p.description}</p>}
          {taskNames.length > 0 && (
            <div>
              <SubHead title="Tasks" />
              <div className="flex flex-wrap gap-1.5">
                {taskNames.map((n) => (
                  <span key={n} className="rounded-md border border-border bg-input/60 px-2 py-0.5 text-sm text-text">
                    {n}
                  </span>
                ))}
              </div>
            </div>
          )}
          <StationAssignments project={p} registry={registry} stations={stations} referenceMs={referenceMs} canEdit={canEdit} onChanged={onChanged} />
          <FilesPanel project={p} canEdit={canEdit} />
          <StoragePanel project={p} />
        </div>
      )}
    </div>
  );
}

function SubHead({ icon: Icon, title, body }: { icon?: typeof Monitor; title: string; body?: string }) {
  return (
    <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
      <h4 className="flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wider text-text-muted">
        {Icon && <Icon size={14} />}
        {title}
      </h4>
      {body && <p className="text-sm text-text-dim">{body}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stations: hard-set the project from here
// ---------------------------------------------------------------------------

function stationNumbers(registry: Registry, stations: StationHeartbeat[]): string[] {
  return [
    ...new Set([
      ...stations.flatMap((s) => (s.rig?.id ? [s.rig.id] : [])),
      ...activeAssignments(registry).flatMap((a) => (a.target.kind === "station" ? [a.target.station] : [])),
      ...(registry.stations || []).map((s) => s.id),
    ]),
  ].sort((a, b) => Number(a) - Number(b));
}

function StationAssignments({
  project,
  registry,
  stations,
  referenceMs,
  canEdit,
  onChanged,
}: {
  project: Project;
  registry: Registry;
  stations: StationHeartbeat[];
  referenceMs: number;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const byStation = new Map(stations.filter((s) => s.rig?.id).map((s) => [s.rig!.id!, s]));
  const numbers = stationNumbers(registry, stations);

  const run = async (n: string, fn: () => Promise<unknown>) => {
    setBusy(n);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(null);
    }
  };

  const assign = (n: string, current: Assignment | null, locked: boolean) =>
    run(n, () => {
      // Keep the station's task if it belongs to this project.
      const keepTask =
        current?.taskId && (!(project.taskIds || []).length || project.taskIds!.includes(current.taskId)) ? current.taskId : undefined;
      return saveRecord("assignment", {
        id: newId("as"),
        projectId: project.id,
        ...(keepTask ? { taskId: keepTask } : {}),
        target: { kind: "station", station: n },
        locked,
      });
    });

  return (
    <div>
      <SubHead
        icon={Monitor}
        title="Stations"
        body="Locked: the station records only this project. Unlocked: it is the default and the operator may switch."
      />
      {project.state !== "active" && (
        <div className="mb-2 text-sm text-amber-300">Make the project active before assigning it to stations.</div>
      )}
      {error && <div className="mb-2 text-sm text-red-300">{error}</div>}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {numbers.map((n) => {
          const s = byStation.get(n);
          const st = s ? stationStatus(s, referenceMs) : "offline";
          const a = assignmentFor(registry, { kind: "station", station: n });
          const mine = a?.projectId === project.id;
          const other = a?.projectId && !mine ? registry.projects?.find((p) => p.id === a.projectId) : null;
          const pickedUp = mine && s?.shift?.assignment?.id === a?.id;
          return (
            <div key={n} className={`rounded-lg border p-3 ${mine ? "border-accent/50 bg-accent/10" : "border-border bg-input/30"}`}>
              <div className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${st === "online" ? "bg-ok" : st === "attention" ? "bg-warn" : "bg-text-dim/50"}`} />
                <span className="font-semibold text-text">Station {n}</span>
                {mine && (a!.locked ? <Lock size={13} className="text-accent-hover" /> : <LockOpen size={13} className="text-text-dim" />)}
                <span className="ml-auto text-xs text-text-dim">
                  {st === "offline" ? (s ? `last seen ${relativeAge(Date.parse(s.reportedAt))}` : "never reported") : st}
                </span>
              </div>
              <div className="mt-1 text-sm text-text-muted">
                {mine
                  ? a!.locked
                    ? "Locked to this project"
                    : "This project, operator may switch"
                  : other
                    ? `On ${other.name}`
                    : a?.taskId
                      ? "Task assigned, no project"
                      : "No project"}
                {mine && st !== "offline" && !pickedUp && <span className="text-amber-300"> · picks it up within a minute</span>}
              </div>
              {canEdit && project.state === "active" && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {!mine && (
                    <button className={BTN_SM_PRIMARY} disabled={busy === n} onClick={() => void assign(n, a, true)}>
                      {busy === n ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Assign
                    </button>
                  )}
                  {mine && (
                    <>
                      <button className={BTN_SM} disabled={busy === n} onClick={() => void run(n, () => saveRecord("assignment", { ...a!, locked: !a!.locked }))}>
                        {a!.locked ? <LockOpen size={13} /> : <Lock size={13} />} {a!.locked ? "Unlock" : "Lock"}
                      </button>
                      <button className={BTN_SM} disabled={busy === n} onClick={() => void run(n, () => deleteRecord("assignment", a!.id, false))}>
                        Remove
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Documents and artifacts
// ---------------------------------------------------------------------------

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}

const ARTIFACT_LABEL: Record<string, string> = {
  "index.json": "Index of every take and clip (what the data browser shows)",
  "delivery.json": "Delivery list (what the client sees)",
  "tasks.json": "Task labels a take can be relabelled to",
};

function FilesPanel({ project, canEdit }: { project: Project; canEdit: boolean }) {
  const [files, setFiles] = useState<ProjectFiles | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    fetchProjectFiles(project.id)
      .then((f) => {
        setFiles(f);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not list the project's files"));
  }, [project.id]);
  useEffect(load, [load]);

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploading(true);
    setError(null);
    try {
      for (const f of Array.from(list)) await uploadProjectDoc(project.id, f);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div>
        <SubHead icon={FileText} title="Documents" body="Contract, SOP, checklist, taxonomy." />
        {canEdit && (
          <div className="mb-2">
            <input ref={input} type="file" multiple className="hidden" onChange={(e) => void upload(e.target.files)} />
            <button className={BTN_SM} disabled={uploading} onClick={() => input.current?.click()}>
              {uploading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Upload documents
            </button>
          </div>
        )}
        {error && <div className="mb-2 text-sm text-red-300">{error}</div>}
        {!files && !error && <Loader2 size={14} className="animate-spin text-text-muted" />}
        {files && !files.docs.length && <div className="text-sm text-text-dim">No documents yet.</div>}
        <ul className="grid gap-1">
          {files?.docs.map((d) => (
            <li key={d.key} className="flex items-center gap-2 rounded-md border border-border/60 bg-input/40 px-2.5 py-1.5 text-sm">
              <FileText size={14} className="flex-shrink-0 text-text-muted" />
              <span className="min-w-0 flex-1 truncate text-text">{d.key.split("/").pop()}</span>
              <span className="text-xs text-text-dim">{fmtBytes(d.size)}</span>
              <a className="text-accent-hover" href={projectKeyUrl(project.id, files.grant, d.key)} title="Download">
                <Download size={14} />
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <SubHead icon={FolderOpen} title="Artifacts" body="Generated by the pipeline." />
        {files && !files.artifacts.length && !files.folders.length && <div className="text-sm text-text-dim">Nothing generated yet.</div>}
        <ul className="grid gap-1">
          {files?.artifacts.map((a) => {
            const name = a.key.split("/").pop() || a.key;
            return (
              <li key={a.key} className="flex items-center gap-2 rounded-md border border-border/60 bg-input/40 px-2.5 py-1.5 text-sm">
                <Database size={14} className="flex-shrink-0 text-text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-text">{name}</span>
                  {ARTIFACT_LABEL[name] && <span className="block text-xs text-text-dim">{ARTIFACT_LABEL[name]}</span>}
                </span>
                <span className="text-xs text-text-dim">{fmtBytes(a.size)}</span>
                <a className="text-accent-hover" href={projectKeyUrl(project.id, files.grant, a.key)} title="Download">
                  <Download size={14} />
                </a>
              </li>
            );
          })}
          {files?.folders
            .filter((f) => !f.endsWith("/docs/"))
            .map((f) => (
              <li key={f} className="flex items-center gap-2 px-2.5 py-1 text-sm text-text-muted">
                <FolderOpen size={14} /> <span className="font-mono">{f.split("/").slice(-2, -1)[0]}/</span>
              </li>
            ))}
        </ul>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Storage and cost
// ---------------------------------------------------------------------------

// us-west-2 list prices, USD per GB-month (approximate; Intelligent-Tiering blended).
const PRICE_GB_MONTH: Record<string, number> = {
  STANDARD: 0.023,
  INTELLIGENT_TIERING: 0.0125,
  STANDARD_IA: 0.0125,
  ONEZONE_IA: 0.01,
  GLACIER_IR: 0.004,
  GLACIER: 0.0036,
  DEEP_ARCHIVE: 0.00099,
};

function monthly(s: StorageSummary | null): number {
  if (!s) return 0;
  return Object.entries(s.byClass).reduce((a, [k, v]) => a + (v.bytes / 1e9) * (PRICE_GB_MONTH[k] ?? 0.023), 0);
}

function StoragePanel({ project }: { project: Project }) {
  const [data, setData] = useState<{ processed: StorageSummary; raw: StorageSummary | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);

  const load = () => {
    setAsked(true);
    fetchProjectStorage(project.id)
      .then((d) => setData(d))
      .catch((e) => setError(e instanceof Error ? e.message : "Could not measure storage"));
  };

  const rows = useMemo(() => {
    if (!data) return [];
    return [
      { label: "Processed (previews, clips, indexes, docs)", s: data.processed },
      { label: "Raw takes recorded for this project", s: data.raw },
    ];
  }, [data]);

  return (
    <div>
      <SubHead icon={Database} title="Storage" body="Bytes by storage class, with an approximate monthly cost." />
      {!asked && (
        <button className={BTN_SM} onClick={load}>
          Measure storage
        </button>
      )}
      {asked && !data && !error && <Loader2 size={14} className="animate-spin text-text-muted" />}
      {error && <div className="text-sm text-red-300">{error}</div>}
      {data && (
        <div className="grid gap-2">
          {rows.map(({ label, s }) => (
            <div key={label} className="rounded-lg border border-border bg-input/30 p-3 text-sm">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-medium text-text">{label}</span>
                {s ? (
                  <>
                    <span className="text-text">{fmtBytes(s.bytes)}</span>
                    <span className="text-text-dim">{s.objects.toLocaleString()} files</span>
                    <span className="ml-auto text-text-muted">≈ ${monthly(s).toFixed(2)}/month</span>
                  </>
                ) : (
                  <span className="text-text-dim">not measured</span>
                )}
              </div>
              {s && Object.keys(s.byClass).length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {Object.entries(s.byClass).map(([k, v]) => (
                    <span key={k} className="rounded border border-border bg-panel px-1.5 py-0.5 text-xs text-text-muted">
                      {k.replace(/_/g, " ").toLowerCase()}: {fmtBytes(v.bytes)}
                    </span>
                  ))}
                </div>
              )}
              {s && !s.complete && <div className="mt-1 text-xs text-amber-300">Very large folder: counted the first 20 000 files only.</div>}
            </div>
          ))}
          <div className="text-xs text-text-dim">
            Raw takes recorded before projects existed stay in their task folders (by task name) and are not counted here.
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

type Draft = {
  id: string;
  name: string;
  clientName: string;
  description: string;
  state: ProjectState;
  sites: string[];
  taskIds: string[];
  rules: ProjectRules;
  tier: "standard" | "archive-30d" | "archive-90d";
  targetHours: number | undefined;
};

function ProjectEditor({
  existing,
  registry,
  onSaved,
  onClose,
}: {
  existing: Project | null;
  registry: Registry;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { d, set, setD, dirty } = useDraft<Draft>(() => ({
    id: existing?.id ?? "",
    name: existing?.name ?? "",
    clientName: existing?.client?.name ?? "",
    description: existing?.description ?? "",
    state: existing?.state ?? "draft",
    sites: existing?.sites ?? [],
    taskIds: existing?.taskIds ?? [],
    rules: existing?.rules ?? { ...WIRESTOCK_RULES },
    tier: existing?.storage?.tier ?? "standard",
    targetHours: existing?.targetHours,
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taskQuery, setTaskQuery] = useState("");

  const id = existing ? existing.id : slugify(d.id || d.name).slice(0, 41);
  const idTaken = !existing && (registry.projects || []).some((p) => p.id === id);
  const r = d.rules;
  const setRule = <K extends keyof ProjectRules>(k: K, v: ProjectRules[K]) => set("rules", { ...r, [k]: v });
  const activeTasks = registry.tasks.filter((t) => t.state === "active" || d.taskIds.includes(t.id));
  const shownTasks = activeTasks.filter((t) => !taskQuery || t.name.toLowerCase().includes(taskQuery.toLowerCase()));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const clean = (x: ProjectRules) =>
        Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== "")) as ProjectRules;
      await saveRecord("project", {
        ...(existing || {}),
        id,
        name: d.name.trim(),
        client: { ...(existing?.client || {}), name: d.clientName.trim() || undefined },
        description: d.description.trim() || undefined,
        state: d.state,
        sites: d.sites,
        taskIds: d.taskIds,
        rules: clean(d.rules),
        storage: { tier: d.tier },
        targetHours: d.targetHours,
      });
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const copyFrom = (pid: string) => {
    const src = pid === "__wirestock" ? WIRESTOCK_RULES : (registry.projects || []).find((p) => p.id === pid)?.rules;
    if (src) setD((x) => ({ ...x, rules: { ...src } }));
  };

  return (
    <Modal title={existing ? `Edit ${existing.name}` : "New project"} subtitle={existing ? `v${existing.version ?? 1}` : undefined} icon={Briefcase} dirty={dirty} onClose={onClose} width="max-w-3xl">
      <Section title="Project">
        <Field label="Name" required>
          <Text value={d.name} onChange={(v) => set("name", v)} placeholder="Acme kitchens, Kuala Lumpur" />
        </Field>
        {!existing && (
          <Field label="Id" hint={<>Used in storage paths: <span className="font-mono">p/{id || "…"}/</span>. Cannot change later.</>}>
            <Text value={d.id} onChange={(v) => set("id", v)} placeholder={slugify(d.name) || "acme-kitchens"} mono />
          </Field>
        )}
        {idTaken && <Note kind="err">A project with id "{id}" already exists.</Note>}
        <Field label="Client">
          <Text value={d.clientName} onChange={(v) => set("clientName", v)} placeholder="Who the data is for" />
        </Field>
        <Field label="Description">
          <Area value={d.description} onChange={(v) => set("description", v)} rows={2} placeholder="What is collected and why" />
        </Field>
        <Field label="State">
          <Pick value={d.state} onChange={(v) => set("state", v)} options={STATE_OPTIONS} />
        </Field>
        <Field label="Target hours" hint="Optional; shown as progress.">
          <Num value={d.targetHours} onChange={(v) => set("targetHours", v)} step={1} />
        </Field>
      </Section>

      <Section title="Where">
        <div className="flex flex-wrap gap-1.5">
          {COLLECTION_SITES.map((s) => {
            const on = d.sites.includes(s);
            return (
              <button
                key={s}
                type="button"
                onClick={() => set("sites", on ? d.sites.filter((x) => x !== s) : [...d.sites, s])}
                className={`rounded-md border px-2.5 py-1 text-sm ${on ? "border-accent/50 bg-accent/15 text-accent-hover" : "border-border bg-input text-text-muted"}`}
              >
                {s}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title={`Tasks (${d.taskIds.length ? d.taskIds.length : "any active task"})`}>
        <Text value={taskQuery} onChange={setTaskQuery} placeholder="Search tasks" />
        <div className="mt-2 max-h-56 overflow-y-auto rounded-md border border-border">
          {shownTasks.map((t) => {
            const on = d.taskIds.includes(t.id);
            return (
              <label key={t.id} className="flex cursor-pointer items-center gap-2 border-b border-border/50 px-3 py-1.5 text-sm last:border-0 hover:bg-panel-hover">
                <input type="checkbox" checked={on} onChange={() => set("taskIds", on ? d.taskIds.filter((x) => x !== t.id) : [...d.taskIds, t.id])} />
                <span className="text-text">{t.name}</span>
                {t.state !== "active" && <span className="text-xs text-amber-300">{t.state}</span>}
              </label>
            );
          })}
        </div>
        <div className="mt-1 text-xs text-text-dim">None ticked: stations offer every active task.</div>
      </Section>

      <Section title="Rules (the contract every take is checked against)">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-text-muted">
          Start from:
          <select className="input-base !w-auto !py-1" value="" onChange={(e) => copyFrom(e.target.value)}>
            <option value="">choose…</option>
            <option value="__wirestock">Wirestock clip product</option>
            {(registry.projects || [])
              .filter((p) => p.id !== existing?.id && p.rules)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Min length (s)">
            <Num value={r.durationSec?.min} onChange={(v) => setRule("durationSec", { ...r.durationSec, min: v })} />
          </Field>
          <Field label="Max length (s)">
            <Num value={r.durationSec?.max} onChange={(v) => setRule("durationSec", { ...r.durationSec, max: v })} />
          </Field>
          <Field label="Resolution">
            <Pick
              value={(r.resolution || "") as "" | "HD1080" | "HD720" | "HD1200"}
              onChange={(v) => setRule("resolution", v || undefined)}
              options={[
                { value: "" as const, label: "Not checked" },
                { value: "HD1080" as const, label: "1080p" },
                { value: "HD1200" as const, label: "1200p" },
                { value: "HD720" as const, label: "720p" },
              ]}
            />
          </Field>
          <Field label="Frame rates allowed" hint="Comma separated, e.g. 30, 60">
            <Text
              value={(r.fps || []).join(", ")}
              onChange={(v) => {
                const list = v.split(",").map((x) => Number(x.trim())).filter((x) => x > 0);
                setRule("fps", list.length ? list : undefined);
              }}
            />
          </Field>
          <Field label="Max dropped frames (%)">
            <Num value={r.maxDropPct} onChange={(v) => setRule("maxDropPct", v)} step={0.1} />
          </Field>
          <Field label="Longest freeze allowed (ms)">
            <Num value={r.maxGapMs} onChange={(v) => setRule("maxGapMs", v)} step={50} />
          </Field>
          <Field label="Brightness min (0–255)">
            <Num value={r.brightness?.min} onChange={(v) => setRule("brightness", { ...r.brightness, min: v })} />
          </Field>
          <Field label="Brightness max (0–255)">
            <Num value={r.brightness?.max} onChange={(v) => setRule("brightness", { ...r.brightness, max: v })} />
          </Field>
          <Field label="IMU samples at least (%)">
            <Num value={r.imuMinPct} onChange={(v) => setRule("imuMinPct", v)} />
          </Field>
          <Field label="Fast head motion at most (% of frames)">
            <Num value={r.maxFastRotationPct} onChange={(v) => setRule("maxFastRotationPct", v)} />
          </Field>
          <Field label="Hands in frame at least (%)">
            <Num value={r.handsInFrameMinPct} onChange={(v) => setRule("handsInFrameMinPct", v)} />
          </Field>
          <Field label="Max hand speed (frame widths / s)">
            <Num value={r.maxHandSpeed} onChange={(v) => setRule("maxHandSpeed", v)} step={0.1} />
          </Field>
          <Field label="Audio">
            <Pick
              value={r.audio || "optional"}
              onChange={(v) => setRule("audio", v)}
              options={[
                { value: "optional" as const, label: "Optional: the station switch decides" },
                { value: "required" as const, label: "Required: every take records audio" },
                { value: "off" as const, label: "Off: no audio recorded" },
              ]}
            />
          </Field>
          <Field label="Narration">
            <Pick
              value={r.narration || "none"}
              onChange={(v) => setRule("narration", v)}
              options={[
                { value: "none" as const, label: "None" },
                { value: "live" as const, label: "Live, while recording" },
                { value: "post" as const, label: "Added in post" },
              ]}
            />
          </Field>
          <Field label="A gap longer than this is a break (min)">
            <Num value={r.breakAfterMin} onChange={(v) => setRule("breakAfterMin", v)} />
          </Field>
          <Field label="Recalibrate cameras every (h)">
            <Num value={r.calibrationMaxAgeH} onChange={(v) => setRule("calibrationMaxAgeH", v)} />
          </Field>
        </div>
        {existing && <Note>Changing a rule raises the project version. Takes keep the version they were recorded under.</Note>}
      </Section>

      <Section title="Storage">
        <Field label="Raw takes" hint={<>Stored under <span className="font-mono">p/{id || "…"}/&lt;date&gt;/&lt;take&gt;/</span> in the raw bucket.</>}>
          <Pick
            value={d.tier}
            onChange={(v) => set("tier", v)}
            options={[
              { value: "standard" as const, label: "Keep hot: fast access for postprocessing and downloads" },
              { value: "archive-30d" as const, label: "Archive video after 30 days: cheapest, slow to restore" },
              { value: "archive-90d" as const, label: "Archive video after 90 days" },
            ]}
          />
        </Field>
      </Section>

      <SaveBar
        onSave={() => void save()}
        onCancel={onClose}
        saving={saving}
        error={error}
        disabled={!d.name.trim() || !id || idTaken}
        disabledReason={!d.name.trim() ? "Name the project" : idTaken ? "Choose another id" : undefined}
      />
    </Modal>
  );
}

const BTN =
  "inline-flex items-center gap-1.5 rounded-lg border border-border bg-input px-3 py-2 text-sm font-medium text-text-muted transition hover:border-accent/40 hover:text-text disabled:opacity-50";
const BTN_PRIMARY =
  "inline-flex items-center gap-1.5 rounded-lg border border-accent/50 bg-accent/15 px-3 py-2 text-sm font-semibold text-accent-hover transition hover:bg-accent/25";
const BTN_SM =
  "inline-flex items-center gap-1 rounded-md border border-border bg-input px-2 py-1 text-xs font-medium text-text-muted transition hover:border-accent/40 hover:text-text disabled:opacity-50";
const BTN_SM_PRIMARY =
  "inline-flex items-center gap-1 rounded-md border border-accent/50 bg-accent/15 px-2 py-1 text-xs font-semibold text-accent-hover transition hover:bg-accent/25 disabled:opacity-50";
