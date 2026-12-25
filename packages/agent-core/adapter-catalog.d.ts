/** Trusted, synchronous CLI integration. Loading a provider must not start it. */
export type Environment = Record<string, string | undefined>;
export interface Launch {
  command: string;
  prefixArgs: string[];
  env?: Environment;
  app?: boolean;
}
export interface Command {
  command: string;
  args: string[];
  cwd?: string;
  env?: Environment;
  stdin?: boolean;
  [option: string]: unknown;
}
export interface ModelInfo {
  name: string;
  choices?: string[];
  effortsFor?: Record<string, string[]>;
}
export interface RunOptions {
  env: Environment;
  model: string;
  effort: string;
  workdir?: string;
  resume?: string;
  defaultModel?: string;
  transport?: string;
  [option: string]: unknown;
}
export interface AgentAdapter {
  name: string;
  mono?: string;
  color?: string;
  role?: string;
  resolve(env: Environment, paths: Record<string, unknown>): Launch | null;
  command(launch: Launch, input: RunOptions): Command | null;
  reportsEfforts?: boolean;
  needsDefaultModel?: boolean;
  modelInfo?(env: Environment, paths: Record<string, unknown>): ModelInfo | null;
  configuredModel?(env: Environment): string;
  configuredEffort?(env: Environment, model: string): string;
  chooseEffort?(input: { model: string; effort: string; about: () => ModelInfo | null }): string;
  normalizeTransport?(value?: string): string;
  choose?(launch: Launch, input: RunOptions): Command | null;
  reset?(): void;
}
export type DesktopAdapter = Omit<AgentAdapter, "command"> & { appCounts: true; command?: never };
export interface AdapterManifest {
  id: string;
  version: 1;
  load(): AgentAdapter | DesktopAdapter;
}
export function createAdapterCatalog(manifests: readonly AdapterManifest[], options?: {
  overrides?: Record<string, AgentAdapter | DesktopAdapter>;
}): {
  adapters: Readonly<Record<string, AgentAdapter | DesktopAdapter | null | undefined>>;
  failure(id: string): unknown;
  reset(): void;
};
