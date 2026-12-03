// The loop is the product: find, a person's verdict, a fix, and memory of all three.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ACME, flow, gluely, tmp, write } from './helpers.js';

const find = (audit, rule) => audit.json.findings.find((f) => f.rule === rule);

test('golden path: found, accepted, fixed, and caught when it comes back', () => {
  const dir = tmp();
  const work = tmp();
  fs.cpSync(ACME, work, { recursive: true });
  const original = fs.readFileSync(path.join(work, 'enrich-new-signups.json'), 'utf8');

  const first = gluely(dir, 'audit', work, '--json');
  const swallowed = find(first, 'errors-swallowed');
  const off = find(first, 'step-switched-off');
  assert.equal(swallowed.status, 'open');
  assert.equal(swallowed.fix.patchable, true);

  // A person says both are real.
  assert.equal(gluely(dir, 'accept', swallowed.id, '--note', 'Hunter key expired', '--json').json.rule_now.accepted, 1);
  gluely(dir, 'accept', off.id);
  assert.equal(find(gluely(dir, 'audit', '--json'), 'errors-swallowed').status, 'confirmed');

  // Two fixes to one workflow land in one patched copy. The original is not touched.
  const one = gluely(dir, 'fix', swallowed.id, '--json').json;
  const two = gluely(dir, 'fix', off.id, '--json').json;
  assert.equal(one.patched, true);
  assert.equal(two.file, one.file);
  assert.equal(fs.readFileSync(path.join(work, 'enrich-new-signups.json'), 'utf8'), original);
  const patched = JSON.parse(fs.readFileSync(two.file, 'utf8'));
  const node = (name) => patched.nodes.find((n) => n.name === name);
  assert.equal(node('Find email').onError, 'stopWorkflow');
  assert.equal('continueOnFail' in node('Find email'), false);
  assert.equal('disabled' in node('Skip opted out'), false);

  // The person imports the copy and exports again. Gluely sees both are fixed.
  fs.copyFileSync(two.file, path.join(work, 'enrich-new-signups.json'));
  const second = gluely(dir, 'audit', path.join(work, 'enrich-new-signups.json'), '--json');
  // Switching the opt-out check back on also answers the suppression finding.
  assert.deepEqual(second.json.fixed.map((f) => f.rule).sort(), ['errors-swallowed', 'send-without-suppression', 'step-switched-off']);
  assert.equal(find(second, 'errors-swallowed'), undefined);
  assert.equal(gluely(dir, 'show', swallowed.id, '--json').json.present, false);
  // The lookups still run before any filter. Same finding, same id, though the first filter is now a different step.
  assert.equal(find(second, 'lookups-before-filter').id, find(first, 'lookups-before-filter').id);

  // Weeks later somebody flips it back. It is not a new finding: it came back.
  fs.writeFileSync(path.join(work, 'enrich-new-signups.json'), original);
  const third = gluely(dir, 'audit', path.join(work, 'enrich-new-signups.json'), '--json');
  const back = third.json.findings.find((f) => f.id === swallowed.id);
  assert.equal(back.status, 'regressed');
  assert.equal(back.severity, 'high');
  assert.equal(third.json.findings[0].status, 'regressed');
  // All three that were fixed are back, including the one nobody had given a verdict on.
  assert.equal(third.json.counts.regressed, 3);
  assert.match(gluely(dir, 'audit').stdout, /came back/);
});

