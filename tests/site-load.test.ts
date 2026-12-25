import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { loadJson } from "../src/site/load.ts";

test("the site gives up on a server that never answers, or stops halfway, instead of loading for ever", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/ok") res.end('{"version":"1.0.0"}');
    else if (req.url === "/half") { res.writeHead(200); res.write('{"version":'); }
    else if (req.url === "/missing") { res.writeHead(404); res.end(); }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const outcome = (path: string) => Promise.race([loadJson(at + path, {}, 100).then(() => "loaded", (e: Error) => e.name + " " + e.message.slice(0, 8)), new Promise((r) => setTimeout(r, 3000, "still loading"))]);
  try {
    assert.deepEqual(await loadJson(at + "/ok"), { version: "1.0.0" });
    assert.match(String(await outcome("/never")), /^TimeoutError/);
    assert.match(String(await outcome("/half")), /^TimeoutError/);
    assert.equal(await outcome("/missing"), "Error HTTP 404");
  } finally { server.closeAllConnections(); server.close(); }
});
