/**
 * Who may open what. One table, so a new role (or a client's custom one, later)
 * is a row here rather than a hunt through every page.
 *
 * This decides what the dashboard offers. The Workers enforce the same roles on
 * every request (the role is signed into the session token), so hiding a page
 * here is a convenience, never the protection.
 */
export type Role = "dev" | "lead" | "client" | "operator" | "public";

export type Feature =
  | "welcome"
  | "dashboard"
  | "catalogue"
  | "postprocessing"
  | "stations"
  | "monitoring"
  | "twin"
  | "annotations"
  | "dataops"
  | "accounts"
  | "clients"
  | "me";

const TEAM: Feature[] = [
  "dashboard",
  "catalogue",
  "postprocessing",
  "stations",
  "monitoring",
  "twin",
  "annotations",
  "dataops",
  "accounts",
];

const MATRIX: Record<Role, Feature[]> = {
  // Everything there is.
  dev: [...TEAM, "clients", "me"],
  // Everything but Client connections (and, in Accounts, only operators).
  lead: [...TEAM, "me"],
  // The welcome walkthrough and their own projects in the data browser.
  client: ["welcome", "catalogue"],
  // Their own performance dashboard, nothing else.
  operator: ["me"],
  public: ["welcome", "catalogue"],
};

export function can(role: Role, feature: Feature): boolean {
  return MATRIX[role]?.includes(feature) ?? false;
}

export const ROLE_LABEL: Record<Role, string> = {
  dev: "Dev",
  lead: "Lead",
  client: "Client",
  operator: "Operator",
  public: "Visitor",
};

export const ROLE_HINT: Record<Exclude<Role, "public">, string> = {
  dev: "Everything, including Client connections and every account",
  lead: "Everything except Client connections; can invite operators",
  client: "Their own projects in the data browser",
  operator: "Only their own performance dashboard",
};

export function isTeamRole(role: Role): boolean {
  return role === "dev" || role === "lead";
}
