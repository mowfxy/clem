import { test } from "node:test";
import assert from "node:assert/strict";
import { cmsVodId } from "../core/guc/parse.ts";
import { dacastStream, rewritePlaylist, streamPath, StreamProxy } from "../desktop/cms-video.ts";

// A CMS week with a slides card and a VoD card (the layout guc-cms-downloader reads: the download link is hidden and
// points at an encrypted upload, the "Watch Video" input carries the Dacast id).
const course = `<div class="weeksdata"><h2>Week: 2026-11-23</h2><div><div></div><div>
  <div class="card-body"><div id="content287860"><strong>1 - Unit 4 Slides</strong>(Lecture slides)</div><a id="download" href="/Uploads/70/64/1/slides.pdf">Download</a></div>
  <div class="card-body"><div id="content287862"><strong>2 - Unit 4 Video 1</strong>(VoD)</div>
    <a class="btn btn-primary contentbtn" id="download" style="display:none" href="/Uploads/70/64/73988/GUC_64_70_73988.mp4">Download</a>
    <input type="button" class="btn btn-primary vodbutton contentbtn" id="acae82153ef4d7a7344ae4eaa86af534-vod-1c6143e3-5a06-371d-8695-19b96ea49090" value="Watch Video" /></div>
</div></div></div>`;

test("cmsVodId reads the Watch Video button of the card with that material id", () => {
  assert.equal(cmsVodId(course, "287862"), "acae82153ef4d7a7344ae4eaa86af534-vod-1c6143e3-5a06-371d-8695-19b96ea49090");
  assert.equal(cmsVodId(course, "287860"), undefined, "a slides card has no player");
  assert.equal(cmsVodId(course, "999"), undefined, "an unknown card");
  assert.equal(cmsVodId(`<div class="card-body"><div id="content5"></div><input class="vodbutton" id="x&quot;><script>" /></div>`, "5"), undefined, "an odd id is refused");
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("dacastStream asks Dacast's access API, resolving a short legacy id first", async () => {
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    if (url.includes("/info?")) return json({ contentInfo: { contentId: "aaa-vod-bbb123" } });
    return json({ hls: "https://cdn-01.vod.adaptive.dacast.com/usp/bbb.ism/.m3u8?context=x" });
  };
  assert.deepEqual(await dacastStream("123_f_456", fetcher), { hls: "https://cdn-01.vod.adaptive.dacast.com/usp/bbb.ism/.m3u8?context=x" });
  assert.match(asked[0], /\/content\/info\?contentId=123_f_456&provider=dacast$/);
  assert.match(asked[1], /\/content\/access\?contentId=aaa-vod-bbb123&provider=universe$/);
  assert.deepEqual(await dacastStream("f9823fc6-faba-vod-348c5c84-b6af", async () => json({ hls: "https://cdn-01.vod.adaptive.dacast.com/uspaes/348c5c84-b6af.ism/.m3u8" })),
    { embed: "https://iframe.dacast.com/vod/f9823fc6-faba/348c5c84-b6af" }, "a stream Dacast encrypts plays in Dacast's own player");
  await assert.rejects(dacastStream("aaa-vod-bbb123", async () => json({ hls: "http://plain.example/x.m3u8" })), /no stream/);
  await assert.rejects(dacastStream("aaa-vod-bbb123", async () => json({ error: "x" }, 500)), /500/);
  await assert.rejects(dacastStream("../etc", async () => json({})), /Not a video id/);
});

test("rewritePlaylist sends variants, segments, keys and maps through Clem as absolute https addresses", () => {
  const list = `#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=AES-128,URI="//keys.dacast.com"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nseg-1.ts\nhttp://plain.example/seg-2.ts\n`;
  const { text, urls } = rewritePlaylist(list, "https://cdn-01.vod.adaptive.dacast.com/usp/a.ism/.m3u8");
  assert.deepEqual(urls, ["https://keys.dacast.com/", "https://cdn-01.vod.adaptive.dacast.com/usp/a.ism/init.mp4", "https://cdn-01.vod.adaptive.dacast.com/usp/a.ism/seg-1.ts"]);
  assert.equal(text, `#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=AES-128,URI="${streamPath(urls[0])}"\n#EXT-X-MAP:URI="${streamPath(urls[1])}"\n#EXTINF:6,\n${streamPath(urls[2])}\nhttp://plain.example/seg-2.ts\n`);
});

test("StreamProxy passes only hosts Dacast named and those its playlists list", async () => {
  const fetcher = async (url: string) => {
    if (url.endsWith(".m3u8")) return Object.defineProperty(new Response(`#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example/k"\nseg.ts\n`, { headers: { "Content-Type": "application/vnd.apple.mpegurl" } }), "url", { value: url });
    return new Response("bytes", { headers: { "Content-Type": "video/mp2t", "Content-Length": "5" } });
  };
  const proxy = new StreamProxy(fetcher);
  assert.equal((await proxy.serve("https://cdn.example/a.m3u8")).status, 403, "nothing is allowed before a stream is opened");
  proxy.allow("https://cdn.example/a.m3u8");
  assert.equal((await proxy.serve("https://keys.example/k")).status, 403);
  const list = await proxy.serve("https://cdn.example/a.m3u8");
  assert.equal(list.status, 200);
  assert.match(await list.text(), new RegExp(encodeURIComponent("https://cdn.example/seg.ts").replace(/[.]/g, "\\.")));
  assert.equal(await (await proxy.serve("https://keys.example/k")).text(), "bytes", "a key the playlist names");
  assert.equal((await proxy.serve("https://other.example/x")).status, 403);
  assert.equal((await proxy.serve("http://cdn.example/a.m3u8")).status, 403, "never plain http");
  assert.equal((await proxy.serve("not a url")).status, 403);
});
