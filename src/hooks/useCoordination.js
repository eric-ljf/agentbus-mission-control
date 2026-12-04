import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api/client.js';

export const RETRY_MS = 5000;

const FETCHERS = {
  plan: () => api.getPlan(),
  gitStatus: () => api.getGitStatus(),
  skills: () => api.listSkills(),
};
const KINDS = Object.keys(FETCHERS);

/** True for the 409 conflict returned when the stored Dependencies contain a cycle. */
export function isDependencyCycle(err) {
  return err instanceof ApiError && err.code === 'conflict' && err.reason === 'dependency_cycle';
}

/**
 * Loads the Execution_Plan, the workspace Git status and the Skill inventory.
 *
 * Live updates: the plan refetches whenever `signal` changes. Pass a value that changes on each
 * `tasks` SSE signal, such as the `tasks` array from useLiveData or a version counter. This reuses
 * the shared EventSource, so the hook opens no second stream. `activity` signals are not used because
 * the plan depends only on Tasks. Git status and skills load on mount and on explicit `refetch`
 * (skills and Git are not live-refreshed).
 *
 * Errors: a `dependency_cycle` conflict sets `plan` to null and exposes the `cycle` id list. Any other
 * failure keeps the last good value and retries every `retryMs` while mounted. A cycle is not retried
 * on a timer; removing a Dependency sends a `tasks` signal, which refetches the plan.
 */
export function useCoordination({ signal, retryMs = RETRY_MS, enabled = true } = {}) {
  const [plan, setPlan] = useState(null);
  const [planError, setPlanError] = useState(null);
  const [planLoaded, setPlanLoaded] = useState(false);
  const [cycle, setCycle] = useState(null);
  const [gitStatus, setGitStatus] = useState(null);
  const [skills, setSkills] = useState(null);
  const [skillsLoaded, setSkillsLoaded] = useState(false);
  const [skillsError, setSkillsError] = useState(null);
  // Last attempt failed for a reason other than a cycle, per live kind.
  const [lost, setLost] = useState({ plan: false, gitStatus: false });

  const alive = useRef(false);
  const seqs = useRef({ plan: 0, gitStatus: 0, skills: 0 });
  const needsRetry = useRef({ plan: false, gitStatus: false, skills: false });
  const timer = useRef(null);

  const markLost = useCallback((kind, value) => {
    setLost((prev) => (prev[kind] === value ? prev : { ...prev, [kind]: value }));
  }, []);

  const load = useCallback(
    async (kind) => {
      const n = seqs.current[kind] + 1;
      seqs.current[kind] = n;
      // A response is applied only if it is still the newest request for its kind and the hook is mounted.
      const isCurrent = () => alive.current && n === seqs.current[kind];

      let value;
      try {
        value = await FETCHERS[kind]();
      } catch (err) {
        if (!isCurrent()) return;
        if (kind === 'plan' && isDependencyCycle(err)) {
          // Never keep a partial plan.
          needsRetry.current.plan = false;
          markLost('plan', false);
          setPlan(null);
          setPlanError(err);
          setCycle(Array.isArray(err.cycle) ? err.cycle : []);
          setPlanLoaded(true);
          return;
        }
        needsRetry.current[kind] = true;
        if (kind === 'plan') {
          setPlanError(err);
          setCycle(null);
        }
        if (kind === 'skills') setSkillsError(err);
        if (kind !== 'skills') markLost(kind, true);
        if (timer.current === null && alive.current) {
          timer.current = setTimeout(() => {
            timer.current = null;
            for (const k of KINDS) if (needsRetry.current[k]) load(k);
          }, retryMs);
        }
        return;
      }

      if (!isCurrent()) return;
      needsRetry.current[kind] = false;
      if (kind === 'plan') {
        setPlan(value);
        setPlanError(null);
        setCycle(null);
        setPlanLoaded(true);
        markLost('plan', false);
      } else if (kind === 'gitStatus') {
        setGitStatus(value);
        markLost('gitStatus', false);
      } else {
        setSkills(value);
        setSkillsLoaded(true);
        setSkillsError(null);
      }
    },
    [retryMs, markLost],
  );

  // Declared before the plan effect so `alive` is true when the first plan request starts.
  useEffect(() => {
    if (!enabled) return undefined;
    alive.current = true;
    load('gitStatus');
    load('skills');
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [enabled, load]);

  useEffect(() => {
    if (!enabled) return;
    load('plan');
  }, [enabled, signal, load]);

  const refetch = useCallback(
    (kind) => {
      const kinds = kind === undefined ? KINDS : KINDS.filter((k) => k === kind);
      return Promise.all(kinds.map((k) => load(k))).then(() => undefined);
    },
    [load],
  );

  return {
    plan,
    planError,
    planLoaded,
    gitStatus,
    skills,
    skillsLoaded,
    skillsError,
    cycle,
    refetch,
    connectionLost: lost.plan || lost.gitStatus,
  };
}
