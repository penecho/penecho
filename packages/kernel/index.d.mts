// What the kernel offers, for editors and type checkers. The code is plain JavaScript in the files beside this one.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
/** The part of JSON Schema the kernel checks: type, properties, required, additionalProperties, items, enum, lengths, ranges and pattern. */
export type Schema = { type?: string | string[]; [keyword: string]: unknown };
export type Door = "http" | "mcp" | "cli" | "ui" | "plugin";
/** Who asks. `scopes` like "tasks:write"; "*" is everything and "tasks:*" everything of one kind. */
export interface Caller { kind: string; id?: string; scopes: string[]; door?: Door; [more: string]: unknown }
export interface Log { info?(...words: unknown[]): void; warn?(...words: unknown[]): void; error?(...words: unknown[]): void; child?(about: object): Log }

export interface CapabilityContext {
  caller: Caller | null;
  door: Door | "";
  /** Ends when the caller goes away or `timeoutMs` has passed. */
  signal: AbortSignal;
  get<Service = any>(service: string): Promise<Service>;
  /** Uses another capability as the same caller, so nobody gains a permission on the way. */
  call<Result = any>(id: string, input?: object): Promise<Result>;
}
/** One thing PenEcho can do. Pages, agents (MCP), the command line, HTTP and plugins all reach it through this one definition. */
export interface Capability<Input = any, Result = any> {
  /** Like "tasks.list". */
  id: string;
  title: string;
  description?: string;
  input?: Schema;
  output?: Schema;
  /** Needed for everything that changes something. */
  scopes?: string[];
  effect?: "read" | "write" | "danger";
  /** Who may reach it. None: only other parts of PenEcho. */
  doors?: Door[];
  timeoutMs?: number;
  run(input: Input, context: CapabilityContext): Result | Promise<Result>;
}

export interface EventKind { version?: number; schema?: Schema; visibility?: "internal" | "public"; description?: string }
export interface KernelEvent<Payload = any> { id: number; name: string; version: number; at: number; source: string; key: string; payload: Payload; foreign?: true }

export interface RouteContext {
  req: import("node:http").IncomingMessage;
  res: import("node:http").ServerResponse;
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
  caller: Caller | null;
  signal: AbortSignal;
  get<Service = any>(service: string): Promise<Service>;
  call<Result = any>(id: string, input?: object): Promise<Result>;
}
export interface Route {
  method?: string | string[];
  /** "/api/v2/things/:id" or "/files/*rest". */
  path: string;
  /** Everybody, or (when left out) somebody signed in. */
  access?: "public";
  body?: "json" | "raw" | "stream";
  maxBody?: number;
  /** What it gives back is sent as JSON; `reply()` for another status; nothing for 204. */
  handle(context: RouteContext): unknown;
}

/** Work that repeats. It says what it costs while nothing happens, and what ends it. */
export interface Job { id: string; everyMs: number; idleCost: string; stops: string; soon?: boolean; run(context: { signal: AbortSignal; get: Kernel["get"]; call: Kernel["call"] }): unknown }

export interface SetupContext {
  id: string;
  /** The services in `needs`, already started. An optional one ("cloud?") may be missing. */
  services: Record<string, any>;
  config: any;
  log: Log;
  get<Service = any>(service: string): Promise<Service>;
  call: Kernel["call"];
  /** Only this module's own events. */
  emit(event: string, payload?: object, options?: { key?: string }): number;
  on(pattern: string, handler: (payload: any, event: KernelEvent) => unknown): () => void;
  capability(capability: Capability): () => void;
  route(route: Route): void;
  job(job: Omit<Job, "run"> & { run(context: { signal: AbortSignal }): unknown }): { now(): Promise<void>; pause(): void; resume(): void; stop(): Promise<void> };
}
/** One part of PenEcho. The kernel starts parts in the order they need each other and stops them the other way round. */
export interface Module {
  id: string;
  title?: string;
  /** Services that must run first. A circle or a missing one is said by name before anything starts. */
  needs?: string[];
  /** Services asked for later with get(). They may point back. */
  uses?: string[];
  provides?: string[];
  /** Starts with the first get() of one of its services. */
  lazy?: boolean;
  /** PenEcho runs without it when it fails. */
  optional?: boolean;
  events?: Record<string, EventKind>;
  on?: Record<string, (payload: any, context: { event: KernelEvent; get: Kernel["get"]; call: Kernel["call"] }) => unknown>;
  capabilities?: Capability[];
  routes?: Route[];
  jobs?: Job[];
  setup?(context: SetupContext): void | { services?: Record<string, unknown>; stop?(): unknown } | Promise<void | { services?: Record<string, unknown>; stop?(): unknown }>;
}
export function defineModule(module: Module): Readonly<Required<Omit<Module, "setup" | "title">> & Pick<Module, "setup" | "title">>;

