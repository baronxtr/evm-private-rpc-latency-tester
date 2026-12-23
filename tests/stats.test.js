"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mean, median, percentile, jitter, summarize,
  normalizeUrl, maskUrl, scrubSecrets, buildRequest, parseJsonRpcResponse,
  hexToDecimalString, weiHexToGwei,
} = require("../src/stats.js");

test("mean", () => {
  assert.equal(mean([10, 20, 30]), 20);
  assert.equal(mean([]), null);
});

test("median odd and even counts", () => {
  assert.equal(median([30, 10, 20]), 20);
  assert.equal(median([10, 20, 30, 40]), 25);
  assert.equal(median([]), null);
});

test("p95 nearest-rank", () => {
  const values = Array.from({ length: 20 }, (_, i) => (i + 1) * 10); // 10..200
  assert.equal(percentile(values, 95), 190);
  assert.equal(percentile(values, 100), 200);
  assert.equal(percentile([42], 95), 42);
  assert.equal(percentile([], 95), null);
});

test("jitter is mean absolute consecutive difference", () => {
  assert.equal(jitter([100, 110, 100, 130]), (10 + 10 + 30) / 3);
  assert.equal(jitter([100]), 0);
  assert.equal(jitter([]), 0);
});

test("summarize", () => {
  const s = summarize([100, 120, 110, 200, 105]);
  assert.equal(s.count, 5);
  assert.equal(s.min, 100);
  assert.equal(s.max, 200);
  assert.equal(s.median, 110);
  assert.equal(s.p95, 200);
  assert.equal(s.mean, 127);
  assert.equal(summarize([]), null);
});

test("normalizeUrl adds https when scheme omitted", () => {
  const r = normalizeUrl("rpc.example.com/v2/KEY");
  assert.equal(r.ok, true);
  assert.equal(r.url, "https://rpc.example.com/v2/KEY");
});

test("normalizeUrl trims whitespace and surrounding quotes", () => {
  const r = normalizeUrl('  "https://rpc.example.com/v2/KEY"  ');
  assert.equal(r.ok, true);
  assert.equal(r.url, "https://rpc.example.com/v2/KEY");
});

test("normalizeUrl rejects http", () => {
  const r = normalizeUrl("http://rpc.example.com/v2/KEY");
  assert.equal(r.ok, false);
  assert.match(r.error, /unencrypted/);
});

test("normalizeUrl rejects empty, garbage, and hostless input", () => {
  assert.equal(normalizeUrl("").ok, false);
  assert.equal(normalizeUrl("   ").ok, false);
  assert.equal(normalizeUrl("not a url").ok, false);
  assert.equal(normalizeUrl("https://localhost").ok, false);
  assert.equal(normalizeUrl("ws://rpc.example.com").ok, false);
});

test("maskUrl never leaks the key", () => {
  assert.equal(maskUrl("https://rpc.example.com/v2/SECRETKEY123"), "rpc.example.com/v2/••••");
  assert.equal(maskUrl("https://rpc.example.com/SECRETKEY123"), "rpc.example.com/••••");
  assert.equal(maskUrl("https://rpc.example.com/a/b/SECRET"), "rpc.example.com/••••");
  assert.equal(maskUrl("https://rpc.example.com/?apikey=SECRET"), "rpc.example.com");
  assert.equal(maskUrl("https://rpc.example.com"), "rpc.example.com");
  assert.equal(maskUrl("https://rpc.example.com/v2"), "rpc.example.com/v2");
  assert.ok(!maskUrl("https://rpc.example.com/v2/SECRETKEY123").includes("SECRET"));
});

test("buildRequest shape", () => {
  assert.deepEqual(buildRequest("eth_gasPrice", [], 7), {
    jsonrpc: "2.0", id: 7, method: "eth_gasPrice", params: [],
  });
  assert.deepEqual(buildRequest("eth_chainId").params, []);
});

test("parseJsonRpcResponse result and error", () => {
  assert.deepEqual(
    parseJsonRpcResponse('{"jsonrpc":"2.0","id":1,"result":"0x1"}'),
    { ok: true, result: "0x1" }
  );
  const err = parseJsonRpcResponse(
    '{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"method not found"}}'
  );
  assert.equal(err.ok, false);
  assert.match(err.error, /-32601/);
  assert.match(err.error, /method not found/);
  assert.equal(parseJsonRpcResponse("<html>nope</html>").ok, false);
  assert.equal(parseJsonRpcResponse('{"jsonrpc":"2.0","id":1}').ok, false);
});

test("hex conversions", () => {
  assert.equal(hexToDecimalString("0x1234"), "4660");
  assert.equal(hexToDecimalString("0x"), null);
  assert.equal(hexToDecimalString("1234"), null);
  assert.equal(weiHexToGwei("0x3b9aca00"), "1");
  assert.equal(weiHexToGwei("0x77359400"), "2");
  assert.equal(weiHexToGwei("nope"), null);
});

test("normalizeUrl rejects embedded username/password and strips fragment", () => {
  assert.equal(normalizeUrl("https://user:pass@rpc.example.com/v2/KEY").ok, false);
  const r = normalizeUrl("https://rpc.example.com/v2/KEY#frag");
  assert.equal(r.ok, true);
  assert.equal(r.url, "https://rpc.example.com/v2/KEY");
});

test("scrubSecrets removes echoed endpoint secrets from provider text", () => {
  const url = "https://rpc.example.com/v2/SECRETKEY123?apikey=QUERYSECRET";
  const echoed = "invalid key for " + url + " (SECRETKEY123 / QUERYSECRET)";
  const out = scrubSecrets(echoed, url);
  assert.ok(!out.includes("SECRETKEY123"));
  assert.ok(!out.includes("QUERYSECRET"));
  assert.ok(out.length <= 241);
  assert.equal(scrubSecrets("x".repeat(500), url).length, 241);
});