test('a dismissal needs a reason, hides the finding, and can be taken back', () => {
  const dir = tmp();
  const id = find(gluely(dir, 'audit', ACME, '--json'), 'send-without-suppression').id;
  const bare = gluely(dir, 'dismiss', id, '--json');
  assert.equal(bare.status, 1);
  assert.equal(bare.json.error.code, 'usage');

  assert.equal(gluely(dir, 'dismiss', id, '--why', 'Instantly holds our blocklist', '--json').json.verdict, 'dismissed');
  const quiet = gluely(dir, 'audit', '--json');
  assert.equal(quiet.json.findings.some((f) => f.id === id), false);
  assert.equal(quiet.json.counts.dismissed, 1);
  const all = gluely(dir, 'audit', '--all', '--json').json.findings.find((f) => f.id === id);
  assert.equal(all.status, 'dismissed');
  assert.equal(all.note, 'Instantly holds our blocklist');
  const rule = gluely(dir, 'rules', '--json').json.rules.find((r) => r.id === 'send-without-suppression');
  assert.deepEqual(rule.dismissed_because, ['Instantly holds our blocklist']);

  gluely(dir, 'reopen', id);
  assert.equal(gluely(dir, 'audit', '--json').json.findings.find((f) => f.id === id).status, 'open');
  assert.equal(gluely(dir, 'accept', 'f-00000000', '--json').json.error.code, 'unknown_finding');
});

test('a rule that keeps being wrong loses its voice, and a person can give it back', () => {
  const dir = tmp();
  // Six workflows that each send without a visible opt-out check.
  for (let i = 1; i <= 6; i++) {
    write(dir, `in/flow-${i}.json`, flow(`Sequence ${i}`, [{ name: 'Tick', kind: 'trigger', trigger: 'schedule' }, { name: 'Send', kind: 'send' }], { id: `s${i}` }));
  }
  const first = gluely(dir, 'audit', path.join(dir, 'in'), '--json');
  assert.equal(first.json.findings.length, 6);

  // Four dismissals are not enough to judge a rule.
  const ids = first.json.findings.map((f) => f.id);
  for (const id of ids.slice(0, 4)) gluely(dir, 'dismiss', id, '--why', 'The sender keeps the list');
  let audit = gluely(dir, 'audit', '--json');
  assert.equal(audit.json.findings.length, 2);
  assert.equal(audit.json.counts.muted, 0);

  // The fifth is. The one finding left is no longer shown, and the count says why.
  const last = gluely(dir, 'dismiss', ids[4], '--why', 'The sender keeps the list', '--json');
  assert.equal(last.json.rule_now.trust, 'noisy');
  audit = gluely(dir, 'audit', '--json');
  assert.equal(audit.json.findings.length, 0);
  assert.equal(audit.json.counts.muted, 1);
  assert.equal(gluely(dir, 'audit', '--all', '--json').json.findings.filter((f) => f.muted).length, 6);
  const rule = () => gluely(dir, 'rules', '--json').json.rules.find((r) => r.id === 'send-without-suppression');
  assert.equal(rule().speaking, false);

  gluely(dir, 'rules', 'set', 'send-without-suppression', 'on');
  assert.equal(rule().speaking, true);
  assert.equal(gluely(dir, 'audit', '--json').json.findings.length, 1);
  gluely(dir, 'rules', 'set', 'send-without-suppression', 'off');
  assert.equal(gluely(dir, 'audit', '--all', '--json').json.findings.length, 0);
  assert.equal(gluely(dir, 'rules', 'set', 'nope', 'on', '--json').json.error.code, 'unknown_rule');
});

test('forgetting a workflow removes its findings without calling them fixed', () => {
  const dir = tmp();
  const first = gluely(dir, 'audit', ACME, '--json');
  assert.ok(first.json.counts.open > 0);
  assert.equal(gluely(dir, 'forget', 'n8n:wf_enrich', '--json').json.forgot, 'n8n:wf_enrich');
  const after = gluely(dir, 'audit', '--json');
  assert.equal(after.json.fixed.length, 0);
  assert.equal(after.json.findings.some((f) => f.target.name === 'Enrich new signups'), false);
  assert.equal(gluely(dir, 'forget', 'n8n:wf_enrich', '--json').json.error.code, 'unknown_key');
});

test('--strict fails the command while a high finding is open', () => {
  const dir = tmp();
  assert.equal(gluely(dir, 'audit', ACME, '--strict').status, 1);
  const clean = tmp();
  const file = write(clean, 'in/ok.json', flow('Fine', [{ name: 'Tick', kind: 'trigger', trigger: 'schedule' }, { name: 'Post', kind: 'notify' }]));
  assert.equal(gluely(clean, 'audit', file, '--strict').status, 0);
});
