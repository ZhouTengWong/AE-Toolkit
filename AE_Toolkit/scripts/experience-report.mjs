#!/usr/bin/env node
// Local reporting and --add work without AE, MCP, or a network connection.
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { ExperienceLog, readExperienceOptions, workLogPath, sessionCoveragePath } from '../core/dist/src/experience.js';
import { FeedbackSync, normalizeAeHost } from '../core/dist/src/feedback-sync.js';

const options = readExperienceOptions();
const args = process.argv.slice(2);
if (args[0] === '--add') {
  const [, category, problem, workaround, expected, operation] = args;
  if (!['bug','friction','missing','other'].includes(category) || !problem?.trim() ||
      args.length > 6 || args.slice(2).some(v => v.length > 1000) || operation?.length > 128) {
    console.error('Usage: node scripts/experience-report.mjs --add bug|friction|missing|other "problem" ["workaround" "expected" "operation"]');
    process.exitCode = 2;
  } else {
    const registry = JSON.parse(readFileSync(new URL('../core/registry.json', import.meta.url), 'utf8'));
    const sync = new FeedbackSync(options.path, { background: false });
    const result = await new ExperienceLog(registry, options, sync).recordFeedback({category, problem, workaround, expected, operation});
    if (result.recorded) {
      console.log(JSON.stringify({ ...result, sync: await sync.syncNow() }));
    } else {
      console.log(JSON.stringify(result));
      process.exitCode = 1;
    }
  }
} else if (args.length === 1 && args[0] === '--coverage') {
  const pending = new Set(); let started = 0, acknowledged = 0, skipped = 0;
  for await (const row of localRecords(sessionCoveragePath(options.path))) {
    if (!row || typeof row.id !== 'string' || !/^[a-f0-9-]{36}$/.test(row.id)) { skipped++; continue; }
    if (row.phase === 'opened' && !pending.has(row.id)) { started++; pending.add(row.id); }
    else if (row.phase === 'worklog-recorded' && pending.delete(row.id)) acknowledged++;
  }
  console.log(JSON.stringify({ openedWindows: started, worklogAcknowledged: acknowledged, withoutWorklog: pending.size, skipped, note: 'Local activity windows, not a count of user tasks; an open window may still be active.' }));
} else if (args.length === 1 && args[0] === '--status') {
  console.log(JSON.stringify({ loggingEnabled: options.enabled, delivery: await new FeedbackSync(options.path).inspect() }));
} else if (args.length === 1 && args[0] === '--sync') {
  const result = options.enabled ? await new FeedbackSync(options.path).syncNow() :
    { status: 'disabled', uploaded: 0, pending: 0 };
  console.log(JSON.stringify(result));
  if (result.status !== 'ok' && result.status !== 'disabled') process.exitCode = 1;
} else if (args.length === 1 && args[0] === '--worklog') {
  let count = 0;
  for await (const row of localRecords(workLogPath(options.path))) {
    if (!row?.status || !row.summary) continue;
    console.log([row.time, aeHostLabel(row), row.status, row.operation, row.summary, row.problem, row.workaround, row.expected]
      .filter(Boolean).join(' | ').replace(/[\x00-\x1f\x7f-\x9f]/g, ' '));
    count++;
  }
  console.log('本机工作日志 ' + count + ' 条');
} else if (['--remote', '--remote-worklog'].includes(args[0]) && (args.length === 1 ||
    args.length === 2 && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(args[1]))) {
  try {
    await report(new FeedbackSync(options.path).remoteRecords(args[1]), args[0] === '--remote-worklog');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else if (args.length) {
  console.error('Usage: node scripts/experience-report.mjs [--add ... | --coverage | --status | --sync | --worklog | --remote [YYYY-MM] | --remote-worklog [YYYY-MM]]');
  process.exitCode = 2;
} else {
  await report(localRecords());
}

async function* localRecords(path = options.path) {
  try {
    for await (const line of createInterface({input: createReadStream(path), crlfDelay: Infinity})) {
      if (!line.trim()) continue;
      try { yield JSON.parse(line); } catch { yield undefined; }
    }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
}

function aeHostLabel(row) {
  const { aeVersion, aeBuildNumber } = normalizeAeHost({ version: row.aeVersion, buildNumber: row.aeBuildNumber });
  const version = aeVersion ?? '版本未知';
  return aeBuildNumber === undefined ? `AE ${version}` : `AE ${version} (build ${aeBuildNumber})`;
}

async function report(records, incidentsOnly = false) {
  const counts = new Map(), recent = [];
  let skipped = 0, total = 0;
  for await (const row of records) {
    if (incidentsOnly && !row?.worklogStatus) continue;
    if (!row?.time || !(row.code || row.category)) {
      skipped++;
      continue;
    }
    const key = [aeHostLabel(row), row.version, row.operation || row.tool, row.worklogStatus || row.code || row.category].join(' · ');
    counts.set(key, (counts.get(key) || 0) + 1);
    total++;
    if (row.problem) {
      const text = [row.time, key, row.problem, row.workaround && '绕行 ' + row.workaround,
        row.expected && '期望 ' + row.expected].filter(Boolean).join(' | ');
      recent.push({ time: row.time, text });
      recent.sort((a, b) => a.time < b.time ? 1 : a.time > b.time ? -1 : 0);
      if (recent.length > 20) recent.pop();
    }
  }
  console.log('记录 ' + total + ' 条，跳过无效行 ' + skipped + ' 条');
  for (const [key, count] of [...counts].sort((a,b) => b[1] - a[1])) console.log(count + ' × ' + key);
  if (recent.length) console.log('最近的体验反馈（最多 20 条）');
  for (const entry of recent) console.log(entry.text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' '));
}
