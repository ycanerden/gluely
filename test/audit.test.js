// The Acme example has one of nearly everything wrong with it, on purpose. These tests pin
// what Gluely says about it, and what it must stay quiet about.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ACME, flow, gluely, rulesOf, tmp, write } from './helpers.js';

test('the Acme example: every planted fault is found, and nothing else', () => {
  const dir = tmp();
  const audit = gluely(dir, 'audit', ACME, '--json');
  assert.equal(audit.status, 0);
  assert.deepEqual(rulesOf(audit), [
    'ai-send-unapproved', 'bounces-high', 'column-never-filled', 'column-went-empty', 'duplicate-lookup', 'enrichment-unused',
    'errors-swallowed', 'lookups-before-filter', 'no-failure-alert', 'replies-dried-up', 'runs-empty', 'runs-failing',
    'secret-in-workflow', 'send-without-suppression', 'step-switched-off', 'stopped-running', 'webhook-open',
  ]);
  const of = (rule) => audit.json.findings.find((f) => f.rule === rule);
  // The two healthy workflows earn no finding about their shape.
  const shape = audit.json.findings.filter((f) => f.target.workflow && !['runs-empty', 'runs-failing', 'stopped-running'].includes(f.rule));
  assert.deepEqual([...new Set(shape.map((f) => f.target.name))], ['Enrich new signups']);
  assert.equal(of('stopped-running').target.name, 'Sync replies to CRM');
  assert.equal(of('runs-failing').target.name, 'Score inbound leads');
  assert.equal(of('bounces-high').target.name, 'Agency owners');
  assert.equal(of('replies-dried-up').target.name, 'Q1 founders');
  assert.equal(of('column-went-empty').target.column, 'work_email');
  // The silent failure is pinned to the step where it started, and tied to why it stayed green.
  assert.equal(of('runs-empty').target.step, 'Find email');
  assert.match(of('runs-empty').evidence, /set to continue when it fails/);
  assert.ok(of('runs-empty').same_step.includes(of('errors-swallowed').id));
  // High findings come first.
  const order = audit.json.findings.map((f) => f.severity);
  assert.deepEqual(order, [...order].sort((a, b) => ['high', 'medium', 'low'].indexOf(a) - ['high', 'medium', 'low'].indexOf(b)));
});

test('what is kept is structure and counts: no rows, no keys', () => {
  const dir = tmp();
  gluely(dir, 'map', ACME);
  const kept = fs.readFileSync(path.join(dir, 'stack.json'), 'utf8');
  assert.doesNotMatch(kept, /acme_fake_key/);
  assert.doesNotMatch(kept, /hello@company/);
  assert.doesNotMatch(kept, /company001\.example/);
  const everything = gluely(dir, 'audit', '--json').stdout + gluely(dir, 'stack', '--json').stdout;
  assert.doesNotMatch(everything, /acme_fake_key/);
});

test('an audit of the same stack is the same audit', () => {
  const dir = tmp();
  const first = gluely(dir, 'audit', ACME, '--json').json.findings;
  const second = gluely(dir, 'audit', '--json').json.findings;
  assert.deepEqual(second, first);
});

test('small samples do not set off the alarms', () => {
  const dir = tmp();
  // 2 bounces of 20 is 10%, and proves nothing. 3 failures of 4 runs proves nothing either.
  write(dir, 'in/stats.csv', 'campaign,day,sent,bounced,replies\nTiny,2026-01-20,20,2,0\n');
  write(dir, 'in/runs.csv', `workflow,at,status\n${['error', 'error', 'error', 'success'].map((s, i) => `Nightly,2026-01-2${i}T09:00:00Z,${s}`).join('\n')}\n`);
  write(dir, 'in/table.csv', `name,created_at,email\n${Array.from({ length: 12 }, (_, i) => `n${i},2026-01-${String(i + 1).padStart(2, '0')},${i < 9 ? 'a@b.example' : ''}`).join('\n')}\n`);
  const audit = gluely(dir, 'audit', path.join(dir, 'in'), '--json');
  assert.deepEqual(rulesOf(audit), []);
  assert.equal(audit.json.stack.campaigns, 1);
});

test('any tool comes in through the Gluely format, and the same rules apply', () => {
  const dir = tmp();
  const file = write(dir, 'in/make.json', flow('Outbound', [
    { name: 'New lead', kind: 'trigger', trigger: 'webhook', webhook_auth: 'header' },
    { name: 'Draft email', kind: 'ai', tool: 'Some model' },
    { name: 'Send it', kind: 'send', tool: 'Any sender' },
  ]));
  assert.deepEqual(rulesOf(gluely(dir, 'audit', file, '--json')), ['ai-send-unapproved', 'send-without-suppression']);

  // Add a person and an opt-out check, and it goes quiet.
  write(dir, 'in/make.json', flow('Outbound', [
    { name: 'New lead', kind: 'trigger', trigger: 'webhook', webhook_auth: 'header' },
    { name: 'Drop opted out', kind: 'filter', guards: true },
    { name: 'Draft email', kind: 'ai' },
    { name: 'Rep approves', kind: 'approve' },
    { name: 'Send it', kind: 'send' },
  ]));
  const after = gluely(dir, 'audit', file, '--json');
  assert.deepEqual(rulesOf(after), []);
  assert.equal(after.json.counts.fixed_since_last_audit, 2);
});

test('a workflow that is switched off is not audited for what it would do', () => {
  const dir = tmp();
  const file = write(dir, 'in/off.json', flow('Old blast', [{ name: 'Draft', kind: 'ai' }, { name: 'Send', kind: 'send' }], { active: false }));
  assert.deepEqual(rulesOf(gluely(dir, 'audit', file, '--json')), []);
});

test('a file Gluely cannot read is skipped by name, and the rest still map', () => {
  const dir = tmp();
  write(dir, 'in/notes.json', { hello: 'world' });
  write(dir, 'in/broken.json', '{ nope');
  write(dir, 'in/ok.json', flow('Fine', [{ name: 'Tick', kind: 'trigger', trigger: 'schedule' }, { name: 'Post', kind: 'notify' }]));
  const mapped = gluely(dir, 'map', path.join(dir, 'in'), '--json');
  assert.equal(mapped.status, 0);
  assert.deepEqual(mapped.json.mapped.map((m) => m.name), ['ok.json']);
  assert.deepEqual(mapped.json.skipped.map((s) => s.name).sort(), ['broken.json', 'notes.json']);

  const nothing = gluely(tmp(), 'map', write(dir, 'alone/notes.json', { hello: 'world' }), '--json');
  assert.equal(nothing.status, 1);
  assert.equal(nothing.json.error.code, 'nothing_mapped');
});
