import { isSample as isShippedSample, migrate, type AppState, type Doc } from "@dynadoro/core";
import { FIRST_PAGE } from "@/shell/first-page";

/** What a first visit opens on: one page that explains itself, in place of the shipped app's two samples. */
export function firstVisit(): AppState {
  const s = migrate(null), page = { ...s.docs[0]!, ...FIRST_PAGE };
  return { ...s, docs: [page], current: page.id };
}
/** Nobody has touched it: sync leaves it behind when this device joins an account. */
export const isSample = (d: Doc) => isShippedSample(d) || (d.name === FIRST_PAGE.name && d.text === FIRST_PAGE.text && !Object.keys(d.progress ?? {}).length);
