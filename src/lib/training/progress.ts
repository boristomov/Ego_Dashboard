import type { Passes } from "../trainingApi";
import { BASICS } from "./basics";
import { projectCourse } from "./projects";
import { QUALITY } from "./quality";
import type { Course, Lang, Lesson, TrainingProject } from "./types";

/** Done: passed at this version. Review: passed at an older version. */
export type LessonState = "done" | "review" | "todo";
export type CourseState = "done" | "review" | "started" | "todo";

export type CourseProgress = {
  done: number;
  review: number;
  total: number;
  state: CourseState;
  /** The first lesson that still needs doing (or reviewing). */
  next: Lesson | null;
  lastAt: string | null;
};

export function passKey(courseId: string, lessonId: string): string {
  return `${courseId}/${lessonId}`;
}

export function lessonState(course: Course, lesson: Lesson, passes: Passes | undefined): LessonState {
  const p = passes?.[passKey(course.id, lesson.id)];
  if (!p) return "todo";
  return p.version === lesson.version ? "done" : "review";
}

export function courseProgress(course: Course, passes: Passes | undefined): CourseProgress {
  let done = 0;
  let review = 0;
  let next: Lesson | null = null;
  let lastAt: string | null = null;
  for (const l of course.lessons) {
    const s = lessonState(course, l, passes);
    if (s === "done") done++;
    else {
      if (s === "review") review++;
      next = next || l;
    }
    const at = passes?.[passKey(course.id, l.id)]?.at;
    if (at && (!lastAt || at > lastAt)) lastAt = at;
  }
  const total = course.lessons.length;
  const state: CourseState = done === total ? "done" : review > 0 && done + review === total ? "review" : done + review > 0 ? "started" : "todo";
  return { done, review, total, state, next, lastAt };
}

/** Recording basics and Data quality, then one course per project. */
export function allCourses(projects: TrainingProject[]): Course[] {
  return [BASICS, QUALITY, ...projects.map(projectCourse)];
}

/** Each course's state by id: what the stations go by (see reportCourseStates). */
export function courseStates(courses: Course[], passes: Passes | undefined): Record<string, CourseState> {
  return Object.fromEntries(courses.map((c) => [c.id, courseProgress(c, passes).state]));
}

export function courseById(courses: Course[], id: string): Course | undefined {
  return courses.find((c) => c.id === id);
}

/** A course's page: /training/<core id> (basics, quality) or /training/project/<id>. */
export function coursePath(course: Course): string {
  return course.kind === "core" ? `/training/${course.id}` : `/training/project/${course.projectId}`;
}

export function lessonPath(course: Course, lesson: Lesson): string {
  return `${coursePath(course)}/${lesson.id}`;
}

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------

const LANG_KEY = "ego_training_lang_v1";

export function initialLang(): Lang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === "en" || v === "zh") return v;
  } catch {
    /* private browsing */
  }
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function storeLang(lang: Lang): void {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* private browsing */
  }
}
