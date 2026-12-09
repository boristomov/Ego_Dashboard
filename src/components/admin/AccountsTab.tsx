// Dashboard accounts: who can sign in to egodash, and as what.
//
// Devs manage every account; Leads see and invite operators only (the
// registry Worker enforces the same rule). A new account, or a forgotten
// password, gets a one-time setup link: the person sets their own password.

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Copy, Link2, Loader2, Mail, Plus, UserCog } from "lucide-react";
import type { Registry } from "../../lib/registry";
import {
  inviteAccount,
  listAccounts,
  type InviteEmail,
  saveAccount,
  setupLink,
  type Account,
  type AccountRole,
} from "../../lib/registryApi";
import { ROLE_HINT, ROLE_LABEL } from "../../lib/roles";
import { useAuth } from "../../context/Auth";

const ROLE_TONE: Record<AccountRole, string> = {
  dev: "border-fuchsia-400/50 bg-fuchsia-500/15 text-fuchsia-200",
  lead: "border-accent/50 bg-accent/15 text-accent-hover",
  client: "border-sky-400/50 bg-sky-500/15 text-sky-200",
  operator: "border-emerald-400/50 bg-emerald-500/15 text-emerald-200",
};

function slug(s: string): string {
  return s.toLowerCase().replace(/@.*/, "").replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "account";
}

