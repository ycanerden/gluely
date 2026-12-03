// The loop. Rules find things, a person says which were real, and that verdict changes
// what Gluely says next time: a fixed finding that returns is flagged as a regression, and
// a rule that keeps being wrong loses its voice.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fail } from './output.js';
import { patch } from './readers/n8n.js';
import { RULES } from './rules/index.js';
import { wilson } from './stats.js';
import { appendLedger, describe, loadConfig, loadStack, readLedger, saveConfig } from './store.js';

const ORDER = { high: 0, medium: 1, low: 2 };
export const MIN_VERDICTS = 5;

const targetKey = (t) => t.workflow || t.table || t.campaign;
const fingerprint = (rule, target, key) =>
  `f-${crypto.createHash('sha256').update([rule, targetKey(target), key ?? target.step ?? target.column ?? ''].join('|')).digest('hex').slice(0, 8)}`;

const where = (t) => `${t.name}${t.step ? ` › ${t.step}` : t.column ? ` › ${t.column}` : ''}`;

// Unproven until five verdicts. After that the range decides, so 3 of 5 right is "mixed",
// not "60% precise".
export function trustOf(accepted, dismissed) {
  const total = accepted + dismissed;
  if (total < MIN_VERDICTS) return 'unproven';
  const range = wilson(accepted, total);
  return range.low >= 0.5 ? 'trusted' : range.high < 0.5 ? 'noisy' : 'mixed';
}

function detect(stack, config, now) {
  return RULES.filter((rule) => config.rules[rule.id] !== 'off').flatMap((rule) => rule.check(stack, { now }).map((f) => ({
    id: fingerprint(rule.id, f.target, f.key),
    rule: rule.id, title: rule.title, severity: f.severity || rule.severity, basis: rule.basis,
    target: f.target, where: where(f.target), evidence: f.evidence, why: rule.why,
    fix: { text: f.fix.text, patchable: Boolean(f.fix.patch) }, patch: f.fix.patch || null,
  })));
}

// Replay the ledger into where every finding stands now.
function replay(events) {
  const state = new Map();
  for (const e of events) {
    if (e.event === 'found') { state.set(e.id, { id: e.id, rule: e.rule, title: e.title, where: e.where, target_key: e.target, first_seen: e.at, present: true, verdict: null, regressed: false }); continue; }
    const s = state.get(e.id);
    if (!s) continue;
    if (e.event === 'fixed') Object.assign(s, { present: false, fixed_at: e.at, regressed: false });
    else if (e.event === 'gone') Object.assign(s, { present: false });
    else if (e.event === 'returned') Object.assign(s, { present: true, regressed: Boolean(s.fixed_at) });
    else if (e.event === 'accepted') Object.assign(s, { verdict: 'accepted', by: e.by, note: e.note });
    else if (e.event === 'dismissed') Object.assign(s, { verdict: 'dismissed', by: e.by, note: e.why });
    else if (e.event === 'reopened') Object.assign(s, { verdict: null });
  }
  return state;
}

function ruleTrust(state) {
  const tally = {};
  for (const s of state.values()) {
    const t = (tally[s.rule] ||= { accepted: 0, dismissed: 0, reasons: [] });
    if (s.verdict === 'accepted') t.accepted++;
    if (s.verdict === 'dismissed') { t.dismissed++; if (s.note) t.reasons.push(s.note); }
  }
  return (id) => {
    const t = tally[id] || { accepted: 0, dismissed: 0, reasons: [] };
    return { ...t, trust: trustOf(t.accepted, t.dismissed) };
  };
}

