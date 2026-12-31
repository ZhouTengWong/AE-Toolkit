# Retained stdio sessions across a natural After Effects restart

The live bridge is owned by one attested AE process, not by a Codex or WorkBuddy session. In shared mode a client that has already connected now retains its **stdio transport** when that owner exits. The proxy never launches AE, starts a replacement daemon, changes the shared configuration, or switches to standalone/headless mode.

- A request already passed to the old daemon but not acknowledged by a genuine RPC response returns `AE_DAEMON_DISCONNECTED`, `executed:null`, `outcomeUnknown:true`, `retryable:false`. Do not infer that an edit did or did not happen.
- A request received while the daemon is absent or the new handshake is incomplete returns `AE_DAEMON_UNAVAILABLE`, `executed:false`, `outcomeUnknown:false`. No old request, read or write, is queued or replayed.
- The proxy lazily retries only an authenticated replacement connection with bounded backoff. It sends a new internal MCP initialize/initialized handshake, checks the negotiated protocol and capabilities, and preserves the outer client's existing transport. Authentication/policy or negotiation failure fails closed; use a matching connector build.
- After reconnection, call `ae_status` then explicitly call `ae_do` with exactly one real `project.info` operation. Until that successful read-back, host operations are blocked with `AE_PROJECT_REFRESH_REQUIRED`. A dry run or a batch mixing project.info with an edit cannot unlock the gate. Resolve new composition/layer IDs before issuing changes and verify the state of uncertain earlier edits.
- Stdin EOF or client termination closes the proxy and stops reconnect attempts, without stopping the independently owned AE bridge.

This does not claim that a request interrupted by a crash is reversible, or that a different registry/policy version is compatible. The integration regression uses two real, isolated shared daemon processes, independent named-pipe authentication and a simulated CEP host; a live AE natural restart remains a separate field acceptance check.
