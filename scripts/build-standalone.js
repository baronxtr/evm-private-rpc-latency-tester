// Build evm-private-rpc-latency-tester.html: a single self-contained file with the
// CSS and JS inlined, so anyone can download just that one file from
// GitHub and open it in a browser. No dependencies.
//
// Usage: node scripts/build-standalone.js
"use strict";

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let html = read("index.html");
const css = read("src/styles.css");
const stats = read("src/stats.js");
const app = read("src/app.js");

const replacements = [
  ['<link rel="stylesheet" href="src/styles.css">', "<style>\n" + css + "\n</style>"],
  ['<script src="src/stats.js"></script>', "<script>\n" + stats + "\n</script>"],
  ['<script src="src/app.js"></script>', "<script>\n" + app + "\n</script>"],
];

for (const [from, to] of replacements) {
  if (!html.includes(from)) {
    throw new Error("Expected reference not found in index.html: " + from);
  }
  html = html.replace(from, to);
}

const banner =
  "<!-- EVM Private RPC Latency Tester, single-file build. " +
  "Download this file and open it in a browser. " +
  "Source: index.html + src/ in the repository. -->\n";
html = html.replace("<!DOCTYPE html>", "<!DOCTYPE html>\n" + banner);

const out = path.join(root, "evm-private-rpc-latency-tester.html");
fs.writeFileSync(out, html);
console.log("Wrote " + out + " (" + html.length + " bytes)");