export function audit(dir, { now = Date.now(), all = false } = {}) {
  const stack = loadStack(dir);
  const config = loadConfig(dir);
  const at = new Date(now).toISOString();
  const detected = detect(stack, config, now);
  const before = replay(readLedger(dir));
  const seen = new Set(detected.map((f) => f.id));
  const exists = (s) => RULES.some((r) => r.id === s.rule && config.rules[r.id] !== 'off');

  const events = [];
  for (const f of detected) {
    const s = before.get(f.id);
    if (!s) events.push({ event: 'found', id: f.id, at, rule: f.rule, title: f.title, where: f.where, target: targetKey(f.target), severity: f.severity });
    else if (!s.present) events.push({ event: 'returned', id: f.id, at });
  }
  const targets = new Set([...Object.keys(stack.workflows), ...Object.keys(stack.runs), ...Object.keys(stack.tables), ...Object.keys(stack.campaigns)]);
  const fixedNow = [];
  for (const s of before.values()) {
    if (!s.present || seen.has(s.id) || !exists(s)) continue;
    // A finding whose workflow was forgotten is gone, not fixed.
    const still = targets.has(s.target_key);
    events.push({ event: still ? 'fixed' : 'gone', id: s.id, at });
    if (still) fixedNow.push({ id: s.id, rule: s.rule, title: s.title, where: s.where });
  }
  appendLedger(dir, events);

  const state = replay(readLedger(dir));
  const trust = ruleTrust(state);
  const findings = detected.map(({ patch: _patch, ...f }) => {
    const s = state.get(f.id);
    const t = trust(f.rule);
    const muted = t.trust === 'noisy' && config.rules[f.rule] !== 'on';
    const status = s.verdict === 'dismissed' ? 'dismissed' : s.regressed ? 'regressed' : s.verdict === 'accepted' ? 'confirmed' : 'open';
    return { ...f, severity: status === 'regressed' ? 'high' : f.severity, status, muted, rule_trust: t.trust, first_seen: s.first_seen, ...(s.note ? { note: s.note } : {}) };
  }).sort((a, b) => Number(b.status === 'regressed') - Number(a.status === 'regressed') || ORDER[a.severity] - ORDER[b.severity] || a.rule.localeCompare(b.rule) || a.where.localeCompare(b.where));

  // Findings on the same step are worth reading together: they are sometimes one fault seen twice.
  for (const f of findings) {
    const same = findings.filter((o) => o !== f && f.target.step && o.target.workflow === f.target.workflow && o.target.step === f.target.step).map((o) => o.id);
    if (same.length) f.same_step = same;
  }
  const shown = findings.filter((f) => all || (f.status !== 'dismissed' && !f.muted));
  const count = (test) => findings.filter(test).length;
  const totals = describe(stack).totals;
  return {
    as_of: at,
    stack: totals,
    counts: {
      open: count((f) => f.status === 'open' && !f.muted), confirmed: count((f) => f.status === 'confirmed'), regressed: count((f) => f.status === 'regressed'),
      dismissed: count((f) => f.status === 'dismissed'), muted: count((f) => f.muted && f.status !== 'dismissed'), fixed_since_last_audit: fixedNow.length,
      high: shown.filter((f) => f.severity === 'high').length,
    },
    findings: shown,
    fixed: fixedNow,
    next: !totals.workflows && !totals.tables && !totals.campaigns && !totals.runs
      ? 'Nothing is mapped yet. Hand Gluely an export: gluely audit <file or folder>.'
      : shown.some((f) => f.status === 'open')
        ? 'Say which of these are real: gluely accept <id>, or gluely dismiss <id> --why "...". That is how the rules learn.'
        : 'Nothing new. Map fresh exports and audit again whenever the stack changes.',
  };
}

export function verdict(dir, id, kind, { by = 'person', note } = {}) {
  const state = replay(readLedger(dir));
  const s = state.get(id);
  if (!s) fail('unknown_finding', `No finding "${id}".`, 'Run gluely audit to see them.');
  if (kind === 'dismissed' && !note) fail('usage', 'A dismissal needs a reason: gluely dismiss <id> --why "...".', 'The reason is what teaches the rule.');
  const at = new Date().toISOString();
  const event = kind === 'accepted' ? { event: 'accepted', id, at, by, ...(note ? { note } : {}) }
    : kind === 'dismissed' ? { event: 'dismissed', id, at, by, why: note }
      : { event: 'reopened', id, at, by };
  appendLedger(dir, [event]);
  const after = ruleTrust(replay(readLedger(dir)))(s.rule);
  return { id, rule: s.rule, title: s.title, where: s.where, verdict: kind, by, rule_now: { accepted: after.accepted, dismissed: after.dismissed, trust: after.trust } };
}

