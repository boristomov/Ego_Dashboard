import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { can, isTeamRole, type Feature, type Role } from "../lib/roles";
import { getViewAs, setViewAs as storeViewAs, type ViewAs } from "../lib/viewAs";

// ---------------------------------------------------------------------------
// Sign-in, server-side.
//
// Accounts live with the registry Worker (infra/registry-api, accounts.json),
// not in this bundle: nothing a browser downloads holds a password hash. The
// browser derives a PBKDF2 proof with the account's own salt; the Worker
// checks it and returns a session token with the account's role signed in.
// Every Worker (registry, projects, monitoring) enforces that role on every
// request; this file only decides which pages to offer.
//
// Four roles (src/lib/roles.ts): Dev (everything), Lead (everything but Client
// connections), Client (their projects in the data browser) and Operator
// (their own performance dashboard). Operators sign in with their staff ID (MY-001).
//
// New accounts get a one-time setup link (72 h): the person sets their own
// password, so no one else ever knows it.
// ---------------------------------------------------------------------------

export type { Role } from "../lib/roles";

export type Session = {
  /** What the person signs in with: an email, or an operator's staff ID (MY-001). */
  email: string;
  role: Role;
  name: string;
  accountId: string;
  operatorId?: string | null;
  /** Client accounts: the projects they may open. */
  projects?: string[];
  /** Issued at (epoch ms). */
  iat: number;
  /** Expires at (epoch ms). */
  exp: number;
};

/** Kept for the registry sign-in bar: what someone typed is their login. */
export function registryUserFor(input: string): string {
  return input.trim();
}

/** A project open to every client of another (mirrors DEFAULT_ACCESS in infra/projects/worker.js). */
const SAME_ACCESS: Record<string, string> = { "wirestock-my": "wirestock" };

/** The project deliveries an account is offered (the team: all of them). */
export function userProjects(session: Session | null): string[] | "all" {
  if (session && isTeamRole(session.role)) return "all";
  const own = session?.projects ?? [];
  const extra = Object.keys(SAME_ACCESS).filter((p) => !own.includes(p) && own.includes(SAME_ACCESS[p]));
  // Right after the project it follows, so the tabs read Wirestock, Wirestock MY, ...
  return own.flatMap((p) => [p, ...extra.filter((x) => SAME_ACCESS[x] === p)]);
}

const SESSION_KEY = "ego_auth_session_v3";
const LEGACY_SESSION_KEYS = ["ego_auth_session_v1", "ego_auth_session_v2"];
const INSTALL_KEY = "ego_auth_install_v1";
const THROTTLE_KEY = "ego_auth_throttle_v1";

// The Worker's token lasts 12 h; the session never outlives it.
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FREE_ATTEMPTS = 5;
const BASE_LOCKOUT_MS = 30 * 1000;
const MAX_LOCKOUT_MS = 15 * 60 * 1000;

type AccountLike = {
  id: string;
  login: string;
  role: string;
  name: string;
  operatorId?: string | null;
  projects?: string[];
  company?: string | null;
};