export function AccountsTab({ registry, canEdit }: { registry: Registry; canEdit: boolean }) {
  const { isDev, session } = useAuth();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ id: string; url: string; exp: string; email?: InviteEmail; emailAsked: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  // The role the new-account form opens with (null: closed).
  const [adding, setAdding] = useState<AccountRole | null>(null);

  const load = useCallback(() => {
    listAccounts()
      .then((r) => {
        setAccounts(r.accounts);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load accounts"));
  }, []);
  useEffect(load, [load]);

  const invite = async (a: Account, sendEmail = false) => {
    try {
      const r = await inviteAccount(a.id, { sendEmail });
      setLink({ id: a.id, url: setupLink(r.login, r.code), exp: r.exp, email: r.email, emailAsked: sendEmail });
      setCopied(false);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not make a setup link");
    }
  };

  const linkStaff = async (a: Account, operatorId: string) => {
    try {
      await saveAccount({ id: a.id, operatorId: operatorId || null });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    }
  };
  const staffById = useMemo(() => new Map(registry.operators.map((o) => [o.id, o])), [registry.operators]);
  const linkedIds = useMemo(() => new Set((accounts || []).map((a) => a.operatorId).filter(Boolean)), [accounts]);

  const toggleDisabled = async (a: Account) => {
    try {
      await saveAccount({ id: a.id, disabled: !a.disabled });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    }
  };

  const byRole = useMemo(() => {
    const order: AccountRole[] = ["dev", "lead", "client", "operator"];
    return order
      .map((r) => ({ role: r, list: (accounts || []).filter((a) => a.role === r) }))
      // An empty group still shows when this account can add to it (its Add button).
      .filter((g) => g.list.length || (accounts && canEdit && (isDev || g.role === "operator")));
  }, [accounts, canEdit, isDev]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-text-muted">
          {isDev
            ? "Everyone who can sign in to egodash. A new account, or a forgotten password, gets a one-time setup link: the person chooses their own password."
            : "Operators who can sign in to see their own performance. Make a setup link and hand it to them; they choose their own password."}
        </p>
        {canEdit && (
          <button className="btn !border-accent/40 !text-accent-hover" onClick={() => setAdding("operator")}>
            <Plus size={15} /> New account
          </button>
        )}
      </div>

      {error && <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</div>}

      {link && (
        <div className="grid gap-2 rounded-lg border border-accent/40 bg-accent/10 p-3 text-sm">
          <div className="font-semibold text-text">Setup link for {link.id}</div>
          {link.emailAsked &&
            (link.email?.ok ? (
              <div className="flex items-center gap-1.5 text-emerald-200">
                <Mail size={14} /> Emailed their login and this link to {link.email.to}.
              </div>
            ) : (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-amber-200">
                Not emailed{link.email?.error ? `: ${link.email.error}` : " (the sign-in service has not been updated yet)"}. Send them the link below yourself.
              </div>
            ))}
          <div className="text-text-muted">
            Works once, until {new Date(link.exp).toLocaleString()}. It is shown only now; send it to the person directly.
          </div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded border border-border bg-input px-2 py-1 font-mono text-xs">{link.url}</code>
            <button
              className="btn"
              onClick={() => {
                void navigator.clipboard.writeText(link.url).then(() => setCopied(true));
              }}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}

      {!accounts && !error && (
        <div className="flex items-center gap-2 text-sm text-text-muted">
          <Loader2 size={14} className="animate-spin" /> Loading accounts…
        </div>
      )}

      {byRole.map((g) => (
        <section key={g.role} className="grid gap-2">
          <h3 className="flex items-baseline gap-2 text-sm font-semibold uppercase tracking-wider text-text-muted">
            {ROLE_LABEL[g.role]}s <span className="text-xs font-normal normal-case tracking-normal text-text-dim">{ROLE_HINT[g.role]}</span>
            {canEdit && (isDev || g.role === "operator") && (
              <button
                type="button"
                className="ml-auto inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs font-medium normal-case tracking-normal text-text-muted hover:border-accent/50 hover:text-text"
                onClick={() => setAdding(g.role)}
              >
                <Plus size={12} /> Add {ROLE_LABEL[g.role].toLowerCase()}
              </button>
            )}
          </h3>
          <ul className="grid gap-2 md:grid-cols-2">
            {g.list.map((a) => (
              <li key={a.id} className={`flex items-center gap-3 rounded-lg border border-border bg-panel/60 p-3 ${a.disabled ? "opacity-50" : ""}`}>
                <UserCog size={18} className="flex-shrink-0 text-text-muted" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold text-text">{a.name}</span>
                    <span className={`rounded border px-1.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wider ${ROLE_TONE[a.role]}`}>
                      {ROLE_LABEL[a.role]}
                    </span>
                    {a.disabled && <span className="text-xs text-red-300">disabled</span>}
                  </div>
                  <div className="truncate font-mono text-xs text-text-dim">{a.login}</div>
                  <div className="text-xs text-text-dim">
                    {a.invitePending ? "Setup link sent, not used yet" : a.hasPassword ? "Password set" : "No password yet"}
                    {a.role === "client" && a.projects?.length ? ` · projects: ${a.projects.join(", ")}` : ""}
                  </div>
                  {(a.role === "lead" || a.role === "dev") &&
                    (isDev && canEdit ? (
                      <label className="mt-1 flex items-center gap-1.5 text-xs text-text-muted">
                        Records as
                        <select
                          className="input-base !w-auto !py-0.5 !text-xs"
                          value={a.operatorId || ""}
                          onChange={(e) => void linkStaff(a, e.target.value)}
                        >
                          <option value="">doesn't record</option>
                          {registry.operators
                            .filter((o) => o.state !== "retired" && (o.id === a.operatorId || !linkedIds.has(o.id)))
                            .map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.code} · {o.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    ) : (
                      a.operatorId && (
                        <div className="text-xs text-text-muted">
                          Records as {staffById.get(a.operatorId)?.code || a.operatorId}
                        </div>
                      )
                    ))}
                </div>
                {canEdit && (
                  <div className="flex flex-shrink-0 flex-col gap-1">
                    <button className="btn !py-1 text-xs" onClick={() => void invite(a)} title="Make a one-time setup link (new password)">
                      <Link2 size={12} /> {a.hasPassword ? "Reset link" : "Setup link"}
                    </button>
                    {a.role !== "operator" && a.login.includes("@") && !a.disabled && (
                      <button
                        className="btn !py-1 text-xs"
                        onClick={() => void invite(a, true)}
                        title={`Email ${a.login} their login and a new one-time link to set their password`}
                      >
                        <Mail size={12} /> Email link
                      </button>
                    )}
                    {a.id !== session?.accountId && (
                      <button className="btn !py-1 text-xs" onClick={() => void toggleDisabled(a)}>
                        {a.disabled ? "Enable" : "Disable"}
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {adding && (
        <NewAccount
          registry={registry}
          isDev={isDev}
          initialRole={adding}
          taken={new Set((accounts || []).map((a) => a.id))}
          linked={linkedIds}
          onClose={() => setAdding(null)}
          onCreated={(a, sendEmail) => {
            setAdding(null);
            load();
            void invite(a, sendEmail);
          }}
        />
      )}
    </div>
  );
}

function NewAccount({
  registry,
  isDev,
  initialRole,
  taken,
  linked,
  onClose,
  onCreated,
}: {
  registry: Registry;
  isDev: boolean;
  initialRole: AccountRole;
  taken: Set<string>;
  linked: Set<string | null | undefined>;
  onClose: () => void;
  onCreated: (a: Account, sendEmail: boolean) => void;
}) {
  const [role, setRole] = useState<AccountRole>(isDev ? initialRole : "operator");
  const [operatorId, setOperatorId] = useState("");
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [company, setCompany] = useState("");
  const [projects, setProjects] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Accounts that sign in with an email address get their login and setup link by email.
  const [sendEmail, setSendEmail] = useState(true);

  const op = registry.operators.find((o) => o.id === operatorId);
  const effLogin = role === "operator" ? op?.code || "" : login.trim();
  const effName = role === "operator" ? op?.name || "" : name.trim();
  const roles: AccountRole[] = isDev ? ["operator", "lead", "dev", "client"] : ["operator"];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    let id = slug(role === "operator" ? op?.code || effName : effLogin);
    for (let i = 2; taken.has(id); i++) id = `${slug(effLogin)}-${i}`;
    try {
      const r = await saveAccount({
        id,
        role,
        login: effLogin,
        name: effName,
        company: company.trim() || null,
        operatorId: role === "client" ? null : operatorId || null,
        projects: role === "client" ? projects.split(",").map((p) => p.trim()).filter(Boolean) : [],
      });
      onCreated(r.record, role !== "operator" && sendEmail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the account");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[200] grid place-items-center bg-black/80 p-4" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="grid w-full max-w-md gap-3 rounded-xl border border-border bg-panel p-5">
        <h3 className="text-lg font-semibold">New account</h3>
        <label className="grid gap-1 text-sm">
          <span className="text-text-muted">Role</span>
          <select className="input-base" value={role} onChange={(e) => setRole(e.target.value as AccountRole)}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}: {ROLE_HINT[r]}
              </option>
            ))}
          </select>
        </label>
        {role === "operator" ? (
          <label className="grid gap-1 text-sm">
            <span className="text-text-muted">Person (from Staff); they sign in with their staff ID, e.g. MY-001</span>
            <select className="input-base" value={operatorId} onChange={(e) => setOperatorId(e.target.value)} required>
              <option value="">Choose…</option>
              {registry.operators
                .filter((o) => o.state !== "retired" && !linked.has(o.id))
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} · {o.code} · {o.site}
                  </option>
                ))}
            </select>
            <span className="text-xs text-text-dim">
              Someone new? Add them in Staff › Add staff member: one step saves them, makes this account and emails them their details.
              For someone already in Staff, "Give egodash access" on their row does the same.
            </span>
          </label>
        ) : (
          <>
            <label className="grid gap-1 text-sm">
              <span className="text-text-muted">Name</span>
              <input className="input-base" value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-text-muted">Email (their login)</span>
              <input className="input-base" type="email" value={login} onChange={(e) => setLogin(e.target.value)} required />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-text-muted">Company</span>
              <input className="input-base" value={company} onChange={(e) => setCompany(e.target.value)} />
            </label>
            {(role === "lead" || role === "dev") && (
              <label className="grid gap-1 text-sm">
                <span className="text-text-muted">Also records as (from Staff), so their takes show in Performance</span>
                <select className="input-base" value={operatorId} onChange={(e) => setOperatorId(e.target.value)}>
                  <option value="">Doesn't record</option>
                  {registry.operators
                    .filter((o) => o.state !== "retired" && !linked.has(o.id))
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.code} · {o.name} · {o.site}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {role === "client" && (
              <label className="grid gap-1 text-sm">
                <span className="text-text-muted">Projects they may open (comma separated ids)</span>
                <input className="input-base" value={projects} onChange={(e) => setProjects(e.target.value)} placeholder="wirestock, samples" />
              </label>
            )}
          </>
        )}
        {role !== "operator" && (
          <label className="flex items-start gap-2 text-sm text-text-muted">
            <input type="checkbox" className="mt-1" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
            <span>
              Email them their login and a one-time link to set their password
              <span className="block text-xs text-text-dim">From egodash@aithoth.com; replies come to you. The link is also shown here.</span>
            </span>
          </label>
        )}
        {error && <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn !border-accent/40 !text-accent-hover" disabled={busy || !effLogin || !effName}>
            {busy ? "Creating…" : role !== "operator" && sendEmail ? "Create and email setup link" : "Create and make setup link"}
          </button>
        </div>
      </form>
    </div>
  );
}
