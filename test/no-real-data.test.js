// The public repo holds invented data only. This runs the same check as CI and the
// pre-commit hook, and proves the check itself catches what it should.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { ROOT } from './helpers.js';

const check = () => spawnSync('node', [path.join(ROOT, 'scripts', 'check-no-real-data.mjs')], { cwd: ROOT, encoding: 'utf8' });

test('nothing in the repo looks like real company data', () => {
  const result = check();
  assert.equal(result.status, 0, result.stderr);
});

test('the check catches a real-looking address, a ledger and a list with rows', () => {
  const planted = [
    ['docs/zz-planted-note.md', `Ask ${['sam', 'realcorp.io'].join('@')} about the pilot.\n`],
    ['transcripts/zz-planted-call.md', 'A made-up call.\n'],
    ['docs/zz-planted-list.csv', 'email,company\nsomeone,Somewhere\n'],
  ];
  try {
    for (const [rel, text] of planted) {
      fs.mkdirSync(path.dirname(path.join(ROOT, rel)), { recursive: true });
      fs.writeFileSync(path.join(ROOT, rel), text);
    }
    const result = check();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /zz-planted-note\.md:1: .*not on a reserved test domain/);
    assert.match(result.stderr, /transcripts\/zz-planted-call\.md: looks like workspace data/);
    assert.match(result.stderr, /zz-planted-list\.csv: a CSV with rows/);
  } finally {
    for (const [rel] of planted) fs.rmSync(path.join(ROOT, rel), { force: true });
    fs.rmSync(path.join(ROOT, 'transcripts'), { recursive: true, force: true });
  }
  assert.equal(check().status, 0);
});
