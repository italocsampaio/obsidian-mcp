# Obsidian MCP Server

An MCP (Model Context Protocol) server that connects Claude to your Obsidian vault via the [Local REST API](https://github.com/coddingtonbear/obsidian-local-rest-api) plugin.

## Prerequisites

- **Node.js** >= 18
- **Obsidian** with the [Local REST API](https://github.com/coddingtonbear/obsidian-local-rest-api) plugin installed and enabled
- API key file at `~/.obsidian/api_key`

## Setup

```bash
npm install
npm run build
```

## Usage with Claude Desktop

Add this to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "obsidian": {
      "command": "node",
      "args": ["/path/to/obsidian-mcp/dist/index.js"]
    }
  }
}
```

## Usage with Claude Code

Add this to your `~/.claude/settings.json`:

```json
{
  "mcpServers": {
    "obsidian": {
      "command": "node",
      "args": ["/path/to/obsidian-mcp/dist/index.js"]
    }
  }
}
```

## Available Tools

| Tool | Description |
|------|-------------|
| `list_files` | List files in vault root or subdirectory |
| `read_file` | Read a file's content |
| `create_or_overwrite_file` | Create or overwrite a file |
| `append_to_file` | Append content to a file |
| `patch_file` | Partially update a file by heading/block/frontmatter |
| `delete_file` | Delete a file |
| `get_active_file` | Get the currently open file |
| `append_to_active_file` | Append to the active file |
| `overwrite_active_file` | Overwrite the active file |
| `patch_active_file` | Patch the active file |
| `delete_active_file` | Delete the active file |
| `get_periodic_note` | Get a periodic note (daily/weekly/monthly/quarterly/yearly) |
| `append_to_periodic_note` | Append to a periodic note |
| `overwrite_periodic_note` | Overwrite a periodic note |
| `search` | Full-text search across the vault |
| `search_advanced` | Search with Dataview DQL or JsonLogic |
| `open_file` | Open a file in Obsidian's UI |
| `list_commands` | List all Obsidian commands |
| `execute_command` | Execute an Obsidian command by ID |

## Testing

Run the integration test suite against a live Obsidian instance:

```bash
npm test
```

Obsidian must be running with the Local REST API plugin active.

## Scripts

- `npm run build` — Compile TypeScript
- `npm start` — Run the compiled MCP server
- `npm run dev` — Run directly with ts-node
- `npm test` — Run integration tests
