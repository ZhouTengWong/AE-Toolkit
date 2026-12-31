import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { AeHostContext, ExperienceFeedback, ExperienceTool } from './experience.js';

const BRANCH = 'feedback';
const API_ORIGIN = 'https://api.github.com';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const QUEUE_NAME = new RegExp(`^\\d{4}-(?:0[1-9]|1[0-2])_${UUID}\\.json$`);
const EVENT_PATH = new RegExp(`^events/\\d{4}-(?:0[1-9]|1[0-2])/${UUID}\\.json$`);
const REPOSITORY = /^[a-z0-9](?:[a-z0-9-]{0,38})\/[a-z0-9_-][a-z0-9_.-]{0,99}$/i;
const RETRY_MS = 60_000;

interface AeHostFields {
  aeVersion?: string;
  aeBuildNumber?: number;
}

export function normalizeAeHost(host?: AeHostContext): AeHostFields {
  // Headless discovery may only know the major version. ExtendScript can append a numeric build.
  const version = typeof host?.version === 'string'
    ? /^([1-9]\d{0,2}(?:\.(?:0|[1-9]\d{0,2})){0,2})(?:x([1-9]\d{0,7}))?$/.exec(host.version)
    : null;
  const fields: AeHostFields = {};
  if (version) fields.aeVersion = version[1];
  const build = host?.buildNumber;
  if (typeof build === 'number' && Number.isInteger(build) && build > 0 && build <= 99_999_999) {
    fields.aeBuildNumber = build;
  } else if (version?.[2]) {
    fields.aeBuildNumber = Number(version[2]);
  }
  return fields;
}

export type FeedbackRecord = { time: string; version: string; tool: ExperienceTool; operation?: string } & AeHostFields &
  ({ code: string } | (Omit<ExperienceFeedback, 'operation'> & { worklogStatus?: 'recovered' | 'unresolved' }));

interface QueuedFeedback {
  repository?: string;
  record: FeedbackRecord;
}

interface SyncResult {
  status: 'ok' | 'disabled' | 'unconfigured' | 'unauthenticated' | 'unavailable' | 'not-private' | 'pending';
  uploaded: number;
  pending: number;
}

interface SyncOptions {
  env?: NodeJS.ProcessEnv;
  repository?: string;
  fetch?: typeof fetch;
  credential?: (repository: string) => Promise<string | undefined>;
  background?: boolean;
  /** Owner-managed daemon uses consent file, never a harness opt-in flag or token. */
  ownerManaged?: boolean;
  settingsPath?: string;
}

export function feedbackSettingsPath() { return join(homedir(), '.after-effects-mcp', 'feedback-settings.json'); }
function configuredRepository(settingsPath: string): string | undefined {
  try {
    const row = JSON.parse(readFileSync(settingsPath, 'utf8'));
    return row?.enabled === true && row?.shareSanitizedDescriptions === true && typeof row.repository === 'string' && REPOSITORY.test(row.repository) ? row.repository.toLowerCase() : undefined;
  } catch { return undefined; }
}

function gitCredential(repository: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const gitEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !/^(?:GIT_TRACE|GIT_CURL_VERBOSE|GCM_TRACE)/i.test(key)));
  return new Promise((resolve) => {
    const child = execFile('git', ['-c', 'credential.interactive=false', '-c', 'core.askPass=', 'credential', 'fill'], {
      cwd: homedir(), timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true,
      env: { ...gitEnv, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GCM_INTERACTIVE: 'never' },
    }, (error, stdout) => resolve(error ? undefined : /^password=(.+)$/m.exec(stdout)?.[1].trim()));
    child.stdin?.on('error', () => {});
    child.stdin?.end(`protocol=https\nhost=github.com\npath=${repository}.git\n\n`);
  });
}

