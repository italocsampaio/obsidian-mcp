import * as fs from "fs";
import * as path from "path";

// Disable TLS verification for self-signed certificate
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

// ── Configuration ──────────────────────────────────────────────────────────

const BASE_URL = "https://127.0.0.1:27124";
const API_KEY_PATH = path.join(
  process.env.HOME || process.env.USERPROFILE || "~",
  ".obsidian",
  "api_key"
);

const API_KEY = fs.readFileSync(API_KEY_PATH, "utf-8").trim();

// ── HTTP Helper ────────────────────────────────────────────────────────────

async function request(
  method: string,
  urlPath: string,
  opts: {
    body?: string;
    contentType?: string;
    headers?: Record<string, string>;
    queryParams?: Record<string, string>;
    accept?: string;
  } = {}
): Promise<{ status: number; body: string }> {
  let url = `${BASE_URL}${urlPath}`;

  if (opts.queryParams) {
    const params = new URLSearchParams(opts.queryParams);
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${API_KEY}`,
    Accept: opts.accept || "application/json",
    ...opts.headers,
  };

  if (opts.contentType) {
    headers["Content-Type"] = opts.contentType;
  }

  const fetchOpts: RequestInit = {
    method,
    headers,
  };

  if (opts.body !== undefined) {
    fetchOpts.body = opts.body;
  }

  const resp = await fetch(url, fetchOpts);
  const respBody = await resp.text();
  return { status: resp.status, body: respBody };
}

// ── Test Runner ────────────────────────────────────────────────────────────

interface TestResult {
  name: string;
  passed: boolean;
  message: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push({ name, passed: true, message: "OK" });
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    results.push({ name, passed: false, message });
    console.log(`  ❌ FAIL: ${name} — ${message}`);
  }
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

// ── Tests ──────────────────────────────────────────────────────────────────

async function main() {
  console.log("\n🔧 Obsidian MCP — Integration Test Suite\n");

  // 1. Health check
  await runTest("1. Health check — GET / returns 200", async () => {
    const resp = await request("GET", "/");
    assert(resp.status === 200, `Expected 200, got ${resp.status}: ${resp.body}`);
    const data = JSON.parse(resp.body);
    assert(data.authenticated !== undefined, "Response should contain 'authenticated' field");
  });

  // 2. List files
  await runTest("2. List files — returns array of files", async () => {
    const resp = await request("GET", "/vault/");
    assert(resp.status === 200, `Expected 200, got ${resp.status}`);
    const data = JSON.parse(resp.body);
    assert(data.files && Array.isArray(data.files), "Expected { files: [...] }");
    assert(data.files.length > 0, "Vault should have at least one file");
    assert(
      data.files.every((f: unknown) => typeof f === "string"),
      "All entries should be strings"
    );
  });

  // 3. Write a file
  const testPath = "mcp-test/test-note.md";
  const testContent = "# MCP Test\nThis file was created by the MCP integration test.";

  await runTest("3. Write file — create mcp-test/test-note.md", async () => {
    const resp = await request("PUT", `/vault/${encodeURIComponent(testPath)}`, {
      body: testContent,
      contentType: "text/markdown",
    });
    assert(resp.status >= 200 && resp.status < 300, `Expected 2xx, got ${resp.status}: ${resp.body}`);
  });

  // 4. Read it back
  await runTest("4. Read file — content matches what was written", async () => {
    const resp = await request("GET", `/vault/${encodeURIComponent(testPath)}`, {
      accept: "text/markdown",
    });
    assert(resp.status === 200, `Expected 200, got ${resp.status}`);
    assert(
      resp.body.trim() === testContent.trim(),
      `Content mismatch.\nExpected: ${testContent}\nGot: ${resp.body}`
    );
  });

  // 5. Append to it
  const appendContent = "\n\n## Appended Section\nAppended content.";

  await runTest("5. Append to file — adds content", async () => {
    const resp = await request("POST", `/vault/${encodeURIComponent(testPath)}`, {
      body: appendContent,
      contentType: "text/markdown",
    });
    assert(resp.status >= 200 && resp.status < 300, `Expected 2xx, got ${resp.status}: ${resp.body}`);
  });

  // 6. Read and verify append
  await runTest("6. Verify append — file contains both sections", async () => {
    const resp = await request("GET", `/vault/${encodeURIComponent(testPath)}`, {
      accept: "text/markdown",
    });
    assert(resp.status === 200, `Expected 200, got ${resp.status}`);
    assert(resp.body.includes("# MCP Test"), "Should contain original heading");
    assert(resp.body.includes("## Appended Section"), "Should contain appended heading");
    assert(resp.body.includes("Appended content."), "Should contain appended text");
  });

  // 7. Search
  await runTest("7. Search — finds mcp-test/test-note.md", async () => {
    const resp = await request("POST", "/search/simple/", {
      queryParams: { query: "MCP Test", contextLength: "100" },
    });
    assert(resp.status === 200, `Expected 200, got ${resp.status}: ${resp.body}`);
    const data = JSON.parse(resp.body);
    assert(Array.isArray(data), "Expected array of results");
    const found = data.some(
      (r: { filename: string }) => r.filename === testPath
    );
    assert(found, `Expected '${testPath}' in search results: ${JSON.stringify(data.map((r: { filename: string }) => r.filename))}`);
  });

  // 8. List commands
  await runTest("8. List commands — returns non-empty array", async () => {
    const resp = await request("GET", "/commands/");
    assert(resp.status === 200, `Expected 200, got ${resp.status}`);
    const data = JSON.parse(resp.body);
    assert(data.commands && Array.isArray(data.commands), "Expected { commands: [...] }");
    assert(data.commands.length > 0, "Should have at least one command");
  });

  // 9. Open file
  await runTest("9. Open file — no error", async () => {
    const resp = await request("POST", `/open/${encodeURIComponent(testPath)}`);
    assert(resp.status >= 200 && resp.status < 300, `Expected 2xx, got ${resp.status}: ${resp.body}`);
  });

  // 10. Delete file
  await runTest("10. Delete file — success", async () => {
    const resp = await request("DELETE", `/vault/${encodeURIComponent(testPath)}`);
    assert(resp.status >= 200 && resp.status < 300, `Expected 2xx, got ${resp.status}: ${resp.body}`);
  });

  // 11. Verify deletion
  await runTest("11. Verify deletion — 404 on read", async () => {
    const resp = await request("GET", `/vault/${encodeURIComponent(testPath)}`, {
      accept: "text/markdown",
    });
    assert(resp.status === 404, `Expected 404, got ${resp.status}: ${resp.body}`);
  });

  // ── Summary ────────────────────────────────────────────────────────────

  console.log("\n── Summary ──────────────────────────────────────────");
  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`  Total: ${results.length}  |  Passed: ${passed}  |  Failed: ${failed}`);

  if (failed > 0) {
    console.log("\n  Failed tests:");
    results
      .filter((r) => !r.passed)
      .forEach((r) => console.log(`    - ${r.name}: ${r.message}`));
    console.log("");
    process.exit(1);
  } else {
    console.log("\n  All tests passed! 🎉\n");
    process.exit(0);
  }
}

main().catch((err) => {
  console.error("Test suite failed to run:", err);
  process.exit(1);
});