export interface CallReport { id: string; door: Door | ""; caller: { kind: string; id?: string } | null; effect: string; ms: number; ok: boolean; code: string }
export interface Kernel {
  readonly name: string;
  readonly version: string;
  readonly config: Record<string, any>;
  readonly log: Log;
  use(...modules: (Module | Module[])[]): Kernel;
  start(): Promise<{ state: string; startMs: number; modules: { id: string; title: string; state: string; ms: number }[] }>;
  stop(): Promise<void>;
  get<Service = any>(service: string): Promise<Service>;
  /** The service if its part already runs. Starts nothing. */
  peek<Service = any>(service: string): Service | undefined;
  call<Result = any>(id: string, input?: object, caller?: Caller | null, options?: { door?: Door; signal?: AbortSignal }): Promise<Result>;
  onCall(listen: (report: CallReport) => void): () => void;
  /** Every part, event, capability, route and job, for a page or a person that wants to look inside. */
  describe(): object;
  events: ReturnType<typeof createEvents>;
  capabilities: ReturnType<typeof createCapabilities>;
  router: ReturnType<typeof createRouter>;
  jobs: ReturnType<typeof createJobs>;
}
export function createKernel(options?: { name?: string; version?: string; config?: Record<string, any>; log?: Log; strict?: boolean; onCall?(report: CallReport): void }): Kernel;

export function createEvents(options?: { log?: Log; strict?: boolean; keep?: number; queueLimit?: number; now?(): number }): {
  define(name: string, kind?: EventKind & { owner?: string }): void;
  /** `pattern` is a name, "task.*" or "*". Events reach one subscriber in order, one at a time, and never hold up who emitted them. */
  on(pattern: string, handler: (payload: any, event: KernelEvent) => unknown, options?: { owner?: string }): () => void;
  emit(name: string, payload?: object, options?: { source?: string; key?: string }): number;
  forward(send: (event: KernelEvent, kind: EventKind) => void): () => void;
  receive(event: KernelEvent): void;
  since(id: number, pattern?: string): KernelEvent[];
  settled(): Promise<void>;
  list(): (EventKind & { name: string; owner: string })[];
  subscribers(): { pattern: string; owner: string; waiting: number; dropped: number }[];
  clear(owner: string): void;
};
export function createCapabilities(options: { get: Kernel["get"]; onCall?(report: CallReport): void; now?(): number }): {
  define(capability: Capability, owner?: string): () => void;
  call<Result = any>(id: string, input?: object, caller?: Caller | null, options?: { door?: Door; signal?: AbortSignal }): Promise<Result>;
  has(id: string): boolean;
  list(options?: { door?: Door; caller?: Caller | null; everything?: boolean }): (Omit<Capability, "run"> & { owner: string })[];
  mcpTools(caller: Caller): { name: string; title: string; description: string; inputSchema: Schema; capability: string }[];
};
export function createRouter(): {
  add(route: Route & { owner?: string }): void;
  match(method: string, path: string): null | { allow: string[] } | { route: Route; params: Record<string, string> };
  list(): Omit<Route, "handle">[];
};
export function createJobs(options?: { log?: Log; now?(): number }): {
  every(job: Job & { owner?: string }): { now(): Promise<void>; pause(): void; resume(): void; stop(): Promise<void> };
  clear(owner?: string): Promise<void>;
  close(): Promise<void>;
  list(): { id: string; owner: string; everyMs: number; idleCost: string; stops: string; runs: number; failures: number; lastMs: number; paused: boolean }[];
};
/** Goes through many things without holding up everybody else: a pause after every `budgetMs`. */
export function inSlices<Item>(items: Iterable<Item>, work: (item: Item, index: number) => unknown, options?: { budgetMs?: number; signal?: AbortSignal }): Promise<void>;
/** Gives back a check that answers null, or where and what is wrong. */
export function compileSchema(schema?: Schema, name?: string): (value: unknown) => null | { path: string; message: string };

export class KernelError extends Error {
  constructor(code: string, message: string, options?: { status?: number; details?: unknown; cause?: unknown });
  code: string;
  status: number;
  details?: unknown;
}
export function fail(code: string, message: string, options?: { status?: number; details?: unknown; cause?: unknown }): never;
export function publicError(error: unknown): { status: number; body: { error: string; message: string; details?: unknown } };

export class Reply { constructor(status: number, data?: unknown, headers?: Record<string, string>); status: number; data: unknown; headers: Record<string, string> }
export function reply(status: number, data?: unknown, headers?: Record<string, string>): Reply;
export function createHttpDoor(kernel: Kernel, options?: { identify?(req: import("node:http").IncomingMessage, route: Route): Caller | null | Promise<Caller | null>; maxBody?: number }):
  /** true when a route answered; false leaves the request to somebody else. */
  (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, url?: URL) => Promise<boolean>;
export function coreRoutes(kernel: Kernel): Route[];
export function eventStream(kernel: Kernel, context: RouteContext, options?: { allow?(event: KernelEvent, caller: Caller | null): boolean; heartbeatMs?: number }): void;
export function createMcpDoor(kernel: Kernel): { list(caller: Caller): object[]; call(name: string, input: object, caller: Caller): Promise<{ isError?: true; content: { type: "text"; text: string }[]; structuredContent?: object }> };
export function answerMcp(...parts: any[]): Promise<any>;
export function asMcpTool(capability: Omit<Capability, "run">): { name: string; title: string; description: string; inputSchema: Schema };
export function toolName(id: string): string;
export function holds(scopes: string[], wanted: string): boolean;
