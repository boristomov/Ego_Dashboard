// Onboarding a person in one step, kept by the registry Worker
// (infra/registry-api, "Staff onboarding and welcome emails"):
// POST /staff/onboard saves a new person, issues their staff code, makes their
// operator account (login = staff ID) with a one-time setup link, and emails
// them all of it; POST /staff/<id>/welcome does the same for someone already
// in Staff. Each part comes back with its own outcome, so a person saved but
// not emailed shows as exactly that. GET /staff/access is the Staff tab's view
// of who has egodash access and when they were last emailed.

import { registryRequest } from "./registryApi";
import type { Operator } from "./registry";

export type StepFailed = { ok: false; error: string };
export type StepSkipped = { skipped: true; ok?: undefined };

export type OnboardResult = {
  ok: true;
  operatorId: string;
  staffId: string;
  name: string;
  record?: Operator;
  person: { ok: boolean; created?: boolean; updated?: boolean; error?: string };
  /** The staff code: returned once, to whoever asked. */
  code: { ok: true; pin: string; issued: boolean; replaced?: boolean } | StepFailed;
  account: { ok: true; id: string; login: string; created: boolean; hadPassword: boolean } | StepFailed | StepSkipped;
  /** The one-time setup link: returned once; the Worker keeps only its hash. */
  setupLink: { ok: true; url: string; exp: string } | StepFailed | StepSkipped;
  email:
    | { ok: true; to: string; messageId: string | null; at: string; logError?: string }
    | { ok: false; error: string; to?: string; held?: boolean; at?: string }
    | StepSkipped;
  /** The same welcome text, to copy when it was not emailed. */
  message: { subject: string; text: string } | null;
};

export type WelcomeChoices = {
  /** Make (or reuse) their operator account with a fresh setup link. Default on. */
  account?: boolean;
  /** Email them their details. Default on; needs an address. */
  sendEmail?: boolean;
  /** Where to send it; saved on their Staff record if it is new. */
  email?: string | null;
  /** Replace their staff code (the old one stops working). Default off. */
  newCode?: boolean;
};

const post = <T>(path: string, body: unknown) =>
  registryRequest<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export function onboardStaff(person: { id: string; [field: string]: unknown }, choices: WelcomeChoices): Promise<OnboardResult> {
  return post("/staff/onboard", { person, ...choices });
}

export function welcomeStaff(operatorId: string, choices: WelcomeChoices): Promise<OnboardResult> {
  return post(`/staff/${encodeURIComponent(operatorId)}/welcome`, choices);
}

/** The welcome email with sample details, to `email`. Registers nobody. */
export function sendWelcomePreview(email: string): Promise<{ ok: true; to: string; subject: string }> {
  return post("/staff/welcome/preview", { email });
}

export type WelcomeLogEntry = {
  operatorId: string;
  staffId: string;
  to: string;
  by: string;
  at: string;
  kind: "onboard" | "access" | "resend";
  parts: string[];
  ok: boolean;
  error?: string;
};

export type StaffAccessPerson = {
  account: {
    id: string;
    login: string;
    role: string;
    disabled: boolean;
    hasPassword: boolean;
    invitePending: boolean;
    inviteExp: string | null;
  } | null;
  welcome: WelcomeLogEntry | null;
  emailsSent: number;
};

export type StaffAccess = {
  people: Record<string, StaffAccessPerson>;
  email: {
    configured: boolean;
    /** "microsoft-graph": sent as one Microsoft 365 mailbox. */
    provider?: string;
    from: string;
    /** The app's client secret expiry (YYYY-MM-DD), when set on the Worker. */
    secretExpires?: string | null;
    secretExpiresInDays?: number | null;
    /** What the app's token says: "company-wide" = it holds Mail.Send in Entra and could send as anyone. */
    scope?: "company-wide" | "exchange-only" | "unknown" | "sign-in failed" | "not configured";
    companyWideRoles?: string[];
    /** Why Microsoft sign-in failed (signed-in callers only). */
    error?: string;
  };
};

export function fetchStaffAccess(): Promise<StaffAccess> {
  return registryRequest<StaffAccess>("/staff/access");
}

export const EMAIL_RE = /^[^\s@<>",;:()]+@[^\s@<>",;:()]+\.[^\s@<>",;:()]+$/;
