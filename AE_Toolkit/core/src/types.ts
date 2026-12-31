// Wire contract types.
// Derived from Fansist/MCP @ 9f4e095e554dc176600b4c7da35f007889d7c741
// MIT, Copyright (c) 2026 After Effects MCP contributors.
// See ../../docs/SBOM.md and core/LICENSE-THIRD-PARTY.md.
// v0.2 modifications (backward compatible): optional ack frame, optional
// idempotencyKey, replay marker. protocolVersion stays 1; a v1 peer that never
// sends `ack` is still fully supported, but its timeouts stay phase=UNKNOWN.

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface ProjectContext {
  path: string | null;
  /** Identity assigned by the AE host. Older hosts expose only the path. */
  token?: string;
}

export interface BridgeCommand {
  id: string;
  type: 'command';
  operation: string;
  args: Record<string, JsonValue>;
  timeoutMs: number;
  /** Local wall-clock deadline; old peers ignore it. Prevents late queue pickup. */
  deadlineAt?: number;
  /** v0.2: present for mutating operations. The AE host caches the last N
   *  results so a retry after a timeout cannot apply the same edit twice. */
  idempotencyKey?: string;
  expectedProject?: ProjectContext;
}

export interface BridgeAck {
  id: string;
  type: 'ack';
  phase: 'PICKED_UP';
  at?: string;
}

export interface BridgeResponse {
  id: string;
  type: 'response';
  ok: boolean;
  result?: JsonValue;
  error?: { code: string; message: string; details?: JsonValue };
  projectContext?: ProjectContext;
  /** v0.2: true when the AE host replayed a cached idempotent result. */
  idempotentReplay?: boolean;
}

export interface BridgeHello {
  type: 'hello';
  protocolVersion: 1;
  app: {
    name: string; version: string; build?: string; buildName?: string; buildNumber?: number; installPath?: string;
    features?: {
      compId?: number | null; layerId: boolean | null; framePreview: boolean | null;
      renderers: string[] | null; motionRig: boolean | null; propertyBake: boolean | null;
    };
  };
  extensionVersion: string;
  /** Attested by the AE-owned hidden CEP launcher; stable across panel reload. */
  aeIdentity?: { pid: number; started: string };
  /** v0.2 peers advertise 'ack' and 'idempotency'. Optional strings only. */
  capabilities: string[];
}

export interface ConnectionInfo {
  connected: boolean;
  connectedAt?: string;
  afterEffects?: BridgeHello['app'];
  extensionVersion?: string;
  capabilities: string[];
  /** v0.2: what the connected AE-side panel supports. */
  wireFeatures?: { ack: boolean; idempotency: boolean };
  ownership?: { state: 'waiting'; port: number };
  aeLifecycle?: { pid: number; started: string; verified: boolean };
  work?: { state: 'offline' | 'idle' | 'busy' | 'outcomeUnknown'; pending: number; pickedUp: number; oldestPendingMs: number | null; uncertainRecent: number; heavyBlocked: boolean };
  heartbeat: { mode: 'offline' | 'websocket' | 'application'; lastPongAt: string | null; lastAckAt: string | null; lastDisconnect: { code: number | null; reason: string; at: string } | null };
}

export interface BridgeStats {
  completed: number;
  failed: number;
  timedOut: number;
  replayed: number;
  p50Ms: number | null;
  p95Ms: number | null;
  last: Array<{ operation: string; durationMs: number; ok: boolean; phase?: string }>;
}

export class BridgeError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: JsonValue,
  ) {
    super(message);
    this.name = 'BridgeError';
  }
}
