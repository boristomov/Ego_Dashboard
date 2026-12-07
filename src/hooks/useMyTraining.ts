import { useCallback, useEffect, useState } from "react";
import { fetchMyTraining, recordPass, TRAINING_CONFIGURED, type MyTraining, type Passes } from "../lib/trainingApi";
import { passKey } from "../lib/training/progress";

/** Your own training: passes, required courses and the projects' rules (GET /training). */
export type MyTrainingState = {
  data: MyTraining | null;
  passes: Passes;
  loading: boolean;
  error: string | null;
  pass: (courseId: string, lessonId: string, version: string, r: { correct: number; total: number; attempts: number }) => Promise<void>;
};

export function useMyTraining(): MyTrainingState {
  const [data, setData] = useState<MyTraining | null>(null);
  const [passes, setPasses] = useState<Passes>({});
  const [loading, setLoading] = useState(TRAINING_CONFIGURED);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!TRAINING_CONFIGURED) return;
    let alive = true;
    fetchMyTraining()
      .then((d) => {
        if (!alive) return;
        setData(d);
        setPasses(d.person.lessons || {});
        setError(null);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const pass = useCallback<MyTrainingState["pass"]>(async (courseId, lessonId, version, r) => {
    const res = await recordPass({ courseId, lessonId, version, ...r });
    setPasses(res.lessons || { ...passes, [passKey(courseId, lessonId)]: res.pass });
  }, [passes]);

  return { data, passes, loading, error, pass };
}

