import { useCallback, useEffect, useRef, useState } from "react";
import { request, type Schema } from "./api";

type Build = Schema["Build"];
type State = {
  root: string;
  data?: Schema["Pipeline"];
  version?: number;
  active?: Build;
  error?: string;
  checking?: boolean;
};

function pending(job?: Build) {
  return job?.status === "queued" || job?.status === "running";
}

// A single, cancellable read chain per portfolio. A slow GET must never displace a
// newly accepted POST. Only read requests are retried, never the launch itself.
export function usePipeline(root: string, owner: string) {
  const [state, set] = useState<State>({ root });
  const cancel = useRef<() => void>(() => {});
  const begin = useCallback(
    (accepted?: Build) => {
      cancel.current();
      const controller = new AbortController();
      const { signal } = controller;
      let timer: ReturnType<typeof setTimeout>;
      cancel.current = () => {
        controller.abort();
        clearTimeout(timer);
      };
      let failures = 0;
      let watch = pending(accepted) ? accepted : undefined;

      async function read() {
        if (signal.aborted) return;
        try {
          if (watch) {
            const status = await request<Build>(
              root + "/runs/" + watch.id,
              owner,
              undefined,
              signal,
            );
            if (signal.aborted) return;
            if (status.data.id !== watch.id) {
              // Recover from a stale or malformed status response via a scoped read.
              watch = undefined;
            } else if (pending(status.data)) {
              const active = status.data;
              failures = 0;
              set((prev) => ({
                ...prev,
                active,
                checking: false,
                error: undefined,
                version: status.meta.data_version ?? prev.version,
              }));
              timer = setTimeout(read, 1600);
              return;
            } else {
              watch = undefined;
            }
          }
          const { data, meta } = await request<Schema["Pipeline"]>(
            root,
            owner,
            undefined,
            signal,
          );
          if (signal.aborted) return;
          failures = 0;
          watch = data.runs.find(pending);
          set({
            root,
            data,
            version: meta.data_version ?? undefined,
            active: watch,
          });
          if (watch) timer = setTimeout(read, 1600);
        } catch (e) {
          if (signal.aborted) return;
          set((prev) => ({
            ...prev,
            checking: false,
            error: (e as Error).message,
          }));
          failures += 1;
          if (failures >= 2) watch = undefined;
          timer = setTimeout(read, Math.min(30000, 3000 * 2 ** (failures - 1)));
        }
      }

      if (watch) timer = setTimeout(read, 1600);
      else void read();
    },
    [root, owner],
  );

  useEffect(() => {
    begin();
    return () => cancel.current();
  }, [begin]);
  const load = useCallback(
    (accepted?: Build) => {
      const active = pending(accepted) ? accepted : undefined;
      set((prev) => ({
        ...(prev.root === root ? prev : { root }),
        checking: !active,
        ...(active && { active }),
      }));
      begin(active);
    },
    [begin, root],
  );
  const active = state.active;
  useEffect(() => {
    if (active) return;
    const onFocus = () => load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, load]);
  return { ...(state.root === root ? state : {}), load };
}