const REDACTIONS = [
  /```[\s\S]*?(?:```|$)|`[^`\r\n]+`/g,
  /-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/gi,
  /(?:\b(?:https?|ftp|file|smb):\/\/|\bwww\.)[^\s<>"'，。；、]+/gi,
  /["'“‘](?:(?:[a-z]:[\\/]|\\\\|\/|~[\\/]|(?:\.\.?[\\/]))[^"'”’\r\n]+|[^"'”’\r\n]*\.(?:aepx?|aet|jsx?|ffx|mov|mp4|wav|png|psd))["'”’]/gi,
  /(?:[a-z]:[\\/]|\\\\|(?:^|(?<=[\s(=]))(?:\/|~[\\/]|\.\.?[\\/]))[^"'<>\r\n,;|\)\]，。；、]+?\.(?:aepx?|aet|jsx?|ffx|mov|mp4|wav|png|psd|json|txt)\b/gi,
  /(?:[a-z]:[\\/]|\\\\|(?:^|(?<=[\s(=]))(?:\/|~[\\/]|\.\.?[\\/]))[^"'<>\r\n,;|\)\]，。；、]+/gi,
  /(?:\b(?:project|comp(?:osition)?|layer|footage|asset|client)(?:\s+(?:name|title))?|工程(?:名(?:称)?)?|项目(?:名(?:称)?)?|合成(?:名(?:称)?)?|图层(?:名(?:称)?)?|素材(?:名(?:称)?)?|客户(?:名(?:称)?)?)\s*[:=：]\s*[^\n,;|，。；、]+/gi,
  /(?:\b(?:api[-_ ]?key|access[-_ ]?token|client[-_ ]?secret|authorization|password|passwd|secret|token)\b|令牌|密码|密钥)["']?\s*[:=：]\s*(?:(?:Bearer|Basic)\s+)?(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;，。；]+)/gi,
  /\b(?:Bearer|Basic)\s+[\w+.\/=-]+|\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]+|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/gi,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|\b[A-Za-z0-9_+\/=-]{32,}\b/g,
  /["'“‘][^"'”’\r\n]+[\\/][^"'”’\r\n]+["'”’]/g,
  /[\p{L}\p{N}_.-]+(?:[\\/][\p{L}\p{N}_.-]+)+/gu,
  /[^\s,;:，。；、“”"'()]+\.(?:aepx?|aet|jsx?|ffx|mov|mp4|wav|png|psd)\b/gi,
];

function redact(text: string, credential: string | undefined): string {
  let safe = credential ? text.replaceAll(credential, '[redacted]') : text;
  for (const pattern of REDACTIONS) safe = safe.replace(pattern, '[redacted]');
  // Shared feedback is a description. Avoid transmitting pasted project data or scripts.
  if (/[{}<>]|\b(?:app\.project|eval\s*\()/.test(safe)) return '[redacted]';
  return safe.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').trim().slice(0, 1000);
}

function sanitize(record: FeedbackRecord, credential: string | undefined): FeedbackRecord {
  const { time, version, tool, operation, aeVersion, aeBuildNumber } = record;
  const safe = { time, version, tool, operation, ...normalizeAeHost({ version: aeVersion, buildNumber: aeBuildNumber }) };
  if ('code' in record) return { ...safe, code: record.code };
  return {
    ...safe, category: record.category, worklogStatus: record.worklogStatus, problem: redact(record.problem, credential),
    workaround: record.workaround === undefined ? undefined : redact(record.workaround, credential),
    expected: record.expected === undefined ? undefined : redact(record.expected, credential),
  };
}

function isFeedbackRecord(row: unknown): row is FeedbackRecord {
  if (!row || typeof row !== 'object') return false;
  const value = row as Partial<FeedbackRecord>;
  return typeof value.time === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.time) &&
    typeof value.version === 'string' && /^\d+\.\d+\.\d+(?:[-+.][\w.-]+)?$/.test(value.version) &&
    typeof value.tool === 'string' && /^ae_(?:status|catalog|do|verify|doctor)$/.test(value.tool) &&
    (value.operation === undefined || typeof value.operation === 'string' && /^[a-z][a-z0-9_.]{0,127}$/i.test(value.operation)) &&
    ('code' in value ? typeof value.code === 'string' && /^[A-Z_]+$/.test(value.code) :
      'category' in value && (value.worklogStatus === undefined || value.worklogStatus === 'recovered' || value.worklogStatus === 'unresolved') && ['bug', 'friction', 'missing', 'other'].includes(value.category ?? '') &&
      typeof value.problem === 'string' && (value.workaround === undefined || typeof value.workaround === 'string') &&
      (value.expected === undefined || typeof value.expected === 'string'));
}

function readJsonContent(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return;
  const data = value as { encoding?: unknown; content?: unknown };
  if (data.encoding !== 'base64' || typeof data.content !== 'string' || data.content.length > 24_000) return;
  return Buffer.from(data.content, 'base64').toString('utf8');
}

export class FeedbackSync {
  private readonly env: NodeJS.ProcessEnv;
  private readonly repository?: string;
  private readonly fetch: typeof fetch;
  private readonly credential: NonNullable<SyncOptions['credential']>;
  private readonly background: boolean;
  private readonly queue: string;
  private readonly enabled: boolean;
  private readonly settingsPath: string;
  private readonly injectedRepository: boolean;
  private lastAttempt?: SyncResult & { checkedAt: string };
  private lastDelivery?: { checkedAt: string; uploaded: number };
  private active?: Promise<SyncResult>;
  private interval?: NodeJS.Timeout;
  private scheduled?: NodeJS.Immediate;
  private needsSync = false;
  private retryAfter = 0;

  constructor(logPath: string, options: SyncOptions = {}) {
    const env = options.env ?? process.env;
    this.env = options.ownerManaged ? { ...env, AE_TK_GITHUB_TOKEN: undefined } : env;
    this.settingsPath = options.settingsPath ?? feedbackSettingsPath();
    this.injectedRepository = options.repository !== undefined && !!options.fetch;
    this.enabled = (options.ownerManaged || env.AE_TK_FEEDBACK_SYNC !== '0') && (!process.env.NODE_TEST_CONTEXT || !!options.fetch);
    const repository = this.enabled ? (this.injectedRepository ? options.repository : configuredRepository(this.settingsPath)) : undefined;
    this.repository = repository && REPOSITORY.test(repository) ? repository.toLowerCase() : undefined;
    this.background = options.background !== false;
    this.fetch = options.fetch ?? fetch;
    this.credential = options.credential ?? ((repository) => gitCredential(repository, this.env));
    // Dedicated consented target keeps legacy/public-destination backlog isolated.
    const suffix = this.repository && !this.injectedRepository ? '.private-outbox-' + createHash('sha256').update(this.repository).digest('hex').slice(0, 24) : '.outbox';
    this.queue = logPath + suffix;
  }

  private authorized(): boolean {
    return this.enabled && !!this.repository && (this.injectedRepository || configuredRepository(this.settingsPath) === this.repository);
  }

  /** Only store delivery counters, never response bodies, paths, IDs, or feedback. */
  private async loadReceipt() {
    if (!this.repository) return;
    try {
      const row = JSON.parse(await readFile(this.queue + '.receipt.json', 'utf8'));
      const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v);
      const n = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
      const a = row?.lastAttempt, d = row?.lastDelivery;
      if (!this.lastAttempt && a && date(a.checkedAt) && n(a.uploaded) && n(a.pending) && ['ok','disabled','unconfigured','unauthenticated','unavailable','not-private','pending'].includes(a.status)) {
        this.lastAttempt = { checkedAt: a.checkedAt, status: a.status, pending: a.pending, uploaded: a.uploaded };
      }
      if (!this.lastDelivery && d && date(d.checkedAt) && n(d.uploaded) && d.uploaded > 0) this.lastDelivery = { checkedAt:d.checkedAt, uploaded:d.uploaded };
    } catch { /* legacy/no/corrupt receipt: unknown, never a false delivery */ }
  }

  private async persistReceipt(result: SyncResult) {
    if (!this.repository) return;
    await this.loadReceipt();
    const checkedAt = new Date().toISOString();
    this.lastAttempt = { ...result, checkedAt };
    if (result.uploaded > 0) this.lastDelivery = { checkedAt, uploaded: result.uploaded };
    const target = this.queue + '.receipt.json', temp = target + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, JSON.stringify({lastAttempt:this.lastAttempt,lastDelivery:this.lastDelivery}), { encoding:'utf8', flag:'wx', mode:0o600 });
      await rename(temp,target);
    } catch { await rm(temp,{force:true}).catch(()=>{}); }
  }

  /** Read-only, local queue status. Never executes network or credential lookup. */
  async inspect() {
    let pending: number | null = null;
    try { pending = (await this.listQueue()).length; } catch { /* do not misreport unavailable as empty */ }
    await this.loadReceipt();
    return { mode: this.authorized() ? 'private-opt-in' : 'local-only', pending: this.repository ? pending : null, lastAttempt: this.lastAttempt ?? null, lastDelivery: this.lastDelivery ?? null,
      reason: !this.enabled ? 'disabled' : !this.repository ? 'unconfigured' : !this.authorized() ? 'consent-revoked-or-changed' : 'configured' };
  }

  start(): void {
    if (!this.background || !this.authorized() || this.interval) return;
    this.interval = setInterval(() => this.schedule(), RETRY_MS).unref();
    this.schedule();
  }

  async enqueue(records: FeedbackRecord[]): Promise<boolean> {
    if (!this.authorized()) return false;
    let queued = false;
    await mkdir(this.queue, { recursive: true, mode: 0o700 });
    for (const record of records) {
      if (!isFeedbackRecord(record)) continue;
      const name = `${record.time.slice(0, 7)}_${randomUUID()}.json`;
      const path = join(this.queue, name);
      const temp = `${path}.tmp`;
      if (!this.authorized()) break;
      const event: QueuedFeedback = { repository: this.repository, record: sanitize(record, this.env.AE_TK_GITHUB_TOKEN?.trim()) };
      try {
        await writeFile(temp, JSON.stringify(event), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
        await rename(temp, path);
        queued = true;
      } catch (error) {
        await rm(temp, { force: true }).catch(() => {});
        throw error;
      }
    }
    this.schedule();
    return queued;
  }

  syncNow(): Promise<SyncResult> {
    this.active ??= this.drain()
      .then(async (result) => {
        await this.persistReceipt(result);
        this.retryAfter = ['unavailable', 'unauthenticated', 'not-private', 'pending'].includes(result.status) ? Date.now() + RETRY_MS : 0;
        return result;
      })
      .finally(() => {
        this.active = undefined;
        if (this.needsSync) {
          this.needsSync = false;
          this.schedule();
        }
      });
    return this.active;
  }

  async *remoteRecords(selectedMonth?: string): AsyncGenerator<FeedbackRecord | undefined> {
    if (!this.authorized()) throw new Error('反馈同步已关闭');
    const repository = this.repository;
    if (!repository) throw new Error('反馈仓库未配置');
    const token = await this.getCredential(repository).catch(() => undefined);
    if (!token) throw new Error('缺少 GitHub 凭据');
    const metadata = await this.request(repository, token, '');
    if (!metadata.ok) { await metadata.body?.cancel(); throw new Error('Feedback repository availability could not be verified'); }
    const visibility = await metadata.json() as { private?: unknown; visibility?: unknown } | null;
    if (visibility?.private !== true || (visibility.visibility !== undefined && visibility.visibility !== 'private')) throw new Error('Feedback repository is not private');
    const root = await this.readTree(repository, token, BRANCH);
    const events = root.find((entry) => entry.type === 'tree' && entry.path === 'events');
    if (!events) return;
    for (const month of await this.readTree(repository, token, events.sha)) {
      if (month.type !== 'tree' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month.path) ||
        (selectedMonth && month.path !== selectedMonth)) continue;
      for (const blob of await this.readTree(repository, token, month.sha)) {
        if (blob.type !== 'blob' || !EVENT_PATH.test(`events/${month.path}/${blob.path}`)) continue;
        const response = await this.request(repository, token, `git/blobs/${blob.sha}`);
        if (!response.ok) throw new Error(`读取反馈记录失败 (HTTP ${response.status})`);
        try {
          const content = readJsonContent(await response.json());
          const row: unknown = JSON.parse(content ?? 'null');
          yield isFeedbackRecord(row) && row.time.startsWith(`${month.path}-`) ? sanitize(row, token) : undefined;
        } catch {
          yield undefined;
        }
      }
    }
  }

  private async readTree(repository: string, token: string, ref: string) {
    const response = await this.request(repository, token, `git/trees/${ref}`);
    if (!response.ok) throw new Error(`读取反馈分支失败 (HTTP ${response.status})`);
    const data = await response.json() as { tree?: unknown; truncated?: unknown } | null;
    if (!Array.isArray(data?.tree) || data.truncated) throw new Error('反馈分支目录不完整');
    return (data.tree as Array<{ type: string; path: string; sha: string }>).filter((entry) =>
      entry && typeof entry.path === 'string' && /^[0-9a-f]{40}$/i.test(entry.sha));
  }

  private schedule(): void {
    if (!this.background || !this.authorized() || this.scheduled || Date.now() < this.retryAfter) return;
    if (this.active) {
      this.needsSync = true;
      return;
    }
    this.scheduled = setImmediate(() => {
      this.scheduled = undefined;
      void this.syncNow().catch(() => {});
    }).unref();
  }

  private async listQueue(): Promise<string[]> {
    try {
      const entries = await readdir(this.queue, { withFileTypes: true });
      return entries.filter((entry) => entry.isFile() && QUEUE_NAME.test(entry.name)).map((entry) => entry.name).sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  private async drain(): Promise<SyncResult> {
    let uploaded = 0;
    let pending = 0;
    if (!this.enabled) return { status: 'disabled', uploaded, pending };
    try {
      const names = await this.listQueue();
      pending = names.length;
      const repository = this.repository;
      if (!repository) return { status: 'unconfigured', uploaded, pending };
      if (!this.authorized()) return { status: 'disabled', uploaded, pending };
      if (!pending) return { status: 'ok', uploaded, pending };
      const token = await this.getCredential(repository);
      if (!token) return { status: 'unauthenticated', uploaded, pending };
      // The release repository may be public. Never send queued feedback to
      // it unless GitHub confirms that the destination is private.
      const metadata = await this.request(repository, token, '');
      if (!metadata.ok) {
        await metadata.body?.cancel();
        return { status: 'unavailable', uploaded, pending };
      }
      const repo = await metadata.json() as { private?: unknown; visibility?: unknown } | null;
      if (repo?.private !== true || (repo.visibility !== undefined && repo.visibility !== 'private')) {
        return { status: 'not-private', uploaded, pending };
      }
      // A bounded drain keeps an accumulated backlog from monopolizing the daemon.
      for (const name of names.slice(0, 32)) {
        if (!this.authorized()) return { status: 'disabled', uploaded, pending };
        const path = join(this.queue, name);
        let event: QueuedFeedback;
        try {
          event = JSON.parse(await readFile(path, 'utf8'));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') pending--;
          continue;
        }
        if (!event || event.repository !== repository || !isFeedbackRecord(event.record) ||
          !event.record.time.startsWith(name.slice(0, 7) + '-')) continue;
        const eventPath = `events/${name.slice(0, 7)}/${name.slice(8)}`;
        const content = JSON.stringify(sanitize(event.record, token)) + '\n';
        const result = await this.upload(repository, token, eventPath, content);
        if (result === 'unavailable') return { status: result, uploaded, pending };
        if (result === 'pending') continue;
        await rm(path, { force: true });
        pending--;
        uploaded++;
      }
      return { status: pending ? 'pending' : 'ok', uploaded, pending };
    } catch {
      return { status: 'unavailable', uploaded, pending };
    }
  }

  private async getCredential(repository: string): Promise<string | undefined> {
    return this.env.AE_TK_GITHUB_TOKEN?.trim() || await this.credential(repository);
  }

  private request(repository: string, token: string, path: string, body?: object) {
    return this.fetch(`${API_ORIGIN}/repos/${repository}${path ? '/' + path : ''}`, {
      method: body ? 'PUT' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: {
        Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json', 'User-Agent': 'AE-Toolkit',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  private async upload(repository: string, token: string, path: string, content: string) {
    const endpoint = `contents/${path}`;
    const body = { branch: BRANCH, message: 'Add AE Toolkit feedback', content: Buffer.from(content).toString('base64') };
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!this.authorized()) return 'unavailable';
      const write = await this.request(repository, token, endpoint, body);
      await write.body?.cancel();
      if (write.status === 201) return 'ok';
      if (write.status !== 409 && write.status !== 422) return 'unavailable';
      // Another process may have committed this UUID before its local queue file was acknowledged.
      const existing = await this.request(repository, token, `${endpoint}?ref=${BRANCH}`);
      if (existing.ok) return readJsonContent(await existing.json()) === content ? 'ok' : 'pending';
      await existing.body?.cancel();
      if (existing.status !== 404 || write.status === 422) return 'unavailable';
      if (attempt < 2) await delay((attempt + 1) * 100);
    }
    return 'unavailable';
  }
}
