// Wire contract types.
// Derived from Fansist/MCP @ 9f4e095e554dc176600b4c7da35f007889d7c741
// MIT, Copyright (c) 2026 After Effects MCP contributors.
// See ../../docs/SBOM.md and core/LICENSE-THIRD-PARTY.md.
// v0.2 modifications (backward compatible): optional ack frame, optional
// idempotencyKey, replay marker. protocolVersion stays 1; a v1 peer that never
// sends `ack` is still fully supported, but its timeouts stay phase=UNKNOWN.
export class BridgeError extends Error {
    code;
    details;
    constructor(code, message, details) {
        super(message);
        this.code = code;
        this.details = details;
        this.name = 'BridgeError';
    }
}
//# sourceMappingURL=types.js.map