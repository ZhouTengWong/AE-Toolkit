# Security Policy

Report vulnerabilities privately to the repository owner before public disclosure.

The connector intentionally binds to loopback, authenticates every WebSocket upgrade, disables raw ExtendScript by default, and validates MCP inputs. Do not expose its bridge port to a network. Do not enable `MCP_AE_ALLOW_RAW_SCRIPT` for untrusted MCP clients. Rotate the token by deleting `~/.after-effects-mcp/config.json` while the MCP server is stopped.
