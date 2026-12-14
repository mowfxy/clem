/**
 * The Content-Security-Policy of each page the app serves from clem://app.
 * - The chat code runner's worker compiles Python (WebAssembly) and JavaScript snippets, so it alone may evaluate code;
 *   it can only fetch the bundled Pyodide files and seals its network before any snippet runs (src/chat/run-worker.ts).
 * - The HEIC photo converter's worker compiles libheif (WebAssembly) and may fetch only its own .wasm file (src/desktop/heic-worker.ts).
 */
export function contentSecurityPolicy(pathname: string) {
  if (/^\/assets\/run-worker-[\w-]+\.js$/.test(pathname)) return "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'; connect-src clem://app/pyodide/";
  if (/^\/assets\/heic-worker-[\w-]+\.js$/.test(pathname)) return "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
  return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://i.ytimg.com; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; media-src 'self' blob: http://127.0.0.1:*; frame-src https://www.youtube-nocookie.com https://iframe.dacast.com; object-src 'none'";
}

/**
 * Answers under /api/ carry the person's own files and Drive bytes from the address the app's scripts come from. They are
 * data only: never guessed to be a script, never run as one, and never opened as a page of the app.
 */
export function guardedReply(request: Request, response: Response): Response {
  if (!new URL(request.url).pathname.startsWith("/api/")) return response;
  const { headers } = response;
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
  if (/javascript|ecmascript|jscript|livescript|wasm/i.test(headers.get("Content-Type") || "")) headers.set("Content-Type", "text/plain");
  return response;
}
