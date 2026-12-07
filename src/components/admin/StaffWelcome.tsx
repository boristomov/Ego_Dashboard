// What onboarding did, part by part, and the dialog for giving someone already
// in Staff egodash access or sending their welcome email again.
//
// The Worker reports each part on its own (infra/registry-api, "Staff
// onboarding"), and nothing that landed is undone, so this view has to make a
// half-finished result obvious and finishable: a person saved but not emailed
// gets "Send welcome email" right here, and the message to copy.

import { useState } from "react";
import { Check, CircleAlert, CircleCheck, CircleMinus, Copy, Loader2, Mail, Send, UserPlus } from "lucide-react";
import type { Operator } from "../../lib/registry";
import { EMAIL_RE, sendWelcomePreview, welcomeStaff, type OnboardResult, type StaffAccessPerson } from "../../lib/onboardingApi";
import { Field, Modal, Note, Text } from "./formKit";

type Tone = "ok" | "err" | "off";

function Row({ tone, title, children }: { tone: Tone; title: string; children?: React.ReactNode }) {
  const Icon = tone === "ok" ? CircleCheck : tone === "err" ? CircleAlert : CircleMinus;
  const color = tone === "ok" ? "text-emerald-300" : tone === "err" ? "text-red-300" : "text-text-dim";
  return (
    <li className="flex gap-2.5 py-2">
      <Icon size={18} className={`mt-0.5 flex-shrink-0 ${color}`} />
      <div className="min-w-0 flex-1">
        <div className={`text-sm font-semibold ${tone === "off" ? "text-text-muted" : "text-text"}`}>{title}</div>
        {children && <div className="mt-0.5 text-sm text-text-muted">{children}</div>}
      </div>
    </li>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn !py-1 text-xs"
      onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : label}
    </button>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Each part of an onboarding or welcome, with the way to finish what did not happen. */
export function WelcomeResultView({ result, onDone, onChanged }: { result: OnboardResult; onDone: () => void; onChanged?: () => void }) {
  const [r, setR] = useState(result);
  const [to, setTo] = useState(r.email.ok === false ? r.email.to || "" : r.record?.email || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailed = r.email.ok === true;
  const accountWanted = !("skipped" in r.account);

  const sendAgain = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await welcomeStaff(r.operatorId, { email: to.trim(), sendEmail: true, account: accountWanted });
      setR({ ...next, person: r.person.created || r.person.updated ? r.person : next.person, record: r.record });
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send it");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y divide-border/60">
        {r.person.created ? (
          <Row tone="ok" title={`${r.name} saved as ${r.staffId}`} />
        ) : r.person.updated ? (
          <Row tone="ok" title="Email address saved on their Staff record" />
        ) : r.person.ok === false ? (
          <Row tone="err" title="Their email address was not saved">{r.person.error}</Row>
        ) : null}

        {r.code.ok ? (
          <Row tone="ok" title={r.code.issued ? (r.code.replaced ? "New staff code (the old one stops working)" : "Staff code issued") : "Staff code (kept)"}>
            <span className="font-mono text-3xl font-bold tracking-[0.3em] text-text">{r.code.pin}</span>
            <div className="text-xs text-text-dim">Unlocks the station's back screen. Not their egodash password.</div>
          </Row>
        ) : (
          <Row tone="err" title="No staff code">
            {r.code.error}. Use "Generate code" on the Staff tab.
          </Row>
        )}

        {"skipped" in r.account ? (
          <Row tone="off" title="No egodash account (not asked for)" />
        ) : r.account.ok ? (
          <Row tone="ok" title={r.account.created ? `egodash account made: ${r.account.login}` : `egodash account: ${r.account.login}`}>
            {r.account.hadPassword && "They had already set a password. The new link lets them choose a new one; the old one works until they do."}
          </Row>
        ) : (
          <Row tone="err" title="No egodash account">{r.account.error}</Row>
        )}

        {r.setupLink.ok === true && (
          <Row tone="ok" title="One-time setup link">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded border border-border bg-input px-2 py-1 font-mono text-xs">{r.setupLink.url}</code>
              <CopyButton text={r.setupLink.url} label="Copy" />
            </div>
            <div className="text-xs text-text-dim">Works once, until {when(r.setupLink.exp)}. Shown only now.</div>
          </Row>
        )}

        {"skipped" in r.email ? (
          <Row tone="off" title="Not emailed (not asked for)" />
        ) : r.email.ok ? (
          <Row tone="ok" title={`Welcome email sent to ${r.email.to}`}>
            {when(r.email.at)}.
          </Row>
        ) : (
          <Row tone="err" title={r.email.held ? "Welcome email held back" : "Welcome email not sent"}>
            {r.email.error}
          </Row>
        )}
      </ul>

      {!emailed && (
        <div className="grid gap-2 rounded-lg border border-border bg-input/50 p-3">
          <div className="text-sm font-semibold text-text">Send welcome email</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="input-base min-w-[14rem] flex-1 !py-1.5 !text-sm"
              type="email"
              placeholder="their email address"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
            <button className="btn !border-accent/40 !text-accent-hover" disabled={busy || !EMAIL_RE.test(to.trim())} onClick={() => void sendAgain()}>
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send
            </button>
            {r.message && <CopyButton text={`${r.message.subject}\n\n${r.message.text}`} label="Copy the message" />}
          </div>
          {accountWanted && <div className="text-xs text-text-dim">Sending makes a new setup link; the one above stops working.</div>}
          {error && <div className="text-sm text-red-300">{error}</div>}
        </div>
      )}

      <div className="flex justify-end">
        <button className="btn !px-4 !py-2 !text-sm" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

/** "Give egodash access" / "Resend welcome email" for someone already in Staff. */
export function WelcomeDialog({
  op,
  access,
  emailReady,
  onClose,
  onChanged,
}: {
  op: Operator;
  access: StaffAccessPerson | undefined;
  emailReady: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  // Fixed when opened: after "Give access" the reloaded row has an account.
  const [hasAccount] = useState(!!access?.account);
  const [email, setEmail] = useState(op.email || "");
  const [send, setSend] = useState(emailReady);
  const [newCode, setNewCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OnboardResult | null>(null);
  const emailOk = EMAIL_RE.test(email.trim());
  const title = hasAccount ? `Resend welcome email to ${op.name}` : `Give ${op.name} egodash access`;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await welcomeStaff(op.id, { account: true, sendEmail: send, email: email.trim() || null, newCode });
      setResult(r);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={title} subtitle={`${op.code} · ${op.site}`} icon={hasAccount ? Mail : UserPlus} onClose={onClose} width="max-w-lg">
      {result ? (
        <WelcomeResultView result={{ ...result, record: { ...op, email: email.trim() || op.email } }} onDone={onClose} onChanged={onChanged} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-text-muted">
            {hasAccount
              ? `Makes a new one-time setup link for ${access!.account!.login} and sends it with their staff ID and staff code.`
              : `Makes their egodash account (sign-in ${op.code}, role Operator) with a one-time setup link: they choose their own password.`}
          </p>
          {access?.account?.hasPassword && (
            <Note>
              {op.name} already set a password. The new link lets them choose a new one; their current password keeps working until they use it.
            </Note>
          )}
          {access?.account?.disabled && <Note kind="warn">Their account is disabled: enable it in Accounts first.</Note>}

          <label className="flex cursor-pointer items-start gap-2 text-sm text-text">
            <input type="checkbox" className="mt-1" checked={send} onChange={(e) => setSend(e.target.checked)} />
            <span>
              Email their details
              <span className="block text-text-dim">Staff ID, staff code, setup link, egodash and Training links.</span>
            </span>
          </label>
          {!emailReady && <Note kind="warn">Email is not set up on ego-registry yet: you will get the message to copy instead.</Note>}
          <Field label="Email" required={send} hint={op.email ? undefined : "Saved on their Staff record."}>
            <Text value={email} onChange={setEmail} placeholder="name@example.com" />
          </Field>
          {send && email.trim() && !emailOk && <Note kind="err">That is not an email address.</Note>}

          <label className="flex cursor-pointer items-start gap-2 text-sm text-text">
            <input type="checkbox" className="mt-1" checked={newCode} onChange={(e) => setNewCode(e.target.checked)} />
            <span>
              Also replace their staff code
              <span className="block text-text-dim">Off: the email has the code they already have. On: the old code stops working at each station's next sync.</span>
            </span>
          </label>

          {error && <Note kind="err">{error}</Note>}
          <div className="mt-2 flex justify-end gap-2">
            <button className="btn !px-4 !py-2 !text-sm" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              className="btn !border-accent/50 !bg-accent/15 !px-4 !py-2 !text-sm !text-accent-hover disabled:opacity-40"
              disabled={busy || (send && !emailOk) || !!access?.account?.disabled}
              onClick={() => void submit()}
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : send ? <Send size={14} /> : <UserPlus size={14} />}
              {send ? (hasAccount ? "Send again" : "Give access and email") : hasAccount ? "Make a new link" : "Give access"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Send the welcome email with sample details to any address, to see what new staff receive. */
export function WelcomePreviewDialog({ onClose }: { onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ok = EMAIL_RE.test(email.trim());

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await sendWelcomePreview(email.trim());
      setSentTo(r.to);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send it");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Preview the welcome email" subtitle="Sample details: nobody is registered" icon={Mail} onClose={onClose} width="max-w-md">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-muted">
          Sends the email new staff get, filled with a sample name, staff ID and code. The button in it only opens egodash.
        </p>
        <Field label="Send to" required>
          <Text value={email} onChange={setEmail} placeholder="you@example.com" />
        </Field>
        {sentTo && <Note>Sent to {sentTo}. It should arrive within a minute (check spam the first time).</Note>}
        {error && <Note kind="err">{error}</Note>}
        <div className="mt-1 flex justify-end gap-2">
          <button className="btn !px-4 !py-2 !text-sm" onClick={onClose} disabled={busy}>
            {sentTo ? "Done" : "Cancel"}
          </button>
          <button
            className="btn !border-accent/50 !bg-accent/15 !px-4 !py-2 !text-sm !text-accent-hover disabled:opacity-40"
            disabled={busy || !ok}
            onClick={() => void send()}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {sentTo ? "Send again" : "Send preview"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
