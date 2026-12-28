import { useSyncExternalStore } from "react";

/** A value with listeners: how the platform tells the screen something changed. */
export interface Live<T> { get(): T; subscribe(fn: () => void): () => void }
export interface LiveValue<T> extends Live<T> { set(v: T): void }
export function live<T>(value: T): LiveValue<T> {
  const fns = new Set<() => void>();
  return {
    get: () => value,
    set(v) { if (Object.is(v, value)) return; value = v; for (const f of Array.from(fns)) f(); },
    subscribe(fn) { fns.add(fn); return () => { fns.delete(fn); }; },
  };
}
export const useLive = <T,>(l: Live<T>): T => useSyncExternalStore(l.subscribe, l.get, l.get);
