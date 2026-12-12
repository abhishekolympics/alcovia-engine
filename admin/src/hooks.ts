import { useCallback, useEffect, useRef, useState } from 'react';

/** Loads data, and reloads it every `pollMs` so the admin always shows the current state. */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = [], pollMs = 3000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  const reload = useCallback(async () => {
    try {
      setData(await loaderRef.current());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    reload();
    if (!pollMs) return;
    const t = setInterval(reload, pollMs);
    // The demo bar fires this after moving the clock, so every page refreshes at once.
    window.addEventListener('alcovia:refresh', reload);
    return () => {
      clearInterval(t);
      window.removeEventListener('alcovia:refresh', reload);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, reload };
}

export const refreshAll = () => window.dispatchEvent(new Event('alcovia:refresh'));

/** Runs an action, shows its error or result message, and blocks double clicks while it runs. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, success?: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice(success);
      refreshAll();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, notice, run, setError };
}
