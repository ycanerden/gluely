import assert from 'node:assert/strict';
import test from 'node:test';
import { commands } from '../src/cli.js';
import { RULES } from '../src/rules/index.js';
import { wilson } from '../src/stats.js';
import { trustOf } from '../src/audit.js';
import { ACME, gluely, tmp } from './helpers.js';

test('every command answers in JSON, and in plain words', () => {
  const dir = tmp();
  const id = gluely(dir, 'audit', ACME, '--json').json.findings.find((f) => f.rule === 'errors-swallowed').id;
  const calls = {
    audit: [], map: [ACME], stack: [], show: [id], accept: [id], dismiss: [id, '--why', 'test'], reopen: [id], fix: [id], rules: [], forget: ['n8n:wf_digest'], formats: [],
  };
  assert.deepEqual(Object.keys(calls).sort(), Object.keys(commands).sort());
  for (const [name, args] of Object.entries(calls)) {
    const plain = gluely(dir, name, ...args);
    assert.equal(plain.status, 0, `${name}: ${plain.stderr}`);
    assert.ok(plain.stdout.trim().length > 0, name);
    if (name === 'forget') continue; // it is gone now
    const json = gluely(dir, name, ...args, '--json');
    assert.equal(json.status, 0, `${name} --json: ${json.stdout}`);
    assert.ok(json.json && typeof json.json === 'object', `${name} --json`);
  }
});

test('errors are JSON too, with a code and a way forward', () => {
  const dir = tmp();
  const unknown = gluely(dir, 'nope', '--json');
  assert.equal(unknown.status, 1);
  assert.equal(unknown.json.error.code, 'unknown_command');
  assert.equal(gluely(dir, 'map', '/no/such/file.json', '--json').json.error.code, 'missing_file');
  assert.match(gluely(dir).stdout, /gluely audit <file or folder>/);
  assert.match(gluely(dir, 'audit').stdout, /Nothing is mapped yet/);
});

test('every rule says what it is, why it matters and how sure it is', () => {
  const ids = RULES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const rule of RULES) {
    assert.match(rule.id, /^[a-z-]+$/);
    assert.ok(['high', 'medium', 'low'].includes(rule.severity), rule.id);
    assert.ok(['fact', 'heuristic'].includes(rule.basis), rule.id);
    assert.ok(rule.title && rule.why && typeof rule.check === 'function', rule.id);
  }
});

test('a rule is not judged on a handful of verdicts', () => {
  assert.equal(trustOf(4, 0), 'unproven');
  assert.equal(trustOf(0, 4), 'unproven');
  assert.equal(trustOf(5, 0), 'trusted');
  assert.equal(trustOf(0, 5), 'noisy');
  assert.equal(trustOf(3, 2), 'mixed');
  assert.equal(trustOf(1, 9), 'noisy');
  const range = wilson(3, 5);
  assert.ok(range.low < 0.3 && range.high > 0.85);
});