type AuthContextValue = {
  session: Session | null;
  role: Role;
  /** Dev or Lead. */
  isTeam: boolean;
  /** Dev or Lead: the internal pages. Client connections needs isDev. */
  isAdmin: boolean;
  isDev: boolean;
  can: (feature: Feature) => boolean;
  /** True once the stored session has been validated (or found absent). */
  ready: boolean;
  signIn: (login: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  /** Adopt a session the Worker just issued (the setup page). */
  adopt: (account: AccountLike) => Promise<void>;
  signOut: () => void;
  /** The signed-in account itself, whatever view is on. */
  realSession: Session | null;
  /** A Dev looking through another role's eyes (read-only), or null. */
  viewAs: ViewAs | null;
  /** Devs only: switch the view (null = yourself). Reloads into the new view. */
  setViewAs: (v: ViewAs | null) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an <AuthProvider>");
  return ctx;
}

// --- crypto helpers --------------------------------------------------------

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(text: string): Promise<string> {
  return bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// --- session integrity ------------------------------------------------------

// The stored session only says which pages to draw; the token is what the
// Workers trust. The checksum still stops a casual edit (role → "dev") from
// redrawing the navigation, and /me re-reads the role from the server.
function getInstallKey(): string {
  try {
    let k = localStorage.getItem(INSTALL_KEY);
    if (!k) {
      k = bytesToHex(crypto.getRandomValues(new Uint8Array(16)).buffer);
      localStorage.setItem(INSTALL_KEY, k);
    }
    return k;
  } catch {
    return "ephemeral";
  }
}

type StoredSession = Session & { sig: string };

function signSession(s: Session): Promise<string> {
  return sha256Hex(
    [s.email, s.role, s.name, s.accountId, (s.projects || []).join(","), s.iat, s.exp, getInstallKey()].join("|"),
  );
}

async function persistSession(s: Session): Promise<void> {
  try {
    const stored: StoredSession = { ...s, sig: await signSession(s) };
    localStorage.setItem(SESSION_KEY, JSON.stringify(stored));
  } catch {
    /* session still active in-memory */
  }
}

function clearStoredSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
    for (const k of LEGACY_SESSION_KEYS) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}

const ROLES: Role[] = ["dev", "lead", "client", "operator"];

async function loadSession(): Promise<Session | null> {
  try {
    for (const k of LEGACY_SESSION_KEYS) localStorage.removeItem(k);
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<StoredSession>;
    const { isSignedIn } = await import("../lib/registryApi");
    if (
      !p ||
      typeof p.email !== "string" ||
      !ROLES.includes(p.role as Role) ||
      typeof p.accountId !== "string" ||
      typeof p.iat !== "number" ||
      typeof p.exp !== "number" ||
      typeof p.sig !== "string" ||
      Date.now() >= p.exp ||
      !isSignedIn()
    ) {
      clearStoredSession();
      return null;
    }
    const candidate: Session = {
      email: p.email,
      role: p.role as Role,
      name: p.name || p.email,
      accountId: p.accountId,
      operatorId: p.operatorId ?? null,
      projects: p.projects ?? [],
      iat: p.iat,
      exp: p.exp,
    };
    if (!timingSafeEqualHex(await signSession(candidate), p.sig)) {
      clearStoredSession();
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
}

function sessionFrom(a: AccountLike, login: string): Session {
  const now = Date.now();
  const role = (ROLES.includes(a.role as Role) ? a.role : "lead") as Role;
  return {
    email: a.login || login,
    role,
    name: a.name || login,
    accountId: a.id,
    operatorId: a.operatorId ?? null,
    projects: a.projects ?? [],
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
}

// --- sign-in throttling -----------------------------------------------------

type ThrottleState = Record<string, { fails: number; until: number }>;

function readThrottle(): ThrottleState {
  try {
    return JSON.parse(localStorage.getItem(THROTTLE_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeThrottle(t: ThrottleState): void {
  try {
    localStorage.setItem(THROTTLE_KEY, JSON.stringify(t));
  } catch {
    /* ignore */
  }
}

function lockedRemainingMs(login: string): number {
  const t = readThrottle()[login];
  return t ? Math.max(0, t.until - Date.now()) : 0;
}

function recordFailure(login: string): void {
  const all = readThrottle();
  const cur = all[login] ?? { fails: 0, until: 0 };
  const fails = cur.fails + 1;
  let until = 0;
  if (fails >= MAX_FREE_ATTEMPTS) {
    until = Date.now() + Math.min(BASE_LOCKOUT_MS * 2 ** (fails - MAX_FREE_ATTEMPTS), MAX_LOCKOUT_MS);
  }
  all[login] = { fails, until };
  writeThrottle(all);
}

function clearFailures(login: string): void {
  const all = readThrottle();
  if (all[login]) {
    delete all[login];
    writeThrottle(all);
  }
}

// --- provider ----------------------------------------------------------------

const GENERIC_ERROR = "Invalid login or password.";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  const signOut = useCallback(() => {
    clearStoredSession();
    storeViewAs(null);
    try {
      // Drop any vault-unlocked AWS credentials with the session.
      sessionStorage.removeItem("ego_admin_aws_v1");
    } catch {
      /* ignore */
    }
    void import("../lib/projectsApi").then(({ signOutProjects }) => signOutProjects());
    void import("../lib/registryApi").then(({ signOut: signOutRegistry }) => signOutRegistry());
    setSession(null);
  }, []);

  // Re-read the account from the server: a role change or a disabled account
  // applies on the next page load rather than when the token runs out.
  const refresh = useCallback(
    async (cur: Session) => {
      try {
        const { fetchMe } = await import("../lib/registryApi");
        const a = await fetchMe();
        const next = { ...sessionFrom(a, cur.email), iat: cur.iat, exp: cur.exp };
        if (
          next.role !== cur.role ||
          next.name !== cur.name ||
          (next.operatorId || null) !== (cur.operatorId || null) ||
          (next.projects || []).join() !== (cur.projects || []).join()
        ) {
          setSession(next);
          await persistSession(next);
        }
      } catch (e) {
        if ((e as { status?: number })?.status === 401) signOut();
      }
    },
    [signOut],
  );

  useEffect(() => {
    let cancelled = false;
    void loadSession().then((s) => {
      if (cancelled) return;
      if (s) {
        setSession(s);
        void refresh(s);
      }
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  // Expire the in-memory session when its deadline passes, and keep tabs in
  // sync (signing out in one tab signs out all of them).
  useEffect(() => {
    const tick = window.setInterval(() => {
      setSession((cur) => {
        if (cur && Date.now() >= cur.exp) {
          clearStoredSession();
          return null;
        }
        return cur;
      });
    }, 30_000);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== SESSION_KEY) return;
      if (e.newValue === null) setSession(null);
      else void loadSession().then(setSession);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const adopt = useCallback(async (a: AccountLike) => {
    const next = sessionFrom(a, a.login);
    setSession(next);
    await persistSession(next);
  }, []);

  const signIn = useCallback(async (login: string, password: string) => {
    const l = login.trim().toLowerCase();
    if (!l || !password) return { ok: false, error: GENERIC_ERROR };

    const lockedMs = lockedRemainingMs(l);
    if (lockedMs > 0) {
      const secs = Math.ceil(lockedMs / 1000);
      return {
        ok: false,
        error: `Too many attempts. Try again in ${secs >= 60 ? `${Math.ceil(secs / 60)} min` : `${secs}s`}.`,
      };
    }

    // Whoever signs in starts without the previous person's tokens.
    const [{ signOutProjects }, registry] = await Promise.all([
      import("../lib/projectsApi"),
      import("../lib/registryApi"),
    ]);
    signOutProjects();
    registry.signOut();

    if (!registry.REGISTRY_WRITE_CONFIGURED) {
      return { ok: false, error: "Sign-in is not available on this build." };
    }
    let account: AccountLike;
    try {
      const res = await registry.signIn(login, password);
      // An original registry admin with no account yet signs in as a Lead.
      account = res.account ?? { id: l, login: l, role: "lead", name: login.trim() };
    } catch (e) {
      if ((e as { status?: number })?.status === 401) {
        recordFailure(l);
        return { ok: false, error: GENERIC_ERROR };
      }
      return { ok: false, error: "The sign-in service did not answer. Check the connection and try again." };
    }
    clearFailures(l);
    storeViewAs(null);
    const next = sessionFrom(account, login.trim());
    setSession(next);
    await persistSession(next);

    if (next.role === "dev") {
      // Unlock the encrypted admin vault (Client connections) where this
      // person has one. Lazy import keeps it off the public path.
      void import("../lib/adminVault")
        .then(async ({ unsealAdminVault }) => {
          const creds = await unsealAdminVault(next.email, password);
          if (creds) {
            const { saveAdminCreds } = await import("../lib/leadsAdmin");
            saveAdminCreds(creds);
          }
        })
        .catch(() => {
          /* vault unlock is best-effort */
        });
    }
    if (next.role === "client") {
      // Client sign-ins go to the activity feed (it is about client and public
      // behaviour, not the team's).
      void import("../lib/lead")
        .then(({ submitLead }) =>
          submitLead({ type: "signin", email: next.email, company: account.company || "", role: next.role, consent: true }),
        )
        .catch(() => {
          /* best-effort */
        });
    }
    return { ok: true };
  }, []);

  const setViewAs = useCallback((v: ViewAs | null) => {
    storeViewAs(v);
    // Every page loads its data for the role it sees; start the new view clean.
    window.location.hash = "#/";
    window.location.reload();
  }, []);

  const value = useMemo<AuthContextValue>(() => {
    // Only a Dev may look through another role's eyes; anyone else's stale view is ignored.
    const view = session?.role === "dev" ? getViewAs() : null;
    // A visitor has no session at all, exactly as when signed out.
    const seen: Session | null =
      session && view
        ? view.role === "public"
          ? null
          : { ...session, role: view.role, name: view.name || session.name, operatorId: view.op ?? null, projects: view.projects ?? [] }
        : session;
    const role: Role = seen?.role ?? "public";
    return {
      session: seen,
      realSession: session,
      viewAs: view,
      setViewAs,
      role,
      isTeam: isTeamRole(role),
      isAdmin: isTeamRole(role),
      isDev: role === "dev",
      can: (f: Feature) => can(role, f),
      ready,
      signIn,
      adopt,
      signOut,
    };
  }, [session, ready, signIn, adopt, signOut, setViewAs]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
