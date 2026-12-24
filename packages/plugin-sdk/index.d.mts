export type Permission = "projects:read" | "projects:write" | "agents:run" | "canvas:read" | "canvas:write" | "network" | "storage";
export interface PluginContext {
  /** Asks PenEcho for one of its capabilities, with this plugin's permissions. */
  call<Result = unknown>(id: string, input?: Record<string, unknown>): Promise<Result>;
  /** fetch() for the hosts the manifest names and the addresses the person filled in. Redirects elsewhere are refused. */
  fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ ok: boolean; status: number; headers: Record<string, string>; text(): Promise<string>; json(): Promise<any> }>;
  /** What the person filled in for the settings in the manifest. */
  settings: Record<string, string | boolean>;
  /** A few small values kept on this computer. */
  store: { get<Value = unknown>(key: string): Promise<Value | undefined>; set(key: string, value: unknown): Promise<void> };
  signal: AbortSignal;
  log(...words: unknown[]): void;
}
export interface PluginEvents {
  "task.added": { project: string; task: string; title: string };
  "task.started": { project: string; task: string; title: string; work: string; agent: string };
  "task.finished": { project: string; task: string; title: string; work: string; agent: string; status: string; minutes: number };
  "task.asked": { project: string; task: string; title: string; work: string; question: string };
}
export interface Plugin {
  capabilities?: Record<string, (input: any, context: PluginContext) => unknown | Promise<unknown>>;
  on?: { [Name in keyof PluginEvents]?: (payload: PluginEvents[Name], context: PluginContext) => void | Promise<void> };
  start?(context: PluginContext): void | Promise<void>;
  stop?(): void | Promise<void>;
}
export function definePlugin(plugin: Plugin): Readonly<Plugin>;
export function isPlugin(value: unknown): boolean;
export const PERMISSIONS: Readonly<Record<Permission, string>>;
export const MANIFEST: "penecho.plugin.json";
export function checkManifest(raw: unknown): { manifest: null | Readonly<Record<string, any>>; problems: string[] };
