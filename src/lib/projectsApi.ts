// Client for the project deliveries Worker (infra/projects).
//
// Inert without VITE_PROJECTS_ENDPOINT: the Data Browser then shows only the
// pilot dataset. Admins reuse the registry session token; a client account
// trades its password for this Worker's own token at dashboard sign-in
// (context/Auth.tsx), with the slow PBKDF2 half run here, as in registryApi.

import { registryToken } from "./registryApi";
import type { VideoIntegrity } from "./videoIntegrity";
import { withView } from "./viewAs";

type ViteEnv = { env?: { VITE_PROJECTS_ENDPOINT?: string } };
const ENV = (import.meta as unknown as ViteEnv).env ?? {};
const ENDPOINT = (ENV.VITE_PROJECTS_ENDPOINT || "").replace(/\/+$/, "");

export const PROJECTS_CONFIGURED = !!ENDPOINT;

// localStorage, as the registry token: it lives as long as the dashboard session.
const CLIENT_TOKEN_KEY = "ego_projects_token";

export class ProjectsApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** ok null: not decided yet (e.g. narration added in post); never a failure. */
export type ProjectCheck = {
  id: string;
  ok: boolean | null;
  /** From station take cards: warn is a look-at, na means the project sets no rule for it. */
  status?: "pass" | "warn" | "fail" | "na";
  value?: unknown;
  limit?: string;
  note?: string;
};
export type ProjectFile = { name: string; label: string; bytes: number; sha256?: string | null };

/** One Wirestock clip (scripts/wirestock_publish.py, clip_entry). */
export type ProjectClip = {
  clip_id: string;
  session: string;
  station: string | null;
  task_name: string;
  task_as_recorded?: string | null;
  description?: string | null;
  task_category?: string | null;
  task_activity?: string | null;
  environment?: string | null;
  duration_s: number;
  start_time_utc: string;
  resolution: string;
  fps: number;
  device_model?: string;
  narration?: { language?: string; style?: string };
  checks_passed: boolean | null;
  /** Admins only: whether the clip is in projects/<id>/delivery.json, i.e. what the client sees. */
  in_delivery?: boolean;
  checks: ProjectCheck[];
  capture_format?: string;
  prefix: string;
  /** The raw take, `<task>/<session>`; deletes need it. */
  raw_prefix?: string | null;
  preview?: string | null;
  thumb?: string | null;
  files: ProjectFile[];
  /** Admins only: relabelled in the data browser; set until the publisher has updated the clip's files. */
  relabel?: { task_name: string; from?: string | null; by?: string; at?: string } | null;
  /** Admins only: the site corrected in the data browser (the station's site menu was wrong). */
  site_relabel?: { site: string; from?: string | null; by?: string; at?: string } | null;
  /** Admins only (scripts/project_feed.py): facts behind the checklist. */
  qa?: {
    site?: string;
    operator?: string;
    brightness?: number | null;
    checked_at?: string;
    /** What ended a station take (recorder 2026-12-08+): Stop button, pedal key, gesture, API, shutdown. */
    stopped_by?: { source: string; pointer?: string; key?: string; at?: string } | null;
  } | null;
  /** A preview-only card: the take is not packaged yet. */
  unpackaged?: boolean;
  /** "card": straight from a station's take.json, minutes after recording (the team only). */
  source?: string;
  /** Station takes: "pending" while the station is still uploading the files. */
  upload?: "pending" | "complete";
  verdict?: "ok" | "warn" | "fail" | null;
  hands?: { inFramePct?: number; outEvents?: number; speedP95?: number; fastPct?: number } | null;
  calibration?: { exposureVerdict?: string | null; ageH?: number | null } | null;
  /** What each eye's delivered video holds, from frames.csv (the team only). */
  integrity?: VideoIntegrity | null;
  operator_id?: string | null;
  project_version?: number | null;
};

/** A task a recording can be relabelled to (projects/<id>/tasks.json). */
export type ProjectTask = { name: string; category?: string | null; activity?: string | null; environment?: string | null; topic?: string | null };

/** One sample-data take (scripts/wirestock_publish.py, samples). */
export type SampleSession = {
  session: string;
  task_name: string;
  station: string | null;
  duration_s: number | null;
  resolution: string;
  fps: unknown;
  start_time_utc?: string | null;
  device_model?: string | null;
  quality_status?: string | null;
  label: string;
  prefix: string;
  raw_prefix?: string | null;
  preview?: string | null;
  thumb?: string | null;
  files: ProjectFile[];
};

export type ProjectIndex = {
  schema: string;
  project: string;
  title: string;
  subtitle?: string;
  updated_at: string;
  clips?: ProjectClip[];
  sessions?: SampleSession[];
};

export type ProjectDoc = {
  project: string;
  index: ProjectIndex;
  grant: string;
  grantExp: number;
  admin: boolean;
  /** Admins only: what a recording can be relabelled to. */
  tasks?: ProjectTask[];
  /** The project's registry record (the team) or its name and rules (a client); null for a built-in project. */
  meta?: (Partial<import("./registry").Project> & { id: string; name: string }) | null;
};

function clientToken(): string | null {
  try {
    return localStorage.getItem(CLIENT_TOKEN_KEY);
  } catch {
    return null;
  }
}

function bearer(): string | null {
  return clientToken() || registryToken();
}

export function hasProjectsSession(): boolean {
  return PROJECTS_CONFIGURED && !!bearer();
}

export function signOutProjects(): void {
  try {
    localStorage.removeItem(CLIENT_TOKEN_KEY);
  } catch {
    /* private browsing */
  }
}

