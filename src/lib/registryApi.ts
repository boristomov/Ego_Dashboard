// Client for the registry write API (infra/registry-api).
//
// The dashboard is a static bundle, so it has no server of its own to write
// through. This talks to the Worker that does, and follows the same rule as
// downloadUrl.ts: with no endpoint configured it is completely inert, and the
// admin panel stays the read-only view it is today. Deploying the frontend
// before the Worker therefore cannot break anything.
//
// **The expensive half of the password check runs here, on purpose.** The
// Workers free plan allows 10 ms of CPU per request, and PBKDF2 at the 310k
// iterations this app uses elsewhere costs roughly 300 ms — so a Worker doing
// the derivation would either exceed its budget or have to use a weak KDF.
// Instead the browser derives the proof at full strength, where 300 ms once
// per sign-in is unnoticeable, and the Worker only SHA-256s the result to
// check it. The KDF is not weakened; it is just running where there is time.
//
// The salt used here comes from the Worker and is deliberately not the
// adminVault salt, so the value sent over the wire can never be the key that
// decrypts the vault.

import { AS_YOURSELF, withView } from "./viewAs";
import type { Registry } from "./registry";

type ViteEnv = { env?: { VITE_REGISTRY_ENDPOINT?: string } };
const ENV = (import.meta as unknown as ViteEnv).env ?? {};

const ENDPOINT = (ENV.VITE_REGISTRY_ENDPOINT || "").replace(/\/+$/, "");

/** True when the admin panel can save. Everything below no-ops when false. */
export const REGISTRY_WRITE_CONFIGURED = !!ENDPOINT;

// localStorage, like the dashboard session it is obtained with: a new tab or a
// restarted browser stays signed in until sign-out or the token's own expiry.
const TOKEN_KEY = "ego_registry_token";

export type RegistryKind = "task" | "operator" | "asset" | "environment" | "assignment" | "station" | "project";

