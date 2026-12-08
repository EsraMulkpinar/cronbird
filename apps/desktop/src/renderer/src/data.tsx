import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { CronbirdApi, Topic } from "../../shared/api.js";
import { errorMessage } from "./format.js";

/** The bridge from the preload script (or the dev mock in a plain browser). */
export function api(): CronbirdApi {
  return window.cronbird;
}

type Listener = (topic: Topic) => void;

const BusContext = createContext<Set<Listener> | null>(null);

/** Subscribes once to the main process's change events and fans them out. */
export function DataProvider({ children }: { readonly children: ReactNode }) {
  const [listeners] = useState(() => new Set<Listener>());
  useEffect(
    () =>
      api().onChange((topic) => {
        for (const listener of listeners) listener(topic);
      }),
    [listeners],
  );
  return <BusContext value={listeners}>{children}</BusContext>;
}

export interface QueryState<T> {
  readonly data: T | undefined;
  readonly error: string | null;
  readonly loading: boolean;
  readonly reload: () => void;
}

/**
 * Fetches on mount, when `key` changes and whenever one of `topics` changes.
 * Keeps the previous data while re-fetching, so live updates do not flash.
 */
export function useQuery<T>(
  topics: readonly Topic[],
  fetcher: () => Promise<T>,
  key = "",
): QueryState<T> {
  const listeners = useContext(BusContext);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const [state, setState] = useState<{
    data: T | undefined;
    error: string | null;
    loading: boolean;
  }>({ data: undefined, error: null, loading: true });
  const [tick, setTick] = useState(0);
  const topicKey = topics.join(",");

  useEffect(() => {
    if (!listeners) return;
    const wanted = new Set(topicKey.split(","));
    const listener: Listener = (topic) => {
      if (wanted.has(topic)) setTick((n) => n + 1);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listeners, topicKey]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: key and tick are the re-fetch triggers
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    fetcherRef.current().then(
      (data) => {
        if (live) setState({ data, error: null, loading: false });
      },
      (error: unknown) => {
        if (live) setState((s) => ({ ...s, error: errorMessage(error), loading: false }));
      },
    );
    return () => {
      live = false;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, reload };
}

export interface Mutation {
  /** Runs `fn` unless one is already in flight; errors land in `error`. */
  run<T>(fn: () => Promise<T>): Promise<T | undefined>;
  readonly busy: boolean;
  readonly error: string | null;
  setError(error: string | null): void;
}

export function useMutation(): Mutation {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref, not state: a double click arrives before React re-renders.
  const inFlight = useRef(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (inFlight.current) return undefined;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errorMessage(e));
      return undefined;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);
  return { run, busy, error, setError };
}

/** Current time, refreshed every minute, for relative times. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