async function req<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  if (!ENDPOINT) throw new ProjectsApiError(0, "Project deliveries are not deployed");
  const plain = (init.headers as Record<string, string>) || {};
  const headers: Record<string, string> = auth ? withView(plain) : { ...plain };
  if (auth) {
    const t = bearer();
    if (!t) throw new ProjectsApiError(401, "Not signed in");
    headers.Authorization = `Bearer ${t}`;
  }
  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}${path}`, { ...init, headers });
  } catch (e) {
    throw new ProjectsApiError(0, e instanceof Error ? e.message : "Project endpoint unreachable");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* status message below */
  }
  if (!res.ok) {
    if (res.status === 401 && clientToken()) signOutProjects();
    throw new ProjectsApiError(res.status, (body as { error?: string })?.error || text || `HTTP ${res.status}`);
  }
  return body as T;
}

function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Exchange a client's password for a project token. Throws on bad credentials. */
export async function signInProjects(email: string, password: string): Promise<string[]> {
  const params = await req<{ salt: string; iterations: number }>("/auth/params", {}, false);
  if (!params.salt) throw new ProjectsApiError(500, "Project sign-in is not configured");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(params.salt) as BufferSource, iterations: params.iterations },
    key,
    256,
  );
  const proof = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const res = await req<{ token: string; projects: string[] }>(
    "/auth",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: email, proof }) },
    false,
  );
  try {
    localStorage.setItem(CLIENT_TOKEN_KEY, res.token);
  } catch {
    /* the session will not survive a reload */
  }
  return res.projects;
}

export function listProjects(): Promise<{ user: string; admin: boolean; projects: { id: string; title: string }[] }> {
  return req("/projects");
}

export function fetchProject(id: string): Promise<ProjectDoc> {
  return req(`/projects/${encodeURIComponent(id)}`);
}

export type S3Object = { key: string; size: number; modified: string; storageClass: string };
export type ProjectFiles = { project: string; grant: string; artifacts: S3Object[]; folders: string[]; docs: S3Object[] };
export type StorageSummary = { prefix: string; objects: number; bytes: number; byClass: Record<string, { bytes: number; objects: number }>; complete: boolean };

/** The project folder's artifacts and uploaded documents (the team). */
export function fetchProjectFiles(id: string): Promise<ProjectFiles> {
  return req(`/projects/${encodeURIComponent(id)}/files`);
}

export function fetchProjectStorage(id: string): Promise<{ project: string; processed: StorageSummary; raw: StorageSummary | null }> {
  return req(`/projects/${encodeURIComponent(id)}/storage`);
}

export function uploadProjectDoc(id: string, file: File): Promise<{ ok: true; key: string; size: number }> {
  const name = file.name.trim().replace(/\s+/g, "_");
  return req(`/projects/${encodeURIComponent(id)}/docs/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
  });
}

/** A download link for any file in the project folder, using a grant from fetchProjectFiles. */
export function projectKeyUrl(id: string, grant: string, key: string, download = true): string {
  return `${ENDPOINT}/file?p=${encodeURIComponent(id)}&k=${encodeURIComponent(key)}&g=${encodeURIComponent(grant)}${download ? "&dl=1" : ""}`;
}

/** Per-take performance facts for a date range (team: everyone or ?op=; operators: themselves). */
/** `all`: everything in the ledger (from the first take); from/to are then ignored. */
export function fetchStats(opts: { from?: string; to?: string; op?: string; me?: boolean; all?: boolean } = {}): Promise<import("./performance").StatsDoc> {
  const q = new URLSearchParams();
  if (opts.all) q.set("range", "all");
  if (opts.from) q.set("from", opts.from);
  if (opts.to) q.set("to", opts.to);
  if (opts.op) q.set("op", opts.op);
  return req(`/stats${opts.me ? "/me" : ""}${q.toString() ? `?${q}` : ""}`);
}

export type DeleteResult = { deleted: string; session: string; raw_objects: number; project_objects: number };

/**
 * Admins: delete one recording (a clip id or a sample session) from the project
 * and its raw take from the raw bucket. Recoverable from S3 versions for 90 days.
 */
export function deleteProjectItem(project: string, item: string): Promise<DeleteResult> {
  return req(`/projects/${encodeURIComponent(project)}/delete`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item }),
  });
}

/**
 * Admins: switch a recording's task. The index changes at once; the publisher then brings the
 * clip's sidecar, checksums and MCAP in line and clears `relabel`.
 */
export function relabelProjectItem(project: string, item: string, task: string): Promise<{ entry: ProjectClip; unchanged?: boolean }> {
  return req(`/projects/${encodeURIComponent(project)}/relabel`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item, task }),
  });
}

/**
 * Admins: correct the site of one or many recordings (e.g. takes a station filed under the wrong
 * site). The index changes at once, the site check is judged again against the project's sites,
 * and the correction survives the entry being refreshed from a newer take card.
 */
export function relabelProjectSites(project: string, items: string[], site: string): Promise<{ entries: ProjectClip[]; changed: number }> {
  return req(`/projects/${encodeURIComponent(project)}/relabel`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items, site }),
  });
}

/** A link to one of the project's files: opens through the Worker's redirect, valid while the grant is. */
export function projectFileUrl(doc: ProjectDoc, key: string, download = false): string {
  const q = new URLSearchParams({ p: doc.project, k: key, g: doc.grant });
  if (download) q.set("dl", "1");
  return `${ENDPOINT}/file?${q}`;
}
