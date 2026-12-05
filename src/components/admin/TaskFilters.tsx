import { Search, X } from "lucide-react";
import { useMemo } from "react";
import type { LifecycleState, TaskDefinition } from "../../lib/registry";

/*
 * Finding a task among a hundred and more: a search box over the name,
 * headline, description, steps and category, plus category chips counted
 * against the current search. The same idea as the station's task picker
 * (TaskBrowser.jsx in ThothFE), so the dashboard and the rig split the list
 * the same way. A task's category is its `tags`.
 */

export const UNCATEGORISED = "\u0000none";

export function taskTags(t: TaskDefinition): string[] {
  return (t.tags || []).map((x) => String(x).trim()).filter(Boolean);
}

/** Every category in use, most used first, "Uncategorised" last. */
export function allCategories(tasks: TaskDefinition[]): string[] {
  const n = new Map<string, number>();
  for (const t of tasks) for (const tag of taskTags(t)) n.set(tag, (n.get(tag) || 0) + 1);
  return [...n.keys()].sort((a, b) => (n.get(b) || 0) - (n.get(a) || 0) || a.localeCompare(b));
}

function haystack(t: TaskDefinition): string {
  return [t.name, t.headline, t.description, t.slug, ...(t.steps || []), ...taskTags(t)].join(" ").toLowerCase();
}

const escape = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The word starts a word of the text ("car" finds "Car care" and "cars", not "scar"). */
const startsAWord = (text: string, w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w)}`, "u").test(text);

/** Every word of the query starts a word somewhere in the task. */
export function matchesQuery(t: TaskDefinition, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const h = haystack(t);
  return words.every((w) => startsAWord(h, w));
}

/** How well a task answers the query: its name first, then category and headline, then the rest. */
function score(t: TaskDefinition, words: string[]): number {
  const name = t.name.toLowerCase();
  const near = `${taskTags(t).join(" ")} ${t.headline}`.toLowerCase();
  let s = 0;
  for (const w of words) s += startsAWord(name, w) ? 4 : startsAWord(near, w) ? 2 : 1;
  if (words.length && name.startsWith(words.join(" "))) s += 3;
  return s;
}

export function inCategory(t: TaskDefinition, category: string | null): boolean {
  if (!category) return true;
  const tags = taskTags(t);
  return category === UNCATEGORISED ? tags.length === 0 : tags.includes(category);
}

export type TaskFilter = {
  query: string;
  category: string | null;
  states?: LifecycleState[];
  site?: string | null;
};

export function filterTasks(tasks: TaskDefinition[], f: TaskFilter): TaskDefinition[] {
  const kept = tasks.filter(
    (t) =>
      matchesQuery(t, f.query) &&
      inCategory(t, f.category) &&
      (!f.states?.length || f.states.includes(t.state)) &&
      (!f.site || !t.sites?.length || t.sites.includes(f.site)),
  );
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return kept;
  // Best answers first; equal ones keep the registry's order.
  return kept
    .map((t, i) => ({ t, i, s: score(t, words) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.t);
}

function Chip({ on, dim, onClick, children }: { on: boolean; dim?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2.5 py-1 text-sm transition ${
        on
          ? "border-accent/60 bg-accent/15 text-text"
          : `border-border bg-input text-text-muted hover:text-text ${dim ? "opacity-50" : ""}`
      }`}
    >
      {children}
    </button>
  );
}

/** Search box and category chips; counts follow the search, so an empty category greys out. */
export function TaskSearchAndCategories({
  tasks,
  query,
  category,
  onQuery,
  onCategory,
  autoFocus,
  placeholder = "Search tasks by name, words in the steps, or category",
}: {
  tasks: TaskDefinition[];
  query: string;
  category: string | null;
  onQuery: (q: string) => void;
  onCategory: (c: string | null) => void;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const cats = useMemo(() => allCategories(tasks), [tasks]);
  const hits = useMemo(() => {
    const n = new Map<string, number>();
    for (const t of tasks) {
      if (!matchesQuery(t, query)) continue;
      const tags = taskTags(t);
      for (const tag of tags.length ? tags : [UNCATEGORISED]) n.set(tag, (n.get(tag) || 0) + 1);
    }
    return n;
  }, [tasks, query]);
  const untagged = tasks.some((t) => taskTags(t).length === 0);
  const total = [...hits.values()].reduce((a, b) => a + b, 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-dim" />
        <input
          className="input-base !pl-9 !pr-9"
          placeholder={placeholder}
          value={query}
          autoFocus={autoFocus}
          onChange={(e) => onQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onQuery("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-dim hover:text-text"
          >
            <X size={14} />
          </button>
        )}
      </div>
      {(cats.length > 0 || untagged) && (
        <div className="flex flex-wrap gap-1.5">
          <Chip on={category === null} onClick={() => onCategory(null)}>
            All <span className="text-text-dim">{total}</span>
          </Chip>
          {cats.map((c) => (
            <Chip key={c} on={category === c} dim={!hits.get(c)} onClick={() => onCategory(category === c ? null : c)}>
              {c} <span className="text-text-dim">{hits.get(c) || 0}</span>
            </Chip>
          ))}
          {untagged && (
            <Chip
              on={category === UNCATEGORISED}
              dim={!hits.get(UNCATEGORISED)}
              onClick={() => onCategory(category === UNCATEGORISED ? null : UNCATEGORISED)}
            >
              Uncategorised <span className="text-text-dim">{hits.get(UNCATEGORISED) || 0}</span>
            </Chip>
          )}
        </div>
      )}
    </div>
  );
}

/** A chip naming a task's category, for cards and pickers. */
export function CategoryChips({ task }: { task: TaskDefinition }) {
  const tags = taskTags(task);
  if (!tags.length) return null;
  return (
    <>
      {tags.map((t) => (
        <span key={t} className="rounded-full border border-border bg-input px-2 py-0.5 text-xs text-text-muted">
          {t}
        </span>
      ))}
    </>
  );
}

/**
 * Pick one task: type its name, or narrow by category and click it. Used where
 * a station or a person is given a task.
 */
export function TaskPicker({
  tasks,
  value,
  onChange,
  query,
  category,
  onQuery,
  onCategory,
}: {
  tasks: TaskDefinition[];
  value: string;
  onChange: (id: string) => void;
  query: string;
  category: string | null;
  onQuery: (q: string) => void;
  onCategory: (c: string | null) => void;
}) {
  const shown = filterTasks(tasks, { query, category });
  return (
    <div className="flex flex-col gap-2">
      <TaskSearchAndCategories
        tasks={tasks}
        query={query}
        category={category}
        onQuery={onQuery}
        onCategory={onCategory}
        autoFocus
        placeholder="Type the task's name, or pick a category below"
      />
      <div className="grid max-h-72 gap-2 overflow-y-auto pr-1">
        {shown.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            className={`rounded-lg border px-3 py-2.5 text-left transition ${
              value === t.id ? "border-accent/60 bg-accent/15" : "border-border bg-input hover:border-accent/40"
            }`}
          >
            <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-text">
              {t.name} <span className="font-normal text-text-dim">v{t.version}</span>
              <CategoryChips task={t} />
            </div>
            <div className="truncate text-sm text-text-muted">{t.headline}</div>
          </button>
        ))}
        {!shown.length && <p className="px-1 py-2 text-sm text-text-dim">No task matches. Clear the search or pick another category.</p>}
      </div>
      <p className="text-xs text-text-dim">
        {shown.length} of {tasks.length} active tasks
      </p>
    </div>
  );
}
