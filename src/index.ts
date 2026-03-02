import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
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

function loadApiKey(): string {
  try {
    return fs.readFileSync(API_KEY_PATH, "utf-8").trim();
  } catch (err) {
    throw new Error(
      `Failed to read Obsidian API key from ${API_KEY_PATH}. ` +
        `Make sure the Obsidian Local REST API plugin is installed and has generated a key. ` +
        `Error: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

const API_KEY = loadApiKey();

// ── HTTP Helper ────────────────────────────────────────────────────────────

interface RequestOptions {
  method: string;
  path: string;
  body?: string;
  contentType?: string;
  headers?: Record<string, string>;
  queryParams?: Record<string, string>;
}

async function obsidianRequest(opts: RequestOptions): Promise<{
  status: number;
  body: string;
  headers: Record<string, string>;
}> {
  let url = `${BASE_URL}${opts.path}`;

  if (opts.queryParams) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(opts.queryParams)) {
      if (v !== undefined && v !== "") params.append(k, v);
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${API_KEY}`,
    Accept: "application/json",
    ...opts.headers,
  };

  if (opts.contentType) {
    headers["Content-Type"] = opts.contentType;
  }

  const fetchOpts: RequestInit = {
    method: opts.method,
    headers,
  };

  if (opts.body !== undefined) {
    fetchOpts.body = opts.body;
  }

  const resp = await fetch(url, fetchOpts);
  const respBody = await resp.text();
  const respHeaders: Record<string, string> = {};
  resp.headers.forEach((v, k) => {
    respHeaders[k] = v;
  });

  return { status: resp.status, body: respBody, headers: respHeaders };
}

function ensureSuccess(
  resp: { status: number; body: string },
  toolName: string
): void {
  if (resp.status >= 400) {
    throw new Error(
      `${toolName} failed with HTTP ${resp.status}: ${resp.body}`
    );
  }
}

// ── MCP Server Setup ───────────────────────────────────────────────────────

const server = new McpServer({
  name: "obsidian",
  version: "1.0.0",
});

// ── Tool: list_files ───────────────────────────────────────────────────────

server.tool(
  "list_files",
  "List files in the Obsidian vault root or a subdirectory.",
  { path: z.string().optional().describe("Subdirectory path to list. Omit for vault root.") },
  async ({ path: dirPath }) => {
    const reqPath = dirPath ? `/vault/${encodeURIComponent(dirPath)}/` : "/vault/";
    const resp = await obsidianRequest({ method: "GET", path: reqPath });
    ensureSuccess(resp, "list_files");
    const data = JSON.parse(resp.body);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Tool: read_file ────────────────────────────────────────────────────────

server.tool(
  "read_file",
  "Read the content of a file in the vault by its path.",
  { filename: z.string().describe("Path to the file in the vault (e.g. 'folder/note.md').") },
  async ({ filename }) => {
    const resp = await obsidianRequest({
      method: "GET",
      path: `/vault/${encodeURIComponent(filename)}`,
      headers: { Accept: "text/markdown" },
    });
    ensureSuccess(resp, "read_file");
    return { content: [{ type: "text" as const, text: resp.body }] };
  }
);

// ── Tool: create_or_overwrite_file ─────────────────────────────────────────

server.tool(
  "create_or_overwrite_file",
  "Create a new file or completely overwrite an existing file in the vault.",
  {
    filename: z.string().describe("Path for the file (e.g. 'folder/note.md')."),
    content: z.string().describe("Full content to write to the file."),
  },
  async ({ filename, content }) => {
    const resp = await obsidianRequest({
      method: "PUT",
      path: `/vault/${encodeURIComponent(filename)}`,
      body: content,
      contentType: "text/markdown",
    });
    ensureSuccess(resp, "create_or_overwrite_file");
    return { content: [{ type: "text" as const, text: `File '${filename}' written successfully.` }] };
  }
);

// ── Tool: append_to_file ───────────────────────────────────────────────────

server.tool(
  "append_to_file",
  "Append content to an existing file (creates it if missing).",
  {
    filename: z.string().describe("Path to the file in the vault."),
    content: z.string().describe("Content to append."),
  },
  async ({ filename, content }) => {
    const resp = await obsidianRequest({
      method: "POST",
      path: `/vault/${encodeURIComponent(filename)}`,
      body: content,
      contentType: "text/markdown",
    });
    ensureSuccess(resp, "append_to_file");
    return { content: [{ type: "text" as const, text: `Content appended to '${filename}'.` }] };
  }
);

// ── Tool: patch_file ───────────────────────────────────────────────────────

server.tool(
  "patch_file",
  "Partially update a file using headings, blocks, or frontmatter as targets.",
  {
    filename: z.string().describe("Path to the file in the vault."),
    content: z.string().describe("Content to insert."),
    operation: z.enum(["append", "prepend", "replace"]).default("append").describe("Operation: append, prepend, or replace."),
    target_type: z.enum(["heading", "block", "frontmatter"]).describe("Target type to modify."),
    target: z.string().describe("Target identifier (heading text, block ID, or frontmatter field)."),
    target_delimiter: z.string().optional().describe("Delimiter for nested targets (default '::')."),
    trim_target_whitespace: z.boolean().optional().describe("Trim whitespace around target (default false)."),
    create_if_missing: z.boolean().optional().describe("Create target if it does not exist (frontmatter only)."),
  },
  async ({ filename, content, operation, target_type, target, target_delimiter, trim_target_whitespace, create_if_missing }) => {
    const headers: Record<string, string> = {
      Operation: operation,
      "Target-Type": target_type,
      Target: target,
    };
    if (target_delimiter !== undefined) headers["Target-Delimiter"] = target_delimiter;
    if (trim_target_whitespace !== undefined) headers["Trim-Target-Whitespace"] = String(trim_target_whitespace);
    if (create_if_missing !== undefined) headers["Create-Target-If-Missing"] = String(create_if_missing);

    const resp = await obsidianRequest({
      method: "PATCH",
      path: `/vault/${encodeURIComponent(filename)}`,
      body: content,
      contentType: "text/markdown",
      headers,
    });
    ensureSuccess(resp, "patch_file");
    return { content: [{ type: "text" as const, text: `File '${filename}' patched successfully.` }] };
  }
);

// ── Tool: delete_file ──────────────────────────────────────────────────────

server.tool(
  "delete_file",
  "Delete a file from the vault.",
  { filename: z.string().describe("Path to the file to delete.") },
  async ({ filename }) => {
    const resp = await obsidianRequest({
      method: "DELETE",
      path: `/vault/${encodeURIComponent(filename)}`,
    });
    ensureSuccess(resp, "delete_file");
    return { content: [{ type: "text" as const, text: `File '${filename}' deleted.` }] };
  }
);

// ── Tool: get_active_file ──────────────────────────────────────────────────

server.tool(
  "get_active_file",
  "Get the content of the file currently open in Obsidian.",
  {},
  async () => {
    const resp = await obsidianRequest({
      method: "GET",
      path: "/active/",
      headers: { Accept: "text/markdown" },
    });
    ensureSuccess(resp, "get_active_file");
    return { content: [{ type: "text" as const, text: resp.body }] };
  }
);

// ── Tool: append_to_active_file ────────────────────────────────────────────

server.tool(
  "append_to_active_file",
  "Append content to the currently active file in Obsidian.",
  { content: z.string().describe("Content to append.") },
  async ({ content }) => {
    const resp = await obsidianRequest({
      method: "POST",
      path: "/active/",
      body: content,
      contentType: "text/markdown",
    });
    ensureSuccess(resp, "append_to_active_file");
    return { content: [{ type: "text" as const, text: "Content appended to active file." }] };
  }
);

// ── Tool: overwrite_active_file ────────────────────────────────────────────

server.tool(
  "overwrite_active_file",
  "Overwrite the currently active file in Obsidian.",
  { content: z.string().describe("New content for the active file.") },
  async ({ content }) => {
    const resp = await obsidianRequest({
      method: "PUT",
      path: "/active/",
      body: content,
      contentType: "text/markdown",
    });
    ensureSuccess(resp, "overwrite_active_file");
    return { content: [{ type: "text" as const, text: "Active file overwritten." }] };
  }
);

// ── Tool: patch_active_file ────────────────────────────────────────────────

server.tool(
  "patch_active_file",
  "Partially update the currently active file using headings, blocks, or frontmatter.",
  {
    content: z.string().describe("Content to insert."),
    operation: z.enum(["append", "prepend", "replace"]).default("append").describe("Operation: append, prepend, or replace."),
    target_type: z.enum(["heading", "block", "frontmatter"]).describe("Target type."),
    target: z.string().describe("Target identifier."),
    target_delimiter: z.string().optional().describe("Delimiter for nested targets (default '::')."),
    trim_target_whitespace: z.boolean().optional().describe("Trim whitespace around target."),
    create_if_missing: z.boolean().optional().describe("Create target if missing (frontmatter only)."),
  },
  async ({ content, operation, target_type, target, target_delimiter, trim_target_whitespace, create_if_missing }) => {
    const headers: Record<string, string> = {
      Operation: operation,
      "Target-Type": target_type,
      Target: target,
    };
    if (target_delimiter !== undefined) headers["Target-Delimiter"] = target_delimiter;
    if (trim_target_whitespace !== undefined) headers["Trim-Target-Whitespace"] = String(trim_target_whitespace);
    if (create_if_missing !== undefined) headers["Create-Target-If-Missing"] = String(create_if_missing);

    const resp = await obsidianRequest({
      method: "PATCH",
      path: "/active/",
      body: content,
      contentType: "text/markdown",
      headers,
    });
    ensureSuccess(resp, "patch_active_file");
    return { content: [{ type: "text" as const, text: "Active file patched successfully." }] };
  }
);

// ── Tool: delete_active_file ───────────────────────────────────────────────

server.tool(
  "delete_active_file",
  "Delete the currently active file in Obsidian.",
  {},
  async () => {
    const resp = await obsidianRequest({
      method: "DELETE",
      path: "/active/",
    });
    ensureSuccess(resp, "delete_active_file");
    return { content: [{ type: "text" as const, text: "Active file deleted." }] };
  }
);

// ── Tool: get_periodic_note ────────────────────────────────────────────────

server.tool(
  "get_periodic_note",
  "Get the current periodic note (daily, weekly, monthly, quarterly, or yearly).",
  {
    period: z.enum(["daily", "weekly", "monthly", "quarterly", "yearly"]).describe("Period type."),
  },
  async ({ period }) => {
    const resp = await obsidianRequest({
      method: "GET",
      path: `/periodic/${period}/`,
      headers: { Accept: "text/markdown" },
    });
    ensureSuccess(resp, "get_periodic_note");
    return { content: [{ type: "text" as const, text: resp.body }] };
  }
);

// ── Tool: append_to_periodic_note ──────────────────────────────────────────

server.tool(
  "append_to_periodic_note",
  "Append content to the current periodic note.",
  {
    period: z.enum(["daily", "weekly", "monthly", "quarterly", "yearly"]).describe("Period type."),
    content: z.string().describe("Content to append."),
  },
  async ({ period, content }) => {
    const resp = await obsidianRequest({
      method: "POST",
      path: `/periodic/${period}/`,
      body: content,
      contentType: "text/markdown",
    });
    ensureSuccess(resp, "append_to_periodic_note");
    return { content: [{ type: "text" as const, text: `Content appended to ${period} note.` }] };
  }
);

// ── Tool: overwrite_periodic_note ──────────────────────────────────────────

server.tool(
  "overwrite_periodic_note",
  "Overwrite the current periodic note.",
  {
    period: z.enum(["daily", "weekly", "monthly", "quarterly", "yearly"]).describe("Period type."),
    content: z.string().describe("New content for the periodic note."),
  },
  async ({ period, content }) => {
    const resp = await obsidianRequest({
      method: "PUT",
      path: `/periodic/${period}/`,
      body: content,
      contentType: "text/markdown",
    });
    ensureSuccess(resp, "overwrite_periodic_note");
    return { content: [{ type: "text" as const, text: `${period} note overwritten.` }] };
  }
);

// ── Tool: search ───────────────────────────────────────────────────────────

server.tool(
  "search",
  "Full-text search across the vault. Returns matching files with surrounding context.",
  {
    query: z.string().describe("Search query string."),
    context_length: z.number().int().positive().optional().default(100).describe("Characters of context around each match (default 100)."),
  },
  async ({ query, context_length }) => {
    const resp = await obsidianRequest({
      method: "POST",
      path: "/search/simple/",
      queryParams: {
        query,
        contextLength: String(context_length),
      },
    });
    ensureSuccess(resp, "search");
    const data = JSON.parse(resp.body);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Tool: search_advanced ──────────────────────────────────────────────────

server.tool(
  "search_advanced",
  "Advanced search using Dataview DQL or JsonLogic queries.",
  {
    query: z.string().describe("The DQL query string or JsonLogic JSON."),
    content_type: z
      .enum([
        "application/vnd.olrapi.dataview.dql+txt",
        "application/vnd.olrapi.jsonlogic+json",
      ])
      .describe("Content type matching the query format."),
  },
  async ({ query, content_type }) => {
    const resp = await obsidianRequest({
      method: "POST",
      path: "/search/",
      body: query,
      contentType: content_type,
    });
    ensureSuccess(resp, "search_advanced");
    const data = JSON.parse(resp.body);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Tool: open_file ────────────────────────────────────────────────────────

server.tool(
  "open_file",
  "Open a file in the Obsidian UI.",
  {
    filename: z.string().describe("Path to the file to open."),
    new_leaf: z.boolean().optional().default(false).describe("Open in a new leaf/tab (default false)."),
  },
  async ({ filename, new_leaf }) => {
    const resp = await obsidianRequest({
      method: "POST",
      path: `/open/${encodeURIComponent(filename)}`,
      queryParams: new_leaf ? { newLeaf: "true" } : {},
    });
    ensureSuccess(resp, "open_file");
    return { content: [{ type: "text" as const, text: `Opened '${filename}' in Obsidian.` }] };
  }
);

// ── Tool: list_commands ────────────────────────────────────────────────────

server.tool(
  "list_commands",
  "List all available Obsidian commands with their IDs and names.",
  {},
  async () => {
    const resp = await obsidianRequest({ method: "GET", path: "/commands/" });
    ensureSuccess(resp, "list_commands");
    const data = JSON.parse(resp.body);
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
  }
);

// ── Tool: execute_command ──────────────────────────────────────────────────

server.tool(
  "execute_command",
  "Execute an Obsidian command by its command ID.",
  {
    commandId: z.string().describe("The command ID to execute (use list_commands to find IDs)."),
  },
  async ({ commandId }) => {
    const resp = await obsidianRequest({
      method: "POST",
      path: `/commands/${encodeURIComponent(commandId)}/`,
    });
    ensureSuccess(resp, "execute_command");
    return { content: [{ type: "text" as const, text: `Command '${commandId}' executed.` }] };
  }
);

// ── Start Server ───────────────────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Obsidian MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
