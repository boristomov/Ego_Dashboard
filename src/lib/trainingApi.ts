// Training progress, kept by the registry Worker (infra/registry-api,
// "Training"): GET /training for your own passes and the projects' rules,
// POST /training/pass when a lesson's check is passed, and for Leads and Devs
// GET /training/team and POST /training/reset.

import { REGISTRY_WRITE_CONFIGURED, registryRequest } from "./registryApi";
import type { TrainingProject } from "./training/types";

export type LessonPass = { at: string; version: string; correct: number; total: number; attempts: number };
export type Passes = Record<string, LessonPass>;
export type TrainingReset = { courseId: string | null; by: string; at: string };

export type MyTraining = {
  person: {
    key: string;
    name: string;
    operatorId: string | null;
    site: string | null;
    /** False for client accounts: they can read the course, passes aren't kept. */
    tracked: boolean;
    lessons: Passes;
    resets: TrainingReset[];
  };
  /** Course ids ("basics", "quality", "project:<id>") this person must complete. */
  required: string[];
  projects: TrainingProject[];
};

export type TeamPerson = {
  key: string;
  operatorId: string | null;
  name: string;
  code: string | null;
  site: string | null;
  staffRole: string | null;
  state: string | null;
  /** Null: nobody can sign in as this person, so they can't do the course yet. */
  account: { id: string | null; role: string | null; hasPassword: boolean } | null;
  required: string[];
  lessons: Passes;
  resets: TrainingReset[];
  updatedAt: string | null;
};

export const TRAINING_CONFIGURED = REGISTRY_WRITE_CONFIGURED;

export function fetchMyTraining(): Promise<MyTraining> {
  return registryRequest<MyTraining>("/training");
}

export function recordPass(p: {
  courseId: string;
  lessonId: string;
  version: string;
  correct: number;
  total: number;
  attempts: number;
}): Promise<{ ok: true; pass: LessonPass; lessons: Passes }> {
  return registryRequest("/training/pass", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(p),
  });
}

/**
 * Which of your courses are finished, as this bundle works it out. Stations
 * read it from the registry and keep someone whose required courses are not
 * all "done" from recording, so it is sent whenever your training loads or a
 * lesson is passed (the Worker writes only when something changed).
 */
export function reportCourseStates(courses: Record<string, string>): Promise<{ ok: true; changed: boolean }> {
  return registryRequest("/training/status", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ courses }),
  });
}

export function fetchTeamTraining(): Promise<{ people: TeamPerson[]; projects: TrainingProject[] }> {
  return registryRequest("/training/team");
}

export function resetTraining(key: string, courseId: string | null): Promise<{ ok: true; cleared: number }> {
  return registryRequest("/training/reset", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key, courseId }),
  });
}
