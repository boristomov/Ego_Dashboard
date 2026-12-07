/**
 * The training manual's shape: courses of short lessons, each a few visual
 * steps and a check. Every operator-facing string is in English and Chinese,
 * like the station UI and the Wirestock rules.
 *
 * The lessons live here in the bundle; the registry Worker stores only who
 * passed which lesson at which version (infra/registry-api, "Training").
 */

export type Lang = "en" | "zh";

/** A string in both languages. */
export type T = { en: string; zh: string };

export function tr(t: T | undefined, lang: Lang): string {
  if (!t) return "";
  return (lang === "zh" ? t.zh : t.en) || t.en;
}

/** The pictures a step can show (src/components/training/Visuals.tsx). */
export type VisualId =
  | "station"
  | "data-path"
  | "keypad"
  | "end-shift"
  | "calibration"
  | "task-card"
  | "hands-gate"
  | "gesture"
  | "mic-check"
  | "countdown"
  | "guardrail"
  | "head-motion"
  | "narration"
  | "audio-off"
  | "stop-cancel"
  | "processing"
  | "take-report"
  | "feedback"
  | "upload"
  | "privacy"
  | "light"
  | "take-shape"
  | "report-chain"
  | "rule-length"
  | "rule-hands"
  | "rule-motion"
  | "rule-brightness"
  | "rule-frames"
  | "rule-breaks"
  | "rule-card"
  | "quality-lean"
  | "quality-dark"
  | "quality-mess"
  | "quality-people"
  | "variety-prev"
  | "variety-compare"
  | "variety-axes";

export type Visual = { id: VisualId; params?: Record<string, string | number | boolean | null> };

/** Words exactly as a station screen shows them, set apart in the lesson. */
export type ScreenQuote = { where: T; text: T };

export type Step = {
  title: T;
  /** Paragraphs. */
  body?: T[];
  bullets?: T[];
  visual?: Visual;
  screen?: ScreenQuote[];
  doList?: T[];
  dontList?: T[];
  tip?: T;
  /** Red: the thing that loses a take or breaks a rule. */
  warn?: T;
  /** Offer the practice station (the twin) on this step. */
  practice?: T;
};

export type Question = {
  q: T;
  options: T[];
  /** Index into options. */
  answer: number;
  /** Shown after an answer, right or wrong. */
  why: T;
};

export type Lesson = {
  id: string;
  title: T;
  summary: T;
  minutes: number;
  /** Bump when the meaning changes: everyone who passed is asked to review it. */
  version: string;
  steps: Step[];
  quiz: Question[];
};

export type Course = {
  /** "basics", "quality" or "project:<id>": the id the Worker stores passes under. */
  id: string;
  /** Core courses (basics, quality) are for everyone who records; project ones come from the registry. */
  kind: "core" | "project";
  title: T;
  summary: T;
  lessons: Lesson[];
  projectId?: string;
};

/** The project fields the Worker hands to Training (GET /training). */
export type TrainingProject = {
  id: string;
  name: string;
  client: string | null;
  description: string | null;
  state: string;
  sites: string[];
  rules: import("../registry").ProjectRules;
  version: number;
  tasks: { id: string; name: string; nameZh: string | null }[];
};

export const t = (en: string, zh: string): T => ({ en, zh });
