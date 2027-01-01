// The picker, Lay it out, Ahead and Came due: web/dates/ui.js, the Mac app's own, as it is. Fetched once the page is up.
import type { Engine } from "@dynadoro/core";
// @ts-ignore: plain script, typed here
import * as file from "../../../../web/dates/ui.js";
import type { DatesHost, DatesUI } from "./dates";

interface Api { make(E: Engine, host: DatesHost): DatesUI }
// It exports through `module.exports` where there is one and a global where there isn't (as packages/core/src/dates.ts).
const api = (file as { default?: Api }).default ?? (globalThis as unknown as { DynaDatesUI?: Api }).DynaDatesUI;
if (!api) throw new Error("DynaDatesUI didn't load");
export const make = api.make;
