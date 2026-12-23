"use strict";
/*
 * EVM Private RPC Latency Tester — browser logic.
 *
 * Each endpoint is probed once to pick a request path, then measured
 * with sequential trials (endpoints run in parallel). Paths, in order:
 *   1. standard     Content-Type: application/json (triggers CORS preflight)
 *   2. no-preflight Content-Type: text/plain (simple request, response
 *                   is still read and verified as JSON-RPC)
 *   3. timing-only  mode: "no-cors" (response is opaque and unreadable;
 *                   only the round-trip time is measured, with a warning)
 * A readable HTTP or JSON-RPC error proves the endpoint is reachable, so
 * the path is not downgraded for those; only a rejected fetch (CORS or
 * network failure) moves to the next path.
 *
 * Endpoint URLs are never stored and are only sent to the endpoint
 * itself. Results show host and masked path only.
 */

const { summarize, normalizeUrl, maskUrl, scrubSecrets, buildRequest, parseJsonRpcResponse,
        hexToDecimalString, weiHexToGwei } = window.RPCStats;

const PUBLIC_CONTROL_URL = "https://ethereum-rpc.publicnode.com";
const TRIAL_GAP_MS = 150;

const MODES = [
  { id: "standard", label: "standard" },
  { id: "no-preflight", label: "no-preflight" },
  { id: "timing-only", label: "timing-only" },
];

const $ = (id) => document.getElementById(id);
const endpointList = $("endpoint-list");
const statusEl = $("status");
const resultsEl = $("results");
const controlResultEl = $("control-result");

let running = false;

/* ---------- endpoint rows ---------- */

function addEndpointRow(value) {
  const row = document.createElement("div");
  row.className = "endpoint-row";

  const index = document.createElement("span");
  index.className = "index";

  const input = document.createElement("input");
  input.type = "password";
  input.placeholder = "https://rpc.example.com/v2/YOUR_API_KEY";
  input.autocomplete = "new-password";
  input.spellcheck = false;
  input.setAttribute("aria-label", "RPC endpoint URL");
  input.setAttribute("data-1p-ignore", "");
  input.setAttribute("data-lpignore", "true");
  if (value) input.value = value;

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "btn btn-ghost btn-small";
  toggle.textContent = "Show";
  toggle.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    toggle.textContent = show ? "Hide" : "Show";
  });

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "btn btn-ghost btn-small";
  remove.textContent = "×";
  remove.title = "Remove endpoint";
  remove.addEventListener("click", () => {
    row.remove();
    renumberRows();
    if (!endpointList.children.length) addEndpointRow();
  });

  row.append(index, input, toggle, remove);
  endpointList.appendChild(row);
  renumberRows();
  return input;
}

function renumberRows() {
  [...endpointList.querySelectorAll(".endpoint-row .index")]
    .forEach((el, i) => { el.textContent = String(i + 1); });
}

function readEndpoints() {
  const endpoints = [];
  const errors = [];
  endpointList.querySelectorAll(".endpoint-error").forEach((el) => el.remove());
  [...endpointList.querySelectorAll(".endpoint-row")].forEach((row, i) => {
    const raw = row.querySelector("input").value;
    if (!raw.trim()) return;
    const normalized = normalizeUrl(raw);
    if (!normalized.ok) {
      const err = document.createElement("p");
      err.className = "endpoint-error";
      err.textContent = normalized.error;
      row.after(err);
      errors.push(i);
      return;
    }
    endpoints.push({ url: normalized.url, masked: maskUrl(normalized.url) });
  });
  return { endpoints, errors };
}

/* ---------- one JSON-RPC call ---------- */

function paramsFor(method) {
  if (method === "eth_getTransactionCount") {
    const address = $("address").value.trim() ||
      "0x0000000000000000000000000000000000000000";
    return [address, "latest"];
  }
  return [];
}

/** Read at most 64 KB of a response body; a hostile or broken
 * endpoint cannot exhaust page memory with an endless body. */
