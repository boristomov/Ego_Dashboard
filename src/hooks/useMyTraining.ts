import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMyTraining, recordPass, reportCourseStates, TRAINING_CONFIGURED, type MyTraining, type Passes } from "../lib/trainingApi";
import { allCourses, courseStates, passKey } from "../lib/training/progress";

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
  const reported = useRef("");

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

  // Tell the registry which courses are finished: a station locks out anyone
  // in Staff whose required courses are not all done, and unlocks once this
  // lands. Only people in Staff record at a station; a failed report is tried
  // again at the next change or page load.
  useEffect(() => {
    if (!data || !data.person.tracked || !data.person.operatorId) return;
    const states = courseStates(allCourses(data.projects), passes);
    const sig = JSON.stringify(states);
    if (sig === reported.current) return;
    reported.current = sig;
    reportCourseStates(states).catch(() => {
      reported.current = "";
    });
  }, [data, passes]);

  const pass = useCallback<MyTrainingState["pass"]>(async (courseId, lessonId, version, r) => {
    const res = await recordPass({ courseId, lessonId, version, ...r });
    setPasses(res.lessons || { ...passes, [passKey(courseId, lessonId)]: res.pass });
  }, [passes]);

  return { data, passes, loading, error, pass };
}