export class RegistryApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function token(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

/** The session token, for other Workers that accept it (infra/monitoring). */
export const registryToken = token;

export function isSignedIn(): boolean {
  return !!token();
}

export function signOut(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private browsing */
  }
}

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function req<T>(
  path: string,
  init: RequestInit = {},
  auth = true,
): Promise<T> {
  if (!ENDPOINT) {
    throw new RegistryApiError(0, "No registry endpoint configured");
  }
  // A Dev's View as rides along on everything but who-am-I and sign-in.
  const plain = (init.headers as Record<string, string>) || {};
  const headers: Record<string, string> = auth && path !== "/me" ? withView(plain) : { ...plain };
  if (headers["x-view-as"] === "") delete headers["x-view-as"];
  if (auth) {
    const t = token();
    if (!t) throw new RegistryApiError(401, "Not signed in");
    headers.Authorization = `Bearer ${t}`;
  }

  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}${path}`, { ...init, headers });
  } catch (e) {
    throw new RegistryApiError(
      0,
      e instanceof Error ? e.message : "Registry endpoint unreachable",
    );
  }

  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* fall through to the status-based message */
  }

  if (!res.ok) {
    // A stale token should log the admin out rather than leaving them clicking
    // save against a session that expired hours ago.
    if (res.status === 401) signOut();
    const msg =
      (body as { error?: string })?.error || text || `HTTP ${res.status}`;
    throw new RegistryApiError(res.status, msg);
  }
  return body as T;
}

/** The same authenticated request, for the other clients of this Worker (trainingApi.ts). */
export const registryRequest = req;

export type AccountRole = "dev" | "lead" | "client" | "operator";

/** A dashboard account as the Worker shows it (never a salt, proof or invite code). */
export type Account = {
  id: string;
  login: string;
  role: AccountRole;
  name: string;
  company?: string | null;
  operatorId?: string | null;
  projects?: string[];
  disabled?: boolean;
  hasPassword?: boolean;
  invitePending?: boolean;
  inviteExp?: string | null;
  provenance?: { createdAt?: string; createdBy?: string; updatedAt?: string; updatedBy?: string } | null;
};

async function deriveProof(password: string, saltHex: string, iterations: number): Promise<string> {
  const baseKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(saltHex) as BufferSource, iterations },
    baseKey,
    256,
  );
  return hex(bits);
}

function keepToken(t: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, t);
  } catch {
    /* private browsing — the session just will not persist across reloads */
  }
}

/**
 * Exchange a login (email, or an operator's staff ID (MY-001)) and password for a
 * session token. The browser runs the expensive KDF with the account's own
 * salt and sends only the proof; the Worker checks one SHA-256 of it.
 */
export async function signIn(login: string, password: string): Promise<{ account: Account | null; token: string }> {
  const params = await req<{ salt: string; iterations: number }>(
    `/auth/params?login=${encodeURIComponent(login.trim())}`,
    {},
    false,
  );
  if (!params.salt) throw new RegistryApiError(500, "Sign-in is not configured");
  const proof = await deriveProof(password, params.salt, params.iterations);
  const res = await req<{ token: string; account?: Account }>(
    "/auth",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ login: login.trim(), proof }) },
    false,
  );
  keepToken(res.token);
  return { account: res.account ?? null, token: res.token };
}

/** Set a password from a one-time setup link; signs the person in. */
export async function setupPassword(login: string, code: string, password: string): Promise<{ account: Account; token: string }> {
  const params = await req<{ salt: string; iterations: number }>(
    `/auth/params?login=${encodeURIComponent(login.trim())}&setup=1`,
    {},
    false,
  );
  const proof = await deriveProof(password, params.salt, params.iterations);
  const res = await req<{ token: string; account: Account }>(
    "/auth/setup",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ login: login.trim(), code, proof }) },
    false,
  );
  keepToken(res.token);
  return res;
}

/** The signed-in account, fresh from the store (role changes and disabling apply at once). */
export async function fetchMe(): Promise<Account> {
  // When the account changed since sign-in (a role, a Staff link) the Worker
  // hands back a token that carries it.
  const a = await req<Account & { token?: string }>("/me");
  if (a.token) keepToken(a.token);
  const { token: _t, ...account } = a;
  return account;
}

export function listAccounts(opts: { asYourself?: boolean } = {}): Promise<{ accounts: Account[] }> {
  return req("/accounts", opts.asYourself ? { headers: AS_YOURSELF } : {});
}

export function saveAccount(a: Partial<Account> & { id: string }): Promise<{ ok: true; record: Account; created: boolean }> {
  return req(`/accounts/${encodeURIComponent(a.id)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(a),
  });
}

/** A one-time setup code (72 h). Returned once; the Worker keeps only its hash. */
/** What happened to the welcome email, when one was asked for. */
export type InviteEmail = { ok: boolean; to: string | null; at?: string; error?: string };

/**
 * A one-time setup link for the account. With sendEmail, the registry also emails
 * the person their login and the link (accounts that sign in with an email address).
 */
export function inviteAccount(
  id: string,
  opts: { sendEmail?: boolean } = {},
): Promise<{ ok: true; login: string; exp: string; code: string; email?: InviteEmail }> {
  return req(`/accounts/${encodeURIComponent(id)}/invite`, {
    method: "POST",
    ...(opts.sendEmail ? { body: JSON.stringify({ sendEmail: true }), headers: { "content-type": "application/json" } } : {}),
  });
}

/** The link a person opens to set their password. */
export function setupLink(login: string, code: string): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#/setup?login=${encodeURIComponent(login)}&code=${encodeURIComponent(code)}`;
}

/** The live registry, straight from the store rather than a build snapshot. */
export function fetchRegistry(opts: { asYourself?: boolean } = {}): Promise<Registry> {
  return req<Registry>("/registry", opts.asYourself ? { headers: AS_YOURSELF } : {});
}

