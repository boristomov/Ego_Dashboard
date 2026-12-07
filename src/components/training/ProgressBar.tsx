/** Done (green) and changed-since-passed (amber) lessons of a course. */
export function ProgressBar({ done, review, total }: { done: number; review: number; total: number }) {
  return (
    <div className="flex h-2 overflow-hidden rounded-full bg-border">
      <div className="bg-ok" style={{ width: `${(done / Math.max(1, total)) * 100}%` }} />
      <div className="bg-warn/70" style={{ width: `${(review / Math.max(1, total)) * 100}%` }} />
    </div>
  );
}
