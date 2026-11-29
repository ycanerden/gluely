#!/usr/bin/env node
// This repo is public, so it may only hold invented data. This check runs in the test
// suite, in CI and before every commit, and fails when something that looks real shows up:
//   - an email address that is not on a reserved test domain (.example, .test, example.com)
//   - a personal profile link
//   - a ledger, an export, a run or a .env file (those belong in a private workspace)
//   - a CSV with rows in it
//   - something shaped like an API key
// A fixture that needs a realistic-looking address goes in scripts/fake-data-allowlist.txt,
// one per line, so a person has to add it on purpose.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n').filter(Boolean);
const staged = process.argv.includes('--staged');

const allow = new Set(fs.readFileSync(path.join(ROOT, 'scripts', 'fake-data-allowlist.txt'), 'utf8')
  .split('\n').map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#')));

const SKIP = /\.(woff2?|png|jpe?g|gif|ico|pdf)$|^package-lock\.json$|^scripts\/fake-data-allowlist\.txt$/;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const SAFE_DOMAIN = /(?:\.example|\.test|\.invalid|\.localhost)$|^example\.(?:com|org|net)$|^users\.noreply\.github\.com$|^anthropic\.com$/i;
const VERSIONED = /^[a-z0-9._-]+@\d+(?:\.\d+)+/i; // pkg@1.2.3 is a version, not an address
const PROFILE = /linkedin\.com\/in\/([a-z0-9_%-]+)/gi;
const SECRET = /\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|gho_[A-Za-z0-9]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g;
// Folders and files that only make sense inside a company's private workspace.
const PRIVATE_PATH = /^(?:learning|bets|context|exports|runs|transcripts|playbook|reports|workspace|workspaces)\/|^workspace\.yaml$|(?:^|\/)\.env(?:\.(?!example$)[^/]*)?$|\.(?:jsonl|ndjson|sqlite|db)$/;

const files = (staged ? git('diff', '--cached', '--name-only', '--diff-filter=ACMR') : [...git('ls-files'), ...git('ls-files', '-o', '--exclude-standard')])
  .filter((f, i, all) => all.indexOf(f) === i);

const problems = [];
for (const file of files) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue;
  if (PRIVATE_PATH.test(file)) { problems.push(`${file}: looks like workspace data. Ledgers, exports, runs and .env files never belong in this repo.`); continue; }
  if (SKIP.test(file)) continue;
  const text = fs.readFileSync(full, 'utf8');
  if (/\.csv$/i.test(file) && text.split('\n').filter((l) => l.trim()).length > 1) problems.push(`${file}: a CSV with rows. Only header-only templates are allowed here.`);
  text.split('\n').forEach((line, index) => {
    const where = `${file}:${index + 1}`;
    for (const match of line.match(EMAIL) || []) {
      const lower = match.toLowerCase();
      if (VERSIONED.test(match) || SAFE_DOMAIN.test(lower.split('@')[1]) || allow.has(lower)) continue;
      problems.push(`${where}: "${match}" is not on a reserved test domain. Use name@company.example.`);
    }
    for (const match of line.matchAll(PROFILE)) {
      if (!allow.has(`linkedin.com/in/${match[1].toLowerCase()}`)) problems.push(`${where}: a profile link (${match[0]}). Use an invented slug and add it to scripts/fake-data-allowlist.txt.`);
    }
    for (const match of line.match(SECRET) || []) problems.push(`${where}: looks like an API key (${match.slice(0, 6)}...). Remove it and rotate the key.`);
  });
}

if (problems.length) {
  console.error(`Real-looking data found in ${staged ? 'the staged files' : 'the repo'}. This repo holds invented data only.\n`);
  for (const p of problems) console.error(`  ${p}`);
  console.error('\nCompany data lives in a private workspace (gluely init <dir>), never here.');
  process.exit(1);
}
console.log(`No real-looking data in ${files.length} files.`);
