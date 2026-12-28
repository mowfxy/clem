/**
 * The few Node names the checked files use, so that the type checks run
 * without @types/node installed. Included by tsconfig.toolkit.json and
 * tsconfig.diagrams.json only; add a name here when a checked file needs one.
 */
declare module "node:fs" {
  export function readFileSync(path: string | URL, encoding: "utf8"): string;
  export function writeFileSync(path: string | URL, data: string, encoding?: "utf8"): void;
  export function mkdirSync(path: string | URL, options?: { recursive?: boolean }): string | undefined;
  export function existsSync(path: string | URL): boolean;
}
declare module "node:path" {
  export function resolve(...parts: string[]): string;
  export function dirname(path: string): string;
  export function join(...parts: string[]): string;
  export function basename(path: string, suffix?: string): string;
}
declare module "node:crypto" {
  interface Hash { update(data: string | Uint8Array, encoding?: "utf8"): Hash; digest(encoding: "hex"): string }
  export function createHash(name: string): Hash;
  export function randomUUID(): string;
  export function randomBytes(size: number): { toString(encoding: "hex"): string };
}
declare const console: { log(...a: unknown[]): void; error(...a: unknown[]): void; warn(...a: unknown[]): void };
declare const process: { argv: string[]; exitCode?: number; exit(code?: number): never; cwd(): string; env: Record<string, string | undefined>; stdout: { write(s: string): boolean } };
declare function structuredClone<T>(value: T): T;
