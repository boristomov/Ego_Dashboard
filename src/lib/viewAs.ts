import type { Role } from "./roles";

/**
 * A Dev's "View as": the dashboard (and the Workers, through the X-View-As
 * header) show what another role sees, so a Dev can check that a Lead, an
 * operator or a client gets exactly what was meant. Read-only: the Workers
 * refuse every change while it is on. Kept per browser tab (sessionStorage),
 * so a reload stays in the view and a new tab starts as yourself.
 */
export type ViewAs = {
  role: Exclude<Role, "dev">;
  /** What the banner says: "Lead · Sunil", "Operator · MY-002", "Client · Wirestock". */
  label: string;
  /** Who the pages greet ("Hi Sunil"). */
  name?: string;
  /** The person in Staff whose figures "My performance" shows. */
  op?: string | null;
  /** A client's projects. */
  projects?: string[];
};

const KEY = "ego_view_as_v1";

export function getViewAs(): ViewAs | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || "null") as ViewAs | null;
    return v && typeof v.role === "string" ? v : null;
  } catch {
    return null;
  }
}

export function setViewAs(v: ViewAs | null): void {
  try {
    if (v) sessionStorage.setItem(KEY, JSON.stringify(v));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private browsing: the view lasts until the reload */
  }
}

/** The header every Worker request carries while a view is on (Workers honour it only for a Dev). */
export function viewAsHeader(): Record<string, string> {
  const v = getViewAs();
  if (!v) return {};
  const q = new URLSearchParams({ role: v.role });
  if (v.op) q.set("op", v.op);
  if (v.projects?.length) q.set("projects", v.projects.join(","));
  return { "x-view-as": q.toString() };
}

/** Pass as a request's headers to ask as yourself even while a view is on (the switch's own lists). */
export const AS_YOURSELF = { "x-view-as": "" };

/** Merge the view header into a request's headers; an explicit empty value turns it off. */
export function withView(headers: Record<string, string>): Record<string, string> {
  const out = { ...viewAsHeader(), ...headers };
  if (out["x-view-as"] === "") delete out["x-view-as"];
  return out;
}
