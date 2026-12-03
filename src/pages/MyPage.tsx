import { Gauge } from "lucide-react";
import { useAuth } from "../context/Auth";

/**
 * An operator's own dashboard. Phase 1 gives operators their sign-in and this
 * page; the figures (hours, accepted takes, breaks, hand speed, calibration)
 * arrive with the per-take cards the stations start publishing.
 */
export function MyPage() {
  const { session } = useAuth();
  return (
    <div className="mx-auto grid max-w-2xl gap-4 py-8">
      <div className="flex items-center gap-3">
        <div className="grid h-12 w-12 place-items-center rounded-2xl border border-accent/30 bg-accent/10 text-accent-hover">
          <Gauge size={22} />
        </div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Hi {session?.name || "there"}</h1>
          <p className="text-sm text-text-muted">Your recording performance</p>
        </div>
      </div>
      <div className="rounded-xl border border-border bg-panel/60 p-5 text-sm leading-relaxed text-text-muted">
        Your dashboard is being switched on. Soon you will see here: the hours and takes you recorded
        today and this week, which takes were accepted and why any were not, your breaks, how steady
        your hands and head were, and when the cameras were last calibrated.
      </div>
    </div>
  );
}