/**
 * Create or update one record.
 *
 * Deliberately sends only the record being edited. The server merges it into
 * a copy of the document it has just read, so a browser tab left open since
 * this morning cannot revert whatever else has been saved in the meantime.
 */
export type SaveResult<T> = {
  ok: true;
  record: T;
  created: boolean;
  /** Assignments retired because this one took over their station or person. */
  replaced?: string[];
  /** A new person's login code, returned once, on creation. */
  pin?: string;
  /** Set when the person saved but their code could not be issued. */
  pinError?: string;
};

export function saveRecord<T extends { id: string }>(
  kind: RegistryKind,
  record: T,
): Promise<SaveResult<T>> {
  return req(`/registry/${kind}/${encodeURIComponent(record.id)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(record),
  });
}

/**
 * Retire a record, or delete it outright.
 *
 * Retiring is the default because it is almost always what is meant: the
 * record stops being offered to operators, but recordings that already
 * reference it still resolve. A hard delete is refused by the server while
 * anything still points at it.
 */
export function deleteRecord(
  kind: RegistryKind,
  id: string,
  hard = false,
): Promise<{ ok: true }> {
  return req(
    `/registry/${kind}/${encodeURIComponent(id)}${hard ? "?hard=1" : ""}`,
    { method: "DELETE" },
  );
}

export type StaffCodes = {
  /** Operator id → 4-digit login code. */
  pins: Record<string, string>;
  issued: Record<string, { at: string; by: string }>;
};

/**
 * Every person's login code. Admins only, and never part of the registry
 * document, which is the kind of thing that ends up in a public bundle.
 */
export function fetchStaffCodes(): Promise<StaffCodes> {
  return req<StaffCodes>("/staff/codes");
}

/** Issue a fresh code, invalidating the old one at the next station sync. */
export function regenerateStaffCode(operatorId: string): Promise<{ pin: string }> {
  return req(`/staff/${encodeURIComponent(operatorId)}/code`, { method: "POST" });
}

export type RecordingFlag = { reason: string; label?: string; by: string; at: string };

/** A one-click mark with no note: a favourite or an approval. */
export type RecordingMark = { label?: string; by: string; at: string };
export type MarkKind = "favourites" | "approvals";

/**
 * Recordings an admin has flagged as possibly bad, favourited or approved,
 * keyed by `sessionFlagKey`/`itemFlagKey` in context/Flags.tsx. Admins only:
 * a separate object that clients cannot read.
 */
export function fetchFlags(): Promise<{
  flags: Record<string, RecordingFlag>;
  favourites?: Record<string, RecordingMark>;
  approvals?: Record<string, RecordingMark>;
}> {
  return req("/flags");
}

export function setMark(kind: MarkKind, key: string, label?: string): Promise<{ mark: RecordingMark }> {
  return req(`/${kind}/${encodeURIComponent(key)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ label }),
  });
}

export function clearMark(kind: MarkKind, key: string): Promise<{ removed: boolean }> {
  return req(`/${kind}/${encodeURIComponent(key)}`, { method: "DELETE" });
}

// Was a guardrail stop fair? (infra/registry-api "Guardrail verdicts"), keyed by
// the stop's evidence file under _monitor/guardrail/.
export type GuardrailVerdictValue = "fair" | "not_fair";
export interface GuardrailVerdict {
  verdict: GuardrailVerdictValue;
  note?: string;
  by: string;
  at: string;
}

export function getGuardrailVerdicts(): Promise<{ verdicts: Record<string, GuardrailVerdict> }> {
  return req("/guardrail/verdicts");
}

export function setGuardrailVerdict(key: string, verdict: GuardrailVerdictValue | null, note?: string): Promise<{ verdict: GuardrailVerdict | null }> {
  return req("/guardrail/verdict", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key, verdict, ...(note ? { note } : {}) }),
  });
}