export function rulesReport(dir) {
  const config = loadConfig(dir);
  const trust = ruleTrust(replay(readLedger(dir)));
  return {
    rules: RULES.map((rule) => {
      const t = trust(rule.id);
      const total = t.accepted + t.dismissed;
      const setting = config.rules[rule.id] || 'auto';
      return {
        id: rule.id, title: rule.title, severity: rule.severity, basis: rule.basis, why: rule.why,
        setting, speaking: setting === 'on' || (setting === 'auto' && t.trust !== 'noisy'),
        verdicts: { accepted: t.accepted, dismissed: t.dismissed }, trust: t.trust,
        right: total ? wilson(t.accepted, total) : null,
        dismissed_because: t.reasons.slice(-5),
      };
    }),
    note: `A rule is unproven until ${MIN_VERDICTS} verdicts. After that, one that is wrong most of the time is muted until you switch it back on.`,
  };
}

export function setRule(dir, id, setting) {
  if (!RULES.some((r) => r.id === id)) fail('unknown_rule', `No rule "${id}".`, 'Run gluely rules to see them.');
  if (!['on', 'off', 'auto'].includes(setting)) fail('usage', 'Usage: gluely rules set <id> on|off|auto');
  const config = loadConfig(dir);
  if (setting === 'auto') delete config.rules[id]; else config.rules[id] = setting;
  saveConfig(dir, config);
  return { id, setting };
}

export function show(dir, id, { now = Date.now() } = {}) {
  const found = detect(loadStack(dir), loadConfig(dir), now).find((f) => f.id === id);
  if (!found) {
    const s = replay(readLedger(dir)).get(id);
    if (!s) fail('unknown_finding', `No finding "${id}".`, 'Run gluely audit to see them.');
    return { id, rule: s.rule, title: s.title, where: s.where, present: false, verdict: s.verdict, fixed_at: s.fixed_at || null };
  }
  return found;
}

// A fix never touches the stack. Where Gluely can write it, it writes a patched copy of
// the export for a person to import. Everywhere else it says what to change.
export function fix(dir, id, { now = Date.now(), remote = false } = {}) {
  const stack = loadStack(dir);
  const found = detect(stack, loadConfig(dir), now).find((f) => f.id === id);
  if (!found) fail('unknown_finding', `"${id}" is not in the stack as it is mapped now.`, 'Run gluely audit to see current findings.');
  const base = { id, rule: found.rule, where: found.where, text: found.fix.text };
  if (!found.patch) return { ...base, patched: false, note: 'This one needs a person: there is no safe edit Gluely can write for it.' };
  const wf = stack.workflows[found.patch.workflow];
  if (remote || !wf?.file || !fs.existsSync(wf.file)) return { ...base, patched: false, edits: found.patch.ops, note: 'Apply these edits to the nodes named, then export and map the workflow again.' };
  const out = path.join(dir, 'fixes', path.basename(wf.file));
  // A second fix to the same workflow builds on the first, unless the original was exported again since.
  const carries = fs.existsSync(out) && fs.statSync(out).mtimeMs >= fs.statSync(wf.file).mtimeMs;
  let result = carries ? patch(JSON.parse(fs.readFileSync(out, 'utf8')), wf.id, found.patch.ops) : null;
  const builtOn = Boolean(result);
  result ||= patch(JSON.parse(fs.readFileSync(wf.file, 'utf8')), wf.id, found.patch.ops);
  if (!result) return { ...base, patched: false, edits: found.patch.ops, note: 'The export on disk no longer matches what was mapped. Map it again first.' };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(result.json, null, 2)}\n`);
  return {
    ...base, patched: true, file: out, changes: result.changes,
    note: `Your original is untouched.${builtOn ? ' This copy also carries the fixes you asked for earlier.' : ''} Read the changes, import this copy, then audit again.`,
  };
}
