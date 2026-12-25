// Loaded into the VPS worker before it (node -r): this PC only, stand-ins only (lib/guard.cjs).
"use strict";
const cfg = JSON.parse(process.env.CLEM_BENCH || "{}"); delete process.env.CLEM_BENCH;
require("./guard.cjs")(cfg, () => {});