export function setFlag(key: string, reason: string, label?: string): Promise<{ flag: RecordingFlag }> {
  return req(`/flags/${encodeURIComponent(key)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reason, label }),
  });
}

export function clearFlag(key: string): Promise<{ removed: boolean }> {
  return req(`/flags/${encodeURIComponent(key)}`, { method: "DELETE" });
}

export type RegistryHealth = {
  ok: boolean;
  schemaVersion: number;
  store: string | null;
  staffCodes?: string | null;
  flags?: string | null;
  signable: boolean;
  auth: {
    cloudflareAccess: boolean;
    password: boolean;
    sessionSecret: boolean;
  };
};

/** Setup check: reports which pieces resolve, so a missing variable shows up
 *  here rather than as a 500 on somebody's first save. */
export function health(): Promise<RegistryHealth> {
  return req<RegistryHealth>("/health", {}, false);
}

// ---------------- Feedback to the station screens ----------------
//
// A note from Monitoring to the person who recorded a take (or to everyone),
// shown on the station's screens between takes until acknowledged. Stored by
// the registry Worker in _registry/feedback.json; images beside it. Stations
// write their acknowledgements; the Worker merges them into this list.

export type FeedbackScope = "person" | "team";

export type FeedbackAck = {
  operatorId: string | null;
  operatorCode: string | null;
  operatorName: string | null;
  station: string | null;
  at: string | null;
};

export type FeedbackClipRef = {
  indexKey?: string | null;
  station?: string | null;
  task?: string | null;
  recordedAt?: string | null;
  atSec?: number | null;
  operator?: string | null;
};

export type FeedbackItem = {
  id: string;
  scope: FeedbackScope;
  operatorId: string | null;
  operatorCode: string | null;
  operatorName: string | null;
  station: string | null;
  takeId: string | null;
  clip: FeedbackClipRef | null;
  message: string;
  image: string | null;
  createdBy: { sub: string; name: string; role?: string };
  createdAt: string;
  expiresAt: string | null;
  retractedAt?: string;
  retractedBy?: string;
  /** Added by GET /feedback. */
  acks: FeedbackAck[];
  status: "open" | "acknowledged" | "expired" | "retracted";
  /** Team items: active staff who should see it. */
  audience?: number;
};

export type NewFeedback = {
  scope: FeedbackScope;
  operatorId?: string | null;
  message: string;
  takeId?: string | null;
  clip?: FeedbackClipRef;
};

export function listFeedback(days = 30): Promise<{ items: FeedbackItem[]; stationsRead: string[]; teamTtlDays: number }> {
  return req(`/feedback?days=${days}`);
}

/** Store the (already annotated) JPEG first, then the item that names it. */
export async function createFeedback(fb: NewFeedback, image: Blob | null): Promise<{ item: FeedbackItem }> {
  let imageId: string | undefined;
  if (image) {
    const r = await req<{ imageId: string }>("/feedback/images", {
      method: "POST",
      headers: { "content-type": "image/jpeg" },
      body: image,
    });
    imageId = r.imageId;
  }
  return req("/feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...fb, ...(imageId ? { imageId } : {}) }),
  });
}

export function retractFeedback(id: string): Promise<{ item: FeedbackItem }> {
  return req(`/feedback/${encodeURIComponent(id)}/retract`, { method: "POST" });
}

/** An item's image as an object URL (the endpoint needs the Authorization header). */
export async function feedbackImageUrl(id: string): Promise<string> {
  const t = token();
  if (!ENDPOINT || !t) throw new RegistryApiError(401, "Not signed in");
  const res = await fetch(`${ENDPOINT}/feedback/${encodeURIComponent(id)}/image`, { headers: withView({ Authorization: `Bearer ${t}` }) });
  if (!res.ok) throw new RegistryApiError(res.status, `HTTP ${res.status}`);
  return URL.createObjectURL(await res.blob());
}
