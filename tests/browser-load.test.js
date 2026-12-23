"use strict";
/*
 * Regression test: load src/stats.js and src/app.js back to back in
 * one shared global scope, the way a browser loads classic scripts.
 * Helper names in stats.js must not leak into the global scope, or
 * app.js destructuring them throws "Identifier ... has already been
 * declared" and the whole page script dies (no endpoint rows, dead
 * buttons). A minimal DOM stub is enough for app.js top-level code.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function stubElement() {
  const el = {
    children: [],
    style: {},
    dataset: {},
    className: "",
    textContent: "",
    innerHTML: "",
    value: "",
    hidden: false,
    disabled: false,
    append(...kids) { el.children.push(...kids); },
    appendChild(kid) { el.children.push(kid); return kid; },
    remove() {},
    after() {},
    focus() {},
    select() {},
    setAttribute() {},
    addEventListener() {},
    querySelector() { return stubElement(); },
    querySelectorAll() { return []; },
  };
  return el;
}

test("stats.js + app.js load together in one browser-like global scope", () => {
  const byId = new Map();
  const context = {
    console,
    setTimeout,
    clearTimeout,
    performance,
    URL,
    AbortController,
    TextDecoder,
    fetch: async () => { throw new Error("no network in tests"); },
    document: {
      getElementById(id) {
        if (!byId.has(id)) byId.set(id, stubElement());
        return byId.get(id);
      },
      createElement() { return stubElement(); },
      body: stubElement(),
      execCommand() {},
    },
    navigator: {},
  };
  context.window = context;
  vm.createContext(context);

  const root = path.join(__dirname, "..");
  const stats = fs.readFileSync(path.join(root, "src/stats.js"), "utf8");
  const app = fs.readFileSync(path.join(root, "src/app.js"), "utf8");

  vm.runInContext(stats, context, { filename: "src/stats.js" });
  assert.ok(context.window.RPCStats, "window.RPCStats is exposed");
  assert.equal(context.summarize, undefined, "helper names do not leak globally");

  // Throws SyntaxError if app.js redeclares a leaked helper name.
  vm.runInContext(app, context, { filename: "src/app.js" });

  const list = byId.get("endpoint-list");
  assert.equal(list.children.length, 3, "three endpoint rows are created on load");
});