async function readBodyCapped(response) {
  const LIMIT = 65536;
  if (!response.body || !response.body.getReader) {
    return (await response.text()).slice(0, LIMIT);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > LIMIT) {
      await reader.cancel();
      text += decoder.decode(value.subarray(0, value.byteLength - (total - LIMIT)));
      break;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

/**
 * One call in the given mode. Resolves to
 * { ms, ok, result?, error?, reachable } where `reachable` means a
 * readable response came back (so CORS/network is not the problem).
 * Never rejects.
 */
async function callRpc(url, mode, method, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const body = JSON.stringify(buildRequest(method, paramsFor(method), 1));
  const options = {
    method: "POST",
    body,
    signal: controller.signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  };
  if (mode === "standard") {
    options.headers = { "Content-Type": "application/json" };
  } else {
    options.headers = { "Content-Type": "text/plain;charset=UTF-8" };
  }
  if (mode === "timing-only") options.mode = "no-cors";

  const start = performance.now();
  try {
    const response = await fetch(url, options);
    const ms = performance.now() - start;
    if (mode === "timing-only") {
      // Opaque response: the request completed, nothing can be read.
      return { ms, ok: true, reachable: true, opaque: true };
    }
    const text = await readBodyCapped(response);
    if (!response.ok) {
      const parsed = parseJsonRpcResponse(text);
      return {
        ms, ok: false, reachable: true,
        error: scrubSecrets(
          "HTTP " + response.status + (parsed.ok ? "" : " — " + parsed.error),
          url
        ),
      };
    }
    const parsed = parseJsonRpcResponse(text);
    if (!parsed.ok) {
      return { ms, ok: false, reachable: true, error: scrubSecrets(parsed.error, url) };
    }
    return { ms, ok: true, reachable: true, result: parsed.result };
  } catch (err) {
    const ms = performance.now() - start;
    if (err && err.name === "AbortError") {
      return { ms, ok: false, reachable: false, timeout: true,
               error: "Timed out after " + (timeoutMs / 1000) + " s." };
    }
    return { ms, ok: false, reachable: false,
             error: "Request did not complete (blocked or unreachable)." };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- per-endpoint test ---------- */

async function testEndpoint(endpoint, settings) {
  const { method, trials, warmup, timeoutMs } = settings;
  const outcome = {
    masked: endpoint.masked,
    mode: null,
    samples: [],
    attempts: [],
    lastResult: undefined,
    chainId: null,
    error: null,
  };

  // Probe: pick the first path that gets a readable response, or fall
  // back to timing-only. A timeout ends the test for this endpoint.
  let mode = null;
  for (const candidate of MODES) {
    const probe = await callRpc(endpoint.url, candidate.id, method, timeoutMs);
    if (probe.timeout) {
      outcome.error = probe.error;
      return outcome;
    }
    if (probe.reachable) {
      mode = candidate.id;
      if (!probe.ok) outcome.error = probe.error;
      if (probe.ok && probe.result !== undefined) outcome.lastResult = probe.result;
      break;
    }
  }
  if (!mode) {
    outcome.error =
      "Endpoint could not be reached from this browser at all, not even " +
      "in timing-only mode. Check the URL and host, then compare with " +
      "the public control test below.";
    return outcome;
  }
  outcome.mode = mode;

  for (let i = 0; i < warmup; i++) {
    await callRpc(endpoint.url, mode, method, timeoutMs);
  }

  for (let i = 0; i < trials; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, TRIAL_GAP_MS));
    const attempt = await callRpc(endpoint.url, mode, method, timeoutMs);
    outcome.attempts.push(attempt);
    if (attempt.ok) {
      outcome.samples.push(attempt.ms);
      if (attempt.result !== undefined) outcome.lastResult = attempt.result;
    } else if (!outcome.error) {
      outcome.error = attempt.error;
    }
  }

  // Chain ID for context, one untimed call, only when readable.
  if (mode !== "timing-only" && method !== "eth_chainId" && outcome.samples.length) {
    const chain = await callRpc(endpoint.url, mode, "eth_chainId", timeoutMs);
    if (chain.ok) outcome.chainId = hexToDecimalString(chain.result);
  } else if (method === "eth_chainId" && outcome.lastResult !== undefined) {
    outcome.chainId = hexToDecimalString(outcome.lastResult);
  }

  outcome.stats = summarize(outcome.samples);
  return outcome;
}

/* ---------- rendering ---------- */

function fmt(ms) {
  return ms == null ? "–" : Math.round(ms) + " ms";
}

function lastValueText(method, result) {
  if (result === undefined) return null;
  if (method === "eth_gasPrice") {
    const gwei = weiHexToGwei(result);
    return gwei == null ? null : "Last gas price: " + gwei + " gwei";
  }
  if (method === "eth_getTransactionCount") {
    const nonce = hexToDecimalString(result);
    return nonce == null ? null : "Last nonce: " + nonce;
  }
  if (method === "eth_blockNumber") {
    const block = hexToDecimalString(result);
    return block == null ? null : "Last block: " + block;
  }
  return null;
}

function renderResults(outcomes, settings) {
  resultsEl.innerHTML = "";
  const ranked = [...outcomes].sort((a, b) => {
    if (a.stats && b.stats) return a.stats.mean - b.stats.mean;
    if (a.stats) return -1;
    if (b.stats) return 1;
    return 0;
  });
  const okCount = ranked.filter((o) => o.stats).length;

  const verdict = document.createElement("div");
  verdict.className = "verdict" + (okCount ? "" : " none");
  if (okCount) {
    const best = ranked[0];
    verdict.innerHTML =
      "<strong>Fastest: " + escapeHtml(best.masked) + "</strong>" +
      "<span>Median " + fmt(best.stats.median) + " · p95 " + fmt(best.stats.p95) +
      " · " + okCount + " of " + ranked.length + " endpoints answered. " +
      "Method: " + settings.method + ".</span>";
  } else {
    verdict.innerHTML =
      "<strong>No endpoint answered.</strong>" +
      "<span>Each card below states what was observed. The public control " +
      "test separates a page/browser path problem from a provider problem.</span>";
  }
  resultsEl.appendChild(verdict);

  ranked.forEach((outcome, i) => {
    const card = document.createElement("article");
    card.className = "result-card";

    const head = document.createElement("div");
    head.className = "result-head";
    const title = document.createElement("div");
    title.innerHTML =
      '<div class="result-host"><span class="rank">#' + (i + 1) + "</span>" +
      escapeHtml(outcome.masked) + "</div>";
    const meanEl = document.createElement("div");
    if (outcome.stats) {
      meanEl.className = "result-mean";
      meanEl.innerHTML = fmt(outcome.stats.mean) + "<small>average</small>";
    } else {
      meanEl.className = "result-mean failed";
      meanEl.textContent = "failed";
    }
    head.append(title, meanEl);
    card.appendChild(head);

    if (outcome.stats) {
      const s = outcome.stats;
      const success = outcome.attempts.length
        ? outcome.samples.length + " / " + outcome.attempts.length
        : "–";
      const stats = document.createElement("div");
      stats.className = "stats";
      stats.innerHTML = [
        ["Median", fmt(s.median)],
        ["Min", fmt(s.min)],
        ["p95", fmt(s.p95)],
        ["Max", fmt(s.max)],
        ["Jitter", fmt(s.jitter)],
        ["Success", success],
      ].map(([label, value]) =>
        '<div class="stat"><span class="label">' + label +
        '</span><span class="value">' + value + "</span></div>").join("");
      card.appendChild(stats);
    }

    const meta = [];
    if (outcome.mode) meta.push("Path: " + outcome.mode);
    if (outcome.chainId) meta.push("Chain ID: " + outcome.chainId);
    const last = lastValueText(settings.method, outcome.lastResult);
    if (last) meta.push(last);
    if (meta.length) {
      const metaEl = document.createElement("p");
      metaEl.className = "meta";
      metaEl.textContent = meta.join(" · ");
      card.appendChild(metaEl);
    }
    if (outcome.mode === "timing-only") {
      const warn = document.createElement("p");
      warn.className = "meta";
      warn.innerHTML = '<span class="warn">Timing-only:</span> the response ' +
        "could not be read, so these numbers prove round-trip time only, " +
        "not that the provider accepted the request.";
      card.appendChild(warn);
    }
    if (outcome.error && !outcome.stats) {
      const err = document.createElement("p");
      err.className = "error-text";
      err.textContent = outcome.error;
      card.appendChild(err);
    } else if (outcome.error) {
      const err = document.createElement("p");
      err.className = "meta";
      err.textContent = "Some trials failed: " + outcome.error;
      card.appendChild(err);
    }

    if (outcome.attempts.length) {
      const trialsEl = document.createElement("div");
      trialsEl.className = "trials";
      outcome.attempts.forEach((attempt, n) => {
        const chip = document.createElement("span");
        chip.className = "trial" + (attempt.ok ? "" : " bad");
        chip.textContent = (n + 1) + ": " + (attempt.ok ? fmt(attempt.ms) : "✗");
        if (!attempt.ok && attempt.error) chip.title = attempt.error;
        trialsEl.appendChild(chip);
      });
      card.appendChild(trialsEl);
    }

    resultsEl.appendChild(card);
  });

  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "btn btn-ghost";
  copy.textContent = "Copy summary";
  copy.addEventListener("click", async () => {
    const text = summaryText(ranked, settings);
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = "Copied";
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
      copy.textContent = "Copied";
    }
    setTimeout(() => { copy.textContent = "Copy summary"; }, 2000);
  });
  resultsEl.appendChild(copy);
}

function summaryText(ranked, settings) {
  const lines = [
    "EVM Private RPC Latency Tester — " + settings.method + ", " + settings.trials +
      " trials, " + new Date().toLocaleString("en-US"),
  ];
  ranked.forEach((o, i) => {
    if (o.stats) {
      lines.push(
        "#" + (i + 1) + " " + o.masked +
        " — avg " + fmt(o.stats.mean) +
        ", median " + fmt(o.stats.median) +
        ", p95 " + fmt(o.stats.p95) +
        ", jitter " + fmt(o.stats.jitter) +
        ", success " + o.samples.length + "/" + o.attempts.length +
        " (" + o.mode + ")"
      );
    } else {
      lines.push("#" + (i + 1) + " " + o.masked + " — failed: " + (o.error || "no response"));
    }
  });
  return lines.join("\n");
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/* ---------- control test ---------- */

async function runControlTest() {
  controlResultEl.hidden = false;
  controlResultEl.className = "control-result";
  controlResultEl.textContent = "Control test: contacting the public endpoint…";
  const attempt = await callRpc(PUBLIC_CONTROL_URL, "standard", "eth_gasPrice", 10000);
  if (attempt.ok) {
    const gwei = weiHexToGwei(attempt.result);
    controlResultEl.className = "control-result ok";
    controlResultEl.textContent =
      "Control test passed: ethereum-rpc.publicnode.com answered in " +
      fmt(attempt.ms) + (gwei ? " (gas price " + gwei + " gwei)" : "") +
      ". The browser path works; failures above are provider-side " +
      "(CORS, domain/IP restriction on the key, or the key itself).";
    return true;
  }
  controlResultEl.className = "control-result bad";
  controlResultEl.textContent =
    "Control test failed: even the public endpoint " +
    "(ethereum-rpc.publicnode.com) could not be reached from this page (" +
    (attempt.error || "no response") + "). Fix this page/browser path " +
    "before drawing conclusions about private endpoints.";
  return false;
}

/* ---------- wiring ---------- */

$("add-endpoint").addEventListener("click", () => addEndpointRow().focus());
$("clear-endpoints").addEventListener("click", () => {
  endpointList.innerHTML = "";
  addEndpointRow();
  addEndpointRow();
});
$("method").addEventListener("change", () => {
  $("address-field").hidden = $("method").value !== "eth_getTransactionCount";
});
$("control").addEventListener("click", () => { if (!running) runControlTest(); });

$("run").addEventListener("click", async () => {
  if (running) return;
  const { endpoints, errors } = readEndpoints();
  if (errors.length) {
    statusEl.textContent = "Fix the highlighted URL first.";
    return;
  }
  if (!endpoints.length) {
    statusEl.textContent = "Add at least one endpoint URL.";
    return;
  }
  const method = $("method").value;
  if (method === "eth_getTransactionCount") {
    const address = $("address").value.trim();
    if (address && !/^0x[0-9a-fA-F]{40}$/.test(address)) {
      statusEl.textContent = "Nonce address must be 0x followed by 40 hex characters.";
      return;
    }
  }
  const settings = {
    method,
    trials: Number($("trials").value),
    warmup: Number($("warmup").value),
    timeoutMs: Number($("timeout").value),
  };

  running = true;
  $("run").disabled = true;
  statusEl.textContent = "Testing " + endpoints.length + " endpoint(s)…";
  controlResultEl.hidden = true;
  try {
    const outcomes = await Promise.all(
      endpoints.map((endpoint) => testEndpoint(endpoint, settings))
    );
    renderResults(outcomes, settings);
    const okCount = outcomes.filter((o) => o.stats).length;
    statusEl.textContent =
      "Done. " + okCount + " of " + outcomes.length + " endpoints answered.";
    if (okCount === 0) await runControlTest();
  } finally {
    running = false;
    $("run").disabled = false;
  }
});

addEndpointRow();
addEndpointRow();
addEndpointRow();
