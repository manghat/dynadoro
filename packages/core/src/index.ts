// Dynadoro's thinking, with no screen attached: the parser, roll-up, answers and the timer. See docs/WEBAPP.md.
export * from "./types";
import type { Core, CoreHost, AppState } from "./types";

/** `saved` is whatever was stored (any older shape, or null for a first visit); it is migrated, never trusted. */
export function createCore(_saved: unknown, _host: CoreHost): Core {
  throw new Error("not built yet: docs/handoff/20-web-core.md");
}
/** Older shapes to today's, exactly as the shipped app does it. */
export function migrate(_saved: unknown): AppState {
  throw new Error("not built yet: docs/handoff/20-web-core.md");
}
