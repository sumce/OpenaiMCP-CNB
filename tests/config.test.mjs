import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const root = new URL("../", import.meta.url);
const sources = ["src/index.mjs", "src/auth.mjs", "src/cnb.mjs"];
const read = path => readFile(new URL(path, root), "utf8");
const flagsOf = config => /compatibilityFlags:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? "";

test('fetch_redirect_error is declared while any source uses redirect: "error"', async () => {
  const files = await Promise.all(sources.map(read));
  const config = await read("cloudflare.config.ts");
  const flags = flagsOf(config);
  assert.match(flags, /nodejs_compat/, "nodejs_compat is required by src/index.mjs");
  if (files.some(code => /redirect:\s*["']error["']/.test(code))) {
    assert.match(flags, /fetch_redirect_error/,
      'cloudflare.config.ts must declare "fetch_redirect_error" while src/ uses redirect: "error"; workerd otherwise rejects every outbound fetch during option validation');
  }
});

test("the development token binding stays inside the development branch", async () => {
  const config = await read("cloudflare.config.ts");
  const at = config.indexOf("MCP_DEV_TOKEN");
  assert.ok(at > -1, "expected an MCP_DEV_TOKEN binding");
  const before = config.slice(0, at);
  assert.ok(before.lastIndexOf('mode === "development"') > before.lastIndexOf("bindings.secret()"),
    "MCP_DEV_TOKEN must remain inside the mode === \"development\" branch so it never reaches a production build");
});
