# Coding agents

`codeatlas mcp` lets a coding agent ask a map while it works. One call answers what would take the agent many searches: what a part does, who calls it, which rules it must keep, which tests and flows a change reaches. It speaks the [Model Context Protocol](https://modelcontextprotocol.io) (MCP), which most coding agents can use.

It needs a map (`*.atlas.json`) and runs on your machine. It only reads: it never changes your code or the map, and it sends nothing anywhere itself. What the agent reads goes to the agent's model, as your code does.

## Set it up

1. Add the `mcp` package to your install of CodeAtlas. With uv, run the install line from the [README](../README.md) again with `--with "mcp>=2,<3"` after `uv tool install`. With pipx, run `pipx inject codeatlas "mcp>=2,<3"`.
2. Tell the agent about it, in the project's folder. For Claude Code:

   ```
   claude mcp add --scope project codeatlas -- codeatlas mcp my.atlas.json
   ```

   This writes `.mcp.json`. Commit it, and everyone who works on the project gets it. Claude Code asks once whether to allow it. For another agent, write the same thing in its own settings:

   ```json
   { "mcpServers": { "codeatlas": { "command": "codeatlas", "args": ["mcp", "my.atlas.json"] } } }
   ```

3. Ask the agent something the map knows: *"What breaks if I change the cart service?"*

Without a file name, `codeatlas mcp` uses the one map it finds in the folder it starts in, up to three folders down.

## What the agent can call

| Tool | Answers |
|---|---|
| `atlas_overview` | What this codebase is: its main parts, its data and its flows. |
| `atlas_part` | Everything about one part: how and why it works, rules to keep, risks, what uses it, what it uses, its tests. |
| `atlas_impact` | What a change to these files reaches: callers, flows, tests, rules. With `when="down"`, what stops when they do. |
| `atlas_changes` | What this branch touches and what that reaches. An agent can call it before it says a change is done. |
| `atlas_flow` | One flow step by step, such as how an order is placed. |
| `atlas_ask` | A plain question, the same ones as [`codeatlas ask`](team.md#commands) and Find in the viewer. |

A part can be named by its path, its name or a few words. Answers carry paths, so the agent can open the files.

To have the agent use it without being told, add a line to the project's instructions (`CLAUDE.md`, `AGENTS.md`): "Before you change a part, call `atlas_impact` with the files you will edit."

## When the code moves on

A map is only as new as its last run. In a checkout of the repository the map was made from, every answer says when code on the map has changed since, and how much. A commit that touches nothing on the map does not count. For a source somewhere else, `--root ID=PATH` says where it is. When the map file is written again, the next answer uses it: there is nothing to restart.

[Add a tool of your own](extending.md#a-tool-for-coding-agents).
