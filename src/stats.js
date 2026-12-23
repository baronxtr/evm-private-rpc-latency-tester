"use strict";
/*
 * Pure helpers for EVM Private RPC Latency Tester: statistics, URL handling,
 * masking, and JSON-RPC response parsing. No DOM, no network.
 *
 * Loaded as a classic script in the browser (window.RPCStats) so the
 * page also works from file://, where ES module imports are blocked.
 * In Node it is CommonJS, so tests can require() it directly.
 */
(function () {

function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Nearest-rank percentile, p in [0, 100]. */
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

/** Mean absolute difference between consecutive samples, in order. */
function jitter(values) {
  if (values.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < values.length; i++) {
    total += Math.abs(values[i] - values[i - 1]);
  }
  return total / (values.length - 1);
}

function summarize(values) {
  if (!values.length) return null;
  return {
    count: values.length,
    mean: mean(values),
    median: median(values),
    min: Math.min(...values),
    p95: percentile(values, 95),
    max: Math.max(...values),
    jitter: jitter(values),
  };
}

/**
 * Normalize a pasted endpoint URL.
 * - Trims whitespace and surrounding quotes/backticks.
 * - Adds https:// when the scheme is omitted.
 * - Rejects http:// (API keys would travel unencrypted) and anything
 *   that is not a valid https URL with a host.
 * Returns { ok: true, url } or { ok: false, error }.
 */
function normalizeUrl(input) {
  if (typeof input !== "string") return { ok: false, error: "URL is empty." };
  let text = input.trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  if (!text) return { ok: false, error: "URL is empty." };
  if (/^http:\/\//i.test(text)) {
    return {
      ok: false,
      error: "http:// is not accepted: the API key in the URL would be sent unencrypted. Use the https:// endpoint.",
    };
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = "https://" + text;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, error: "Not a valid URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Only https:// endpoints are accepted." };
  }
  if (!parsed.hostname || !parsed.hostname.includes(".")) {
    return { ok: false, error: "URL has no valid host." };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "URLs with an embedded username/password are not accepted. Use the provider endpoint URL with its API key in the path or query.",
    };
  }
  parsed.hash = "";
  return { ok: true, url: parsed.toString() };
}

/**
 * Display-safe form of an endpoint URL: host plus a masked path, so an
 * API key in the path or query never appears on screen or in a summary.
 * A leading version segment (e.g. /v2/) is kept; everything after it is
 * replaced by a single mask.
 */
function maskUrl(input) {
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return "(invalid URL)";
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  let path = "";
  if (segments.length === 1 && /^v\d+$/i.test(segments[0])) {
    path = "/" + segments[0];
  } else if (segments.length >= 2 && /^v\d+$/i.test(segments[0])) {
    path = "/" + segments[0] + "/••••";
  } else if (segments.length >= 1) {
    path = "/••••";
  }
  return parsed.host + path;
}

/**
 * Remove anything that could identify the endpoint secret from a piece
 * of provider-supplied text (for example an error message that echoes
 * the request URL back), so it is safe to display and to copy into a
 * summary or screenshot. Also caps the length.
 */
function scrubSecrets(text, endpointUrl) {
  let out = String(text == null ? "" : text);
  try {
    const parsed = new URL(endpointUrl);
    const secrets = [endpointUrl, parsed.pathname, parsed.search];
    for (const segment of parsed.pathname.split("/")) {
      if (segment.length >= 8 && !/^v\d+$/i.test(segment)) secrets.push(segment);
    }
    for (const value of parsed.searchParams.values()) {
      if (value.length >= 4) secrets.push(value);
    }
    for (const secret of secrets) {
      if (secret && secret.length >= 4) out = out.split(secret).join("••••");
    }
  } catch {
    // No valid endpoint URL: fall through to the length cap only.
  }
  return out.length > 240 ? out.slice(0, 240) + "…" : out;
}

function buildRequest(method, params, id) {
  return { jsonrpc: "2.0", id: id == null ? 1 : id, method, params: params || [] };
}

/**
 * Parse a JSON-RPC response body.
 * Returns { ok: true, result } or { ok: false, error } with a
 * human-readable error string.
 */
function parseJsonRpcResponse(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "Response was not valid JSON." };
  }
  if (data && typeof data === "object" && data.error) {
    const code = data.error.code != null ? " (" + data.error.code + ")" : "";
    const message = data.error.message || "unknown error";
    return { ok: false, error: "JSON-RPC error" + code + ": " + message };
  }
  if (data && typeof data === "object" && "result" in data) {
    return { ok: true, result: data.result };
  }
  return { ok: false, error: "Response had no JSON-RPC result." };
}

/** Hex quantity (e.g. "0x3b9aca00") to a decimal string, or null. */
function hexToDecimalString(hex) {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]+$/.test(hex)) return null;
  return BigInt(hex).toString(10);
}

/** Hex wei value to a gwei string with up to 4 decimals, or null. */
function weiHexToGwei(hex) {
  if (typeof hex !== "string" || !/^0x[0-9a-fA-F]+$/.test(hex)) return null;
  const gwei = Number(BigInt(hex)) / 1e9;
  return gwei.toFixed(4).replace(/\.?0+$/, "");
}

const RPCStats = {
  mean,
  median,
  percentile,
  jitter,
  summarize,
  normalizeUrl,
  maskUrl,
  scrubSecrets,
  buildRequest,
  parseJsonRpcResponse,
  hexToDecimalString,
  weiHexToGwei,
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = RPCStats;
}
if (typeof window !== "undefined") {
  window.RPCStats = RPCStats;
}
})();
