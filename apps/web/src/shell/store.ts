import { useSyncExternalStore } from "react";

/** A few values that live outside React, so keys and toasts can change them without a component. */
export function createStore<T extends object>(init: T) {
  let v = init;
  const subs = new Set<() => void>();
  const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
  return {
    get: () => v, subscribe,
    set(p: Partial<T>) { v = { ...v, ...p }; subs.forEach((f) => f()); },
    use<R>(pick: (v: T) => R): R { return useSyncExternalStore(subscribe, () => pick(v)); },
  };
}
