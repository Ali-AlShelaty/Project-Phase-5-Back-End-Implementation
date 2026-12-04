import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { loadState, sendAction } from "../services/api.js";

const Context = createContext(null);

export function AppProvider({ children }) {
  const [snapshot, setSnapshot] = useState(null);
  const [connectionError, setConnectionError] = useState("");
  const [toast, setToast] = useState(null);
  const queue = useRef(Promise.resolve());

  // Process snapshots in order, including sign-in, sign-out and background refreshes.
  const enqueue = useCallback((operation) => {
    const task = queue.current.then(operation);
    queue.current = task.catch(() => {});
    return task;
  }, []);

  const refresh = useCallback(() => enqueue(async () => {
    try {
      const next = await loadState();
      setSnapshot((current) =>
        current && next.state.revision !== undefined &&
        current.state.revision === next.state.revision && current.userId === next.userId
          ? current : next,
      );
      setConnectionError("");
    } catch (error) {
      setConnectionError(error.message);
    }
  }), [enqueue]);

  useEffect(() => {
    refresh();
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener("focus", onVisible);
    const timer = setInterval(onVisible, 30000);
    return () => {
      window.removeEventListener("focus", onVisible);
      clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5500);
    return () => clearTimeout(timer);
  }, [toast]);

  const mutate = (type, payload) => enqueue(async () => {
    try {
      const next = await sendAction(type, payload);
      setSnapshot(next);
      setConnectionError("");
      return next;
    } catch (error) {
      if (error.status === 401 && type !== "signIn") {
        // Refresh the cookie's identity before displaying protected screens again.
        setSnapshot(null);
        refresh();
      }
      throw error;
    }
  });

  if (!snapshot)
    return (
      <main className="container page-main" aria-live="polite">
        {connectionError ? (
          <div className="fatal-error">
            <h1>Unable to load Arabati</h1>
            <p>{connectionError}</p>
            <button className="button primary" onClick={refresh}>Try again</button>
          </div>
        ) : <p role="status">Loading Arabati…</p>}
      </main>
    );
  const { state, userId, demoMode } = snapshot;
  const user = state.users.find((item) => item.id === userId) || null;
  return (
    <Context.Provider value={{
      state, user, demoMode, connectionError, refresh, toast, setToast,
      run: async (type, payload) => (await mutate(type, payload)).result,
      signIn: async (email, password) => {
        const next = await mutate("signIn", { email, password });
        return next.state.users.find((item) => item.id === next.userId);
      },
      signOut: () => mutate("signOut"),
      flash: (message, tone = "success") => setToast({ message, tone }),
    }}>
      {children}
    </Context.Provider>
  );
}
export const useApp = () => useContext(Context);
