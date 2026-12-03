import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { KeyRound } from "lucide-react";
import { useAuth } from "../context/Auth";
import { setupPassword } from "../lib/registryApi";

/**
 * The one-time setup link (#/setup?login=…&code=…): the person chooses their
 * own password, so nobody who created the account ever knows it. The browser
 * derives the proof; the password never leaves this page.
 */
export function SetupPasswordPage() {
  const loc = useLocation();
  const navigate = useNavigate();
  const { adopt } = useAuth();
  const q = new URLSearchParams(loc.search);
  const login = q.get("login") || "";
  const code = q.get("code") || "";
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const weak = pw.length > 0 && pw.length < 10;
  const mismatch = pw2.length > 0 && pw !== pw2;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || weak || mismatch || !pw) return;
    setBusy(true);
    setError(null);
    try {
      const { account } = await setupPassword(login, code, pw);
      await adopt(account);
      navigate(account.role === "operator" ? "/me" : account.role === "client" ? "/catalogue" : "/dashboard", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Setup failed");
    } finally {
      setBusy(false);
    }
  };

  if (!login || !code) {
    return (
      <div className="grid min-h-[60vh] place-items-center text-center text-sm text-text-muted">
        This setup link is incomplete. Ask whoever invited you for a new one.
      </div>
    );
  }

  return (
    <div className="grid min-h-[70vh] place-items-center">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-border bg-panel p-6 shadow-2xl">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-accent/30 bg-accent/10 text-accent-hover">
          <KeyRound size={22} />
        </div>
        <h1 className="mt-4 text-center text-xl font-semibold tracking-tight">Set your password</h1>
        <p className="mt-1 text-center text-sm text-text-muted">
          for <span className="font-mono text-text">{login}</span>
        </p>
        <label className="mt-5 block">
          <span className="mb-1 block text-[0.72rem] font-semibold uppercase tracking-wider text-text-muted">New password</span>
          <input
            type="password"
            autoComplete="new-password"
            autoFocus
            className="input-base"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
          />
        </label>
        {weak && <p className="mt-1 text-xs text-amber-300">At least 10 characters.</p>}
        <label className="mt-3 block">
          <span className="mb-1 block text-[0.72rem] font-semibold uppercase tracking-wider text-text-muted">Again</span>
          <input
            type="password"
            autoComplete="new-password"
            className="input-base"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
          />
        </label>
        {mismatch && <p className="mt-1 text-xs text-amber-300">The two do not match.</p>}
        {error && <p className="mt-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">{error}</p>}
        <button type="submit" disabled={busy || !pw || weak || mismatch} className="btn mt-5 w-full justify-center !border-accent/40 !text-accent-hover">
          {busy ? "Saving…" : "Save and sign in"}
        </button>
        <p className="mt-3 text-center text-[0.7rem] text-text-dim">The link works once and expires 72 hours after it was made.</p>
      </form>
    </div>
  );
}

