// Sync for the web app. The engine and the merge rules are the shipped ones, loaded from web/sync/ as they are, so the
// Mac app and the web can never disagree about how two edits combine. Don't copy that code here; wrap it.
import { from } from "./merge";
// @ts-ignore: plain script, typed below
import * as clientFile from "../../../web/sync/client.js";

type Json = Record<string, unknown>;
export interface SyncHost {
  pages(): Record<string, Json>; order(): string[]; extras(): { settings: Json; wins: Json; pomoStreak: number; run: unknown };
  apply(vault: Json, mine: Json): void; page(id: string): Json | null; applyPage(id: string, page: Json): void; addPage(page: Json): string;
  branch(id: string, line: number): Json | null; title(kind: string, line: string): string; untouched(id: string): boolean; busy(): boolean; backup(): void; changed(): void; note(text: string): void;
  /** This device just joined an account that has pages already. */
  joined?(): void;
}
/** What hosted sync costs there, from the server. */
export interface SyncPrices { year: string; month: string; trial?: number }
/** Null from a server that doesn't charge. */
export interface SyncPlan { state: "trial" | "paid" | "ended"; until?: number; renews?: boolean; due?: boolean; customer?: boolean; prices?: SyncPrices }
export interface SyncAccount { server: string; id: string; token: string; email: string; key: string | null; isNew: boolean; plan?: SyncPlan | null }
export interface SyncClient {
  sync(): Promise<void>; share(id: string): Promise<string>; join(code: string): Promise<string>; stop(id: string): Promise<void>;
  signInUrl(flow: "web" | "app"): Promise<string>; redeem(code: string): Promise<void>; enterKey(text: string): Promise<boolean>;
  checkPlan(): Promise<SyncPlan | null>; /** → the address of the page that takes the payment. */ checkout(every: "year" | "month"): Promise<string>; manage(): Promise<string>;
  signOut(): Promise<void>; deleteAccount(): Promise<void>; savedKey(): void; touchedRun(): void; quiet(): boolean;
  /** View-only links. `line`: one line of the page, or null for all of it. */
  shareView(id: string, line?: number | null): Promise<string>; stopView(link: string): Promise<void>; viewOf(id: string, line?: number | null): string | null;
  /** One line edited together: its link, the link's id, and where this page's are. */
  shareLine(id: string, line: number): Promise<string>; stopLine(link: string): Promise<void>; lineOf(id: string, line: number): string | null; together(id: string): number[];
  /** Paused: an app that can't tell where the line ends changed it. `here`: this device can resume it, once its owner has looked. */
  pausedLine(id: string, line: number): { why: "old" | "page"; here: boolean } | null; resumeLine(link: string): Promise<void>;
  linesOf(id: string): number[]; follow(here?: boolean): void;
  linked(id: string): { s: string; r: string; k: string; o?: string } | null; active(): boolean; account(): SyncAccount | null;
  recoveryKey(): string; server(): string; setServer(s: string): boolean; status(): { at: number; error: string }; reload(): void;
  pushRoom(r: string, version: number, data: string): void;
  personId(id: string): string | null;
  people(id: string): Record<string, { name: string; updatedAt: number }>;
}
export interface SyncApi {
  planWords(plan: SyncPlan | null | undefined, now?: number): { title: string; sub: string; buy: boolean; manage: boolean } | null;
  trialWords(prices: SyncPrices | null): string;
  createSync(o: { host: SyncHost; storage: { get(): string | null; set(s: string): void }; fetch: typeof fetch; server: string }): SyncClient;
  /** What a view-only link shows; `page` is null when nothing has changed since `version`. */
  look(f: typeof fetch, code: string, version?: number): Promise<{ version: number; page: { kind: "plan" | "project"; name: string; text: string } | null }>;
  openView(code: string, data: string): Promise<{ kind: "plan" | "project"; name: string; text: string }>;
  readLink(code: string, kind?: "L" | "V"): { s: string; r: string; k: string } | null; open(key: string, data: string): Promise<unknown>; seal(key: string, value: unknown): Promise<string>;
  sealHere(key: string, roomId: string, value: unknown): Promise<string>; openHere(key: string, roomId: string, data: string): Promise<unknown>;
  toRecovery(key: string): string; fromRecovery(text: string): string | null;
}
export const Sync: SyncApi = from<SyncApi>(clientFile, "DynaSync");
export { createWire } from "./wire";
export { Merge, type MergeApi } from "./merge";
export {
  buildWsUrl,
  createWsChannel,
  wsTargetKey,
  type WebSocketCtor,
  type WsChannel,
  type WsIncoming,
  type WsTarget,
} from "./ws";
