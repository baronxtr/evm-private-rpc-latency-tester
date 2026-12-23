# EVM Private RPC Latency Tester

Compare private EVM RPC endpoints by real JSON-RPC round-trip time,
measured directly from your browser. Built for picking the fastest RPC
for time-sensitive work such as minting, where the calls that matter at
T0 are `eth_gasPrice` and `eth_getTransactionCount` (nonce).

Safe by design: your endpoint URLs and API keys never leave your
browser except to the endpoint itself. Nothing is stored, tracked, or
sent to any server, and results only ever show the host with a masked
path, so screenshots and summaries cannot leak your key.

Zero dependencies, no build step, no server. Open `index.html` from
disk, or serve the folder with any static host (for example GitHub
Pages).

**Live demo:** https://baronxtr.github.io/evm-private-rpc-latency-tester/

## Screenshots

![EVM Private RPC Latency Tester home](docs/screenshots/home.png)

![Ranked results from a BNB Chain run](docs/screenshots/results.png)

Example run on BNB Chain (chain ID 56), `eth_gasPrice`, 5 attempts per
endpoint. Endpoint URLs stay masked; only the host is shown.

## Supported chains

Any EVM chain with an https JSON-RPC endpoint: Ethereum, BNB Chain,
Base, Arbitrum, Optimism, Polygon, Ink, Robinhood Chain, and other
EVM networks. The tester uses only standard methods
(`eth_gasPrice`, `eth_getTransactionCount`, `eth_chainId`,
`eth_blockNumber`) and reads the chain ID from the endpoint itself,
so nothing is hard-coded per chain. Compare endpoints of one chain
per run. Non-EVM networks such as Solana use a different RPC
protocol and are not supported.

## Features

- Test several endpoints side by side; results are ranked by average
  round-trip time, fastest first.
- Per endpoint: median, min, p95, max, jitter, success rate, and every
  individual trial.
- Methods: `eth_gasPrice` (default), `eth_getTransactionCount` (nonce,
  with an address field), `eth_chainId`, `eth_blockNumber`. The last
  returned value is shown (gas price in gwei, nonce, block number),
  along with the chain ID when it can be read.
- 3 / 5 / 10 / 20 trials, optional uncounted warm-up, per-request
  timeout. Endpoints run in parallel; trials within an endpoint run
  sequentially so the numbers stay honest.
- Automatic request-path probing per endpoint (see below), with the
  path used shown on each result card.
- One-click control test against a public endpoint, also run
  automatically when every endpoint fails, to separate a
  browser/page-path problem from a provider problem.
- Copy a text summary of the results (host and masked path only).

## Usage

Three ways to run it, easiest first:

1. **GitHub Pages** — open the published page and paste your RPC URLs.
   Nothing to install or download.
2. **Single file** — download `evm-private-rpc-latency-tester.html` from this
   repository and open it in a browser. It is self-contained (CSS and
   JS inlined), so that one file is all you need. Regenerate it after
   changing the source with `npm run build:standalone`.
3. **From source** — clone the repository (or download the ZIP) and
   open `index.html`. Note that `index.html` alone is not enough: it
   loads `src/styles.css`, `src/stats.js`, and `src/app.js`, so keep
   the folder together. Fork it if you want to customize the tester.

Then:

1. Paste one https RPC URL per row. The scheme may be omitted;
   `http://` is rejected because the API key in the URL would travel
   unencrypted. Add or remove rows as needed.
2. Pick trials and method, then **Run test**.

Suggested settings: 10 trials, warm-up 1, timeout 5 s, one chain per
run, `eth_gasPrice` first and nonce second. Repeat at different times
before switching providers. Note that numbers measure latency from
your browser and network; if your bot or server runs elsewhere (for
example US-East), test through a VPN exit near that location for a
ranking that transfers, and treat the bot's own measurements as the
final reference.

## Reading the results

- **Median first** — the typical round trip, barely moved by one spike.
- **Then p95** — the bad-but-common case; this is what a race feels.
- **Success rate must be 100%** — a fast endpoint that drops requests
  is not fast.
- `eth_chainId` and `eth_blockNumber` are often served from provider
  edge cache and can make a slow provider look fast. Prefer
  `eth_gasPrice` and nonce for decisions.

## Request paths and CORS

The page has no server, so requests go straight from your browser to
the endpoint. Each endpoint is probed once and the first path that
works is used for the trials:

1. **standard** — `Content-Type: application/json`. Triggers a CORS
   preflight; needs the provider to allow your page's origin.
2. **no-preflight** — `Content-Type: text/plain`, a CORS "simple
   request" that skips preflight. The response is still read and
   verified as JSON-RPC.
3. **timing-only** — `mode: "no-cors"`. The response is opaque and
   cannot be read, so the numbers prove round-trip time only, not that
   the provider accepted the request. Cards using this path say so.

A readable HTTP or JSON-RPC error (for example 401 for a bad key)
proves the endpoint is reachable and is reported as-is; only a blocked
or unreachable request moves to the next path. If a provider restricts
your API key by domain or IP, browser requests may be rejected even
though the same key works from your server — check the provider
dashboard, and use the control test to confirm the browser path itself
is healthy.

## Privacy

- Endpoint URLs are kept in page memory only: never stored (no
  localStorage, no cookies), never sent anywhere except to the
  endpoint itself. Requests carry no cookies or referrer
  (`credentials: "omit"`, `referrerPolicy: "no-referrer"`).
- Only `https://` endpoints are accepted, and URLs with an embedded
  username/password are rejected, so keys never travel unencrypted or
  hide in userinfo.
- URL fields are password-masked with a show/hide toggle, and marked
  so password managers do not offer to save your API key.
- Results and the copied summary show host and masked path only, so a
  screenshot does not leak your API key. Provider error messages are
  scrubbed of anything echoing your endpoint URL or key before they
  are displayed, and response bodies are size-capped.
- The page loads no external resources: no fonts, analytics, or
  trackers. The only network traffic is your JSON-RPC calls and the
  optional public control test.
- The provider itself still sees your API key and IP address, as with
  any RPC client. Use a key you can rotate, ideally restricted at the
  provider, and never paste a real key into an issue or screenshot.

## Project structure

```
index.html              Page markup
evm-private-rpc-latency-tester.html Single-file build (download and open)
src/styles.css          Styles
src/app.js              UI and fetch logic (probing, trials, rendering)
src/stats.js            Pure helpers: statistics, URL normalization/masking,
                        JSON-RPC parsing. No DOM, no network.
scripts/                Build script for the single-file version
tests/                  Node test suite for src/stats.js
```

Scripts are classic (non-module) on purpose so the page works from
`file://`, where browsers block ES module imports.

## Tests

Requires Node.js (test-only; the app itself needs nothing):

```sh
npm test
```

## License

[MIT](LICENSE)
