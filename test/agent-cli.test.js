// The CLI as an agent meets it: it can find every command, is told exactly what is wrong
// with a call, can try a write without writing, and can retry without counting twice.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { CATALOG, GLOBAL_FLAGS, resolve, tools } from '../src/catalog.js';
import { commands } from '../src/cli.js';
import { commit, fillContext, gluely, makeWorkspace, ROOT, tempDir } from './helpers.js';

const BIN = path.join(ROOT, 'bin', 'gluely.js');
// The same call with something on stdin, the way an agent pipes JSON in.
const piped = (args, cwd, input, env = {}) => {
  const r = spawnSync('node', [BIN, ...args], { cwd, input, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', ...env } });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, out: r.stdout, err: r.stderr, json };
};
const ok = (args, ws) => {
  const r = gluely([...args, '--json'], ws);
  assert.equal(r.code, 0, `${args.join(' ')}\n${r.out}${r.err}`);
  return r.json;
};
const lines = (ws, file) => (fs.existsSync(path.join(ws, file)) ? fs.readFileSync(path.join(ws, file), 'utf8').split('\n').filter(Boolean).length : 0);
const status = (ws) => execFileSync('git', ['status', '--porcelain'], { cwd: ws, encoding: 'utf8' });
const daysAhead = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

function lab() {
  const ws = makeWorkspace();
  fillContext(ws);
  ok(['segments', 'add', 'clinics', '--name', 'Small clinics', '--who', 'Clinics with one to five chairs'], ws);
  ok(['channels', 'add', 'cold-email', '--kind', 'outbound', '--stage', 'pipeline'], ws);
  ok(['bets', 'new', 'clinic-email', '--segment', 'clinics', '--channel', 'cold-email', '--metric', 'positive_reply_rate', '--hit', 'positive reply', '--per', 'email',
    '--hypothesis', 'We believe clinic owners will reply to a note about no-shows, because every no-show is an empty chair.', '--baseline', '3%', '--target', '12%', '--deadline', daysAhead(30)], ws);
  ok(['bets', 'start', 'clinic-email'], ws);
  commit(ws, 'a map and a running bet');
  return ws;
}

test('the catalog and the commands are the same set, and the MCP tools come from it', () => {
  const served = ['batch', 'mcp', 'studio', 'worker'];
  for (const name of Object.keys(commands)) assert.ok(CATALOG.some((e) => e.path[0] === name), `gluely ${name} is not in the catalog`);
  for (const entry of CATALOG) assert.ok(commands[entry.path[0]] || served.includes(entry.path[0]), `the catalog lists ${entry.cli}, which no command runs`);
  const names = tools().map((t) => t.name);
  assert.equal(new Set(names).size, names.length, 'tool names are unique');
  assert.ok(!names.some((n) => n.includes('approve')), 'an approval is never a tool');
  for (const t of tools()) assert.ok(commands[t.cli[0]], `${t.name} points at a command`);
  // Every flag the command code reads has a home in the catalog, so none can be refused by mistake.
  const known = new Set([...Object.keys(GLOBAL_FLAGS), ...CATALOG.flatMap((e) => Object.keys(e.flags))]);
  for (const file of ['src/cli.js', 'src/lab-cli.js']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const read = [...text.matchAll(/args\.flags\.([a-z]+)\b/g), ...text.matchAll(/args\.flags\['([a-z-]+)'\]/g)].map((m) => m[1]);
    for (const flag of read) assert.ok(known.has(flag) || flag === 'version', `${file} reads --${flag}, which the catalog does not list`);
  }
  // The long help names every command an agent can find in the catalog.
  const help = gluely(['--help'], tempDir()).out;
  for (const entry of CATALOG) assert.ok(new RegExp(`(gluely|\\|) ${entry.path[0]}\\b`).test(help), `--help does not mention gluely ${entry.path[0]}`);
});

test('gluely commands describes every command as data, and one command in full', () => {
  const all = gluely(['commands', '--json'], tempDir());
  assert.equal(all.code, 0);
  assert.equal(all.json.commands.length, CATALOG.length);
  assert.deepEqual(Object.keys(all.json.exit_codes), ['0', '1', '2', '3', '70']);
  assert.ok(all.json.every_command_takes.some((f) => f.name === '--dry-run'));
  const one = gluely(['commands', 'bets', 'measure', '--json'], tempDir()).json;
  assert.equal(one.command, 'bets measure');
  assert.deepEqual(one.flags.filter((f) => f.required).map((f) => f.name), ['--n', '--hits']);
  assert.deepEqual(one.flags.find((f) => f.name === '--arm').one_of, ['variant', 'control']);
  assert.equal(one.dry_run, true);
  assert.deepEqual(one.mcp_tools, ['gluely_bet_measure']);
  // --help on a command is the same description, as text or as data.
  assert.deepEqual(gluely(['bets', 'measure', '--help', '--json'], tempDir()).json, one);
  assert.match(gluely(['talk', 'add', '--help'], tempDir()).out, /--summary\s+Two or three sentences.*\(required\)/);
  assert.equal(gluely(['commands', 'bets', '--json'], tempDir()).json.commands.length, CATALOG.filter((e) => e.path[0] === 'bets').length);
  assert.equal(gluely(['commands', 'cost', 'approve', '--json'], tempDir()).json.needs_a_person, true);
  const group = gluely(['commands', '--group', 'bets', '--json'], tempDir()).json;
  assert.ok(group.commands.every((c) => c.group === 'Bets'));
});

test('a wrong call is refused before anything runs, with what would fix it', () => {
  const ws = lab();
  const typo = gluely(['bets', 'measure', 'clinic-email', '--n', '40', '--hit', '3', '--json'], ws);
  assert.equal(typo.code, 2);
  assert.deepEqual([typo.json.error.code, typo.json.error.did_you_mean, typo.json.error.fix], ['unknown_flag', '--hits', 'call']);
  assert.match(typo.json.error.usage, /^gluely bets measure <bet> --n <n> --hits <n>/);
  // The older commands refuse unknown flags too, where they used to drop them.
  assert.equal(gluely(['log', 'add', '--kind', 'decision', '--area', 'pricing', '--txt', 'x', '--json'], ws).json.error.did_you_mean, '--text');
  const sub = gluely(['bets', 'mesure', 'clinic-email', '--json'], ws);
  assert.deepEqual([sub.code, sub.json.error.code, sub.json.error.did_you_mean], [2, 'unknown_command', 'gluely bets measure']);
  assert.equal(gluely(['bet', '--json'], ws).json.error.did_you_mean, 'gluely bets');
  // Every missing input is named at once.
  const empty = gluely(['talk', 'add', '--json'], ws);
  assert.equal(empty.code, 2);
  assert.match(empty.json.error.message, /needs --with, --summary/);
  assert.match(gluely(['bets', 'close', '--json'], ws).json.error.message, /needs <bet>, --verdict, --why/);
  // A forgotten value is not read as the next flag's name, and a flag given twice is not silently merged.
  assert.match(gluely(['log', 'add', '--kind', 'decision', '--area', 'pricing', '--text', '--why', 'x', '--json'], ws).json.error.message, /--text needs a value/);
  assert.match(gluely(['bets', 'close', 'clinic-email', '--verdict', 'won', '--why', 'a', '--why', 'b', '--json'], ws).json.error.message, /--why was given twice/);
  // A flag that may repeat on one command is still taken once on another.
  assert.match(gluely(['bets', 'close', 'clinic-email', '--verdict', 'won', '--why', 'a', '--next', 'b', '--next', 'c', '--json'], ws).json.error.message, /--next was given 2 times/);
  assert.equal(ok(['bets', 'judge', 'clinic-email'], ws).status, 'running');
  assert.equal(gluely(['context', '--json'], ws).json.error.message, 'gluely context needs one of: check, version.');
  // Even an error from reading the line says which command it was and how it is called.
  const parse = gluely(['talk', 'add', '--with', 'customer', '--summary', '--json'], ws).json.error;
  assert.deepEqual([parse.command, /--summary <summary>/.test(parse.usage)], ['talk add', true]);
  assert.match(gluely(['talk', 'add', '--with customer', '--json'], ws).json.error.hint, /--with=<value>/);
  assert.match(gluely(['talk', 'add', '--with', 'team', '--summary', 'x', '--on', '2999-01-01', '--json'], ws).json.error.hint, /Today is \d{4}-\d{2}-\d{2}/);
  // The map can be drawn from the CLI alone: a persona is a command, and a segment that names a stranger says so.
  assert.match(ok(['segments', 'add', 'bakeries', '--buyer', 'owner-baker'], ws).warnings[0], /gluely personas add owner-baker/);
  assert.equal(ok(['personas', 'add', 'owner-baker', '--name', 'Owner', '--role', 'buyer', '--title', 'Owner | Founder'], ws).file, 'context/personas/owner-baker.md');
  assert.deepEqual(ok(['personas'], ws).by_role.buyer.includes('owner-baker'), true);
  // An agent can't call a win the numbers don't show.
  const early = gluely(['bets', 'close', 'clinic-email', '--verdict', 'won', '--why', 'It feels good', '--json'], ws);
  assert.deepEqual([early.code, early.json.error.code], [3, 'needs_a_person']);
  assert.equal(lines(ws, 'learning/measurements.jsonl'), 0);
  // Only a person approves, and the exit code says so.
  const approve = gluely(['cost', 'approve', 'anything', '--json'], ws);
  assert.deepEqual([approve.code, approve.json.error.fix], [3, 'person']);
  // A missing workspace is a call to fix, from anywhere, and --workspace fixes it.
  const elsewhere = tempDir();
  assert.equal(gluely(['next', '--json'], elsewhere).code, 2);
  assert.equal(gluely(['bets', '--workspace', ws, '--json'], elsewhere).json.bets[0].id, 'clinic-email');
  assert.equal(gluely(['bets', '--workspace', elsewhere, '--json'], elsewhere).json.error.code, 'no_workspace');
});

test('inputs can come as one JSON object, on the line, from a file or from stdin', () => {
  const ws = lab();
  const said = 'She said "it\'s fine", then asked: why is the export so slow?';
  const talk = piped(['talk', 'add', '--args', '-', '--json'], ws, JSON.stringify({ with: 'customer', summary: said, account: 'Pinewood (alias)', pain: ['slow export', 'no single sign-on'], next: 'send the export fix' }));
  assert.equal(talk.code, 0, talk.out + talk.err);
  assert.equal(talk.json.added.summary, said);
  assert.deepEqual(talk.json.added.pain, ['slow export', 'no single sign-on']);
  // Positionals by name, exactly as the MCP tool takes them, and underscores for dashes.
  const measured = ok(['bets', 'measure', '--args', '{"bet": "clinic-email", "n": 40, "hits": 3}'], ws);
  assert.deepEqual([measured.added.n, measured.added.hits], [40, 3]);
  fs.writeFileSync(path.join(ws, 'exports', 'bet.json'), JSON.stringify({ _: ['clinic-sms'], segment: 'clinics', channel: 'cold-email', metric: 'reply_rate', baseline: '3%', target: '12%', min_sample: 60, wild: true }));
  const placed = ok(['bets', 'new', '--args', '@exports/bet.json'], ws);
  assert.equal(placed.file, 'bets/clinic-sms.yaml');
  assert.match(fs.readFileSync(path.join(ws, 'bets/clinic-sms.yaml'), 'utf8'), /min_sample: 60[\s\S]*wild: true|wild: true[\s\S]*min_sample: 60/);
  // What is typed on the line wins over the JSON.
  assert.equal(ok(['bets', 'measure', 'clinic-email', '--hits', '1', '--args', '{"n": 10, "hits": 9}'], ws).added.hits, 1);
  // The same checks apply: an unknown key is an unknown flag.
  assert.equal(gluely(['bets', 'measure', '--args', '{"bet": "clinic-email", "n": 1, "hits": 0, "colour": "red"}', '--json'], ws).json.error.code, 'unknown_flag');
  assert.equal(gluely(['talk', 'add', '--args', '{not json', '--json'], ws).json.error.code, 'bad_args');
  assert.equal(gluely(['talk', 'add', '--args', '[1]', '--json'], ws).json.error.code, 'bad_args');
});

test('a dry run says what would be written and writes nothing', () => {
  const ws = lab();
  const clean = status(ws);
  const dry = ok(['talk', 'add', '--with', 'customer', '--summary', 'They want the export faster', '--pain', 'slow export', '--dry-run'], ws);
  assert.deepEqual([dry.dry_run, dry.written], [true, false]);
  assert.equal(dry.would_change.length, 1);
  assert.deepEqual([dry.would_change[0].file, dry.would_change[0].change, dry.would_change[0].lines], ['learning/talks.jsonl', 'created', 1]);
  assert.equal(dry.would_change[0].rows[0].summary, 'They want the export faster');
  // The copy carries the history, so the row is stamped with the real context version.
  assert.equal(dry.would_change[0].rows[0].context_version, ok(['context', 'version'], ws).version);
  assert.equal(dry.would_return.added.with, 'customer');
  assert.equal(status(ws), clean);
  assert.equal(lines(ws, 'learning/talks.jsonl'), 0);
  // A file that would be created is named, and is not there afterwards.
  const bet = ok(['bets', 'new', 'dry-bet', '--segment', 'clinics', '--channel', 'cold-email', '--metric', 'reply_rate', '--baseline', '3%', '--target', '12%', '--dry-run'], ws);
  assert.ok(bet.would_change.some((c) => c.file === 'bets/dry-bet.yaml' && c.change === 'created'));
  assert.ok(!JSON.stringify(bet).includes('gluely-dry-'), 'nothing points into the copy');
  assert.ok(!fs.existsSync(path.join(ws, 'bets/dry-bet.yaml')));
  // A mistake fails in a dry run exactly as it would for real.
  assert.equal(gluely(['bets', 'measure', 'clinic-email', '--n', '10', '--hits', '11', '--dry-run', '--json'], ws).code, 2);
  // A read has nothing to rehearse, and a run that calls outside tools has --plan instead.
  assert.ok(Array.isArray(ok(['bets', '--dry-run'], ws).bets));
  const run = gluely(['run', 'some-play', '--input', 'list.csv', '--dry-run', '--json'], ws);
  assert.deepEqual([run.code, run.json.error.code], [2, 'no_dry_run']);
  assert.match(run.json.error.hint, /--plan/);
  assert.equal(gluely(['cost', 'approve', 'x', '--dry-run', '--json'], ws).code, 3);
  assert.equal(status(ws), clean);
  assert.match(gluely(['talk', 'add', '--with', 'customer', '--summary', 'x', '--dry-run'], ws).out, /Dry run\. Nothing was written[\s\S]*learning\/talks\.jsonl would be created/);
});

test('a write named with --key lands once, however often it is retried', () => {
  const ws = lab();
  const first = ok(['bets', 'measure', 'clinic-email', '--n', '40', '--hits', '3', '--key', 'week-1'], ws);
  assert.equal(first.added.key, 'week-1');
  assert.equal(first.duplicate, undefined);
  const again = ok(['bets', 'measure', 'clinic-email', '--n', '40', '--hits', '3', '--key', 'week-1'], ws);
  assert.equal(again.duplicate, true);
  assert.equal(again.added.id, first.added.id);
  assert.equal(again.measured.n, 40, 'the retry did not count twice');
  assert.ok(!again.warnings.some((w) => /counts twice/.test(w)));
  assert.equal(lines(ws, 'learning/measurements.jsonl'), 1);
  // A key belongs to one ledger, so one name can tie a call's talk to its deal.
  ok(['talk', 'add', '--with', 'customer', '--summary', 'Signed after the demo', '--account', 'Oakpark', '--key', 'oakpark-call'], ws);
  ok(['revenue', 'add', '--type', 'won', '--account', 'Oakpark', '--amount', '900', '--key', 'oakpark-call'], ws);
  assert.equal(ok(['revenue', 'add', '--type', 'won', '--account', 'Oakpark', '--amount', '900', '--key', 'oakpark-call'], ws).duplicate, true);
  assert.deepEqual([lines(ws, 'learning/talks.jsonl'), lines(ws, 'learning/revenue.jsonl')], [1, 1]);
  // The decision log and the older ledgers take a key the same way.
  const log = ['log', 'add', '--kind', 'decision', '--area', 'pricing', '--text', 'Dropped the free tier', '--key', 'd1'];
  const logged = lines(ws, 'learning/log.jsonl');
  assert.equal(ok(log, ws).id, ok(log, ws).id);
  assert.equal(lines(ws, 'learning/log.jsonl'), logged + 1);
  // The same key with other numbers keeps the first row, and says the new ones were not saved.
  const other = ok(['bets', 'measure', 'clinic-email', '--n', '99', '--hits', '50', '--key', 'week-1'], ws);
  assert.deepEqual([other.duplicate, other.differs, other.added.n], [true, true, 40]);
  assert.match(other.note, /NOT saved/);
  assert.equal(again.differs, undefined);
  // Without a key nothing is guessed: the row is added, and the warning says the day counts twice.
  const twice = ok(['bets', 'measure', 'clinic-email', '--n', '40', '--hits', '3'], ws);
  assert.ok(twice.warnings.some((w) => /counts twice/.test(w)));
  assert.equal(lines(ws, 'learning/measurements.jsonl'), 2);
});

test('a batch is all or nothing, safe to send again, and can be rehearsed', () => {
  const ws = lab();
  const day = [
    { run: 'talk add', args: { with: 'customer', summary: 'Renewed, wants a faster export', account: 'Oakpark', pain: 'slow export' } },
    { run: 'revenue add', args: { type: 'won', account: 'Oakpark', amount: 900, channel: 'cold-email', bet: 'clinic-email' } },
    ['bets', 'measure', 'clinic-email', '--n', '40', '--hits', '3'],
    { run: 'log add', args: { kind: 'decision', area: 'pricing', text: 'Keep the yearly plan' } },
  ];
  const ndjson = (list) => list.map((item) => JSON.stringify(item)).join('\n');
  const had = lines(ws, 'learning/log.jsonl');
  const count = () => ['talks', 'revenue', 'measurements', 'log'].map((l) => lines(ws, `learning/${l}.jsonl`) - (l === 'log' ? had : 0));

  // One bad command, and none of the good ones before it is written.
  const broken = piped(['batch', '--json'], ws, ndjson([...day.slice(0, 2), { run: 'bets measure', args: { bet: 'no-such-bet', n: 1, hits: 0 } }, day[3]]));
  assert.equal(broken.code, 2, broken.out);
  assert.deepEqual([broken.json.ok, broken.json.written, broken.json.ran, broken.json.total], [false, false, 3, 4]);
  assert.equal(broken.json.results[2].error.code, 'unknown_bet');
  assert.deepEqual(count(), [0, 0, 0, 0]);

  const dry = piped(['batch', '--dry-run', '--json'], ws, ndjson(day));
  assert.deepEqual([dry.json.ok, dry.json.written, dry.json.dry_run], [true, false, true]);
  assert.deepEqual(dry.json.would_change.map((c) => c.file), ['learning/log.jsonl', 'learning/measurements.jsonl', 'learning/revenue.jsonl', 'learning/talks.jsonl']);
  assert.deepEqual(count(), [0, 0, 0, 0]);

  const sent = piped(['batch', '--key', 'day-1', '--by', 'test-agent', '--json'], ws, ndjson(day));
  assert.equal(sent.code, 0, sent.out + sent.err);
  assert.deepEqual([sent.json.ok, sent.json.written, sent.json.failed], [true, true, 0]);
  assert.deepEqual(sent.json.results.map((r) => r.run), ['talk add', 'revenue add', 'bets measure', 'log add']);
  assert.deepEqual([sent.json.results[0].data.added.key, sent.json.results[0].data.added.by], ['day-1:1', 'test-agent']);
  assert.deepEqual(count(), [1, 1, 1, 1]);
  // The same batch again, under the same key, adds nothing.
  const resent = piped(['batch', '--key', 'day-1', '--json'], ws, `# the day, sent twice\n${ndjson(day)}\n`);
  assert.ok(resent.json.results.every((r) => r.data.duplicate === true));
  assert.deepEqual([resent.json.ok, resent.json.written], [true, false]);
  assert.deepEqual(count(), [1, 1, 1, 1]);

  // --keep-going writes what works, and one JSON list is read like lines.
  fs.writeFileSync(path.join(ws, 'exports', 'mixed.json'), JSON.stringify([{ run: 'talk add', args: { with: 'nobody', summary: 'x' } }, { run: 'gluely talk add', args: { with: 'prospect', summary: 'Asked for a pilot' } }]));
  const mixed = gluely(['batch', 'exports/mixed.json', '--keep-going', '--json'], ws);
  assert.deepEqual([mixed.code, mixed.json.written, mixed.json.failed, mixed.json.results[0].error.code], [2, true, 1, 'bad_with']);
  assert.equal(lines(ws, 'learning/talks.jsonl'), 2);

  // An approval never rides along in a batch, and a broken line is named.
  assert.equal(piped(['batch', '--json'], ws, ndjson([{ run: 'cost approve', args: { play: 'x' } }])).json.error.code, 'not_in_batch');
  assert.match(piped(['batch', '--json'], ws, '{"run": "next"}\n{oops').json.error.message, /Line 2 is not valid JSON/);
  assert.equal(piped(['batch', '--json'], ws, '').json.error.code, 'empty_batch');
});

test('an agent can ask for less, set its defaults once, and is told who each item waits on', () => {
  const ws = lab();
  ok(['bets', 'measure', 'clinic-email', '--n', '40', '--hits', '3'], ws);
  assert.deepEqual(Object.keys(ok(['bets', 'judge', 'clinic-email', '--pick', 'verdict,measured.n'], ws)), ['verdict', 'measured.n']);
  assert.deepEqual(ok(['bets', '--pick', 'bets.id'], ws)['bets.id'], ['clinic-email']);
  // --pick alone means JSON, and a field that is not there is named with the ones that are.
  assert.equal(gluely(['bets', 'judge', 'clinic-email', '--pick', 'verdict'], ws).json.verdict, ok(['bets', 'judge', 'clinic-email'], ws).verdict);
  // A field that is not there is said, never an error: the command has already run, and may have written.
  const missing = gluely(['bets', 'judge', 'clinic-email', '--pick', 'verdikt,status'], ws);
  assert.deepEqual([missing.code, missing.json.verdikt, missing.json.status, missing.json._missing], [0, null, 'running', ['verdikt']]);
  assert.ok(missing.json._has.includes('verdict'));
  assert.equal(ok(['bets', '--pick', 'bets.0.id'], ws)['bets.0.id'], 'clinic-email');
  assert.equal(ok(['bets', 'judge'], ws).bets[0].bet, 'clinic-email', 'no bet named means every running bet');
  // GLUELY_JSON and GLUELY_BY are set once for a whole session.
  const env = { GLUELY_JSON: '1', GLUELY_BY: 'claude-code/test' };
  const talk = gluely(['talk', 'add', '--with', 'team', '--summary', 'Stand-up'], ws, env);
  assert.equal(talk.json.added.by, 'claude-code/test');
  assert.equal(gluely(['nope'], ws, env).json.error.code, 'unknown_command');
  assert.equal(gluely(['--version'], ws, env).json.version, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version);

  const next = ok(['next'], ws);
  assert.ok(next.items.length && next.items.every((i) => ['agent', 'person', 'both'].includes(i.who) && i.how && i.command));
  const brief = ok(['brief'], ws);
  assert.equal(brief.company.name, 'Acme');
  assert.ok(brief.rules.length >= 6 && brief.loop.length && brief.how_to_call.exit_codes[3]);
  assert.deepEqual(brief.waiting, next.items.slice(0, 8));
  // Every command the brief names is a real one.
  const named = [...brief.loop.map((s) => s.run), ...brief.questions.map((q) => q.run), ...brief.waiting.map((w) => w.command)];
  for (const line of named) {
    const [, name, ...rest] = line.split(/\s+/);
    assert.ok(resolve(name, rest.filter((w) => /^[a-z-]+$/.test(w)).slice(0, 1)), `the brief names "${line}"`);
  }
  assert.match(gluely(['brief'], ws).out, /## Rules[\s\S]*## Waiting now[\s\S]*## The loop/);
  // Outside a workspace the brief still answers, and says how to get one.
  const outside = gluely(['brief', '--json'], tempDir());
  assert.deepEqual([outside.code, outside.json.workspace], [0, null]);
  assert.match(outside.json.next, /gluely init/);
});

test('what an audit broke stays fixed', () => {
  const ws = lab();
  const clean = status(ws);
  // A dry run asked for inside the JSON is a dry run, with a dash or an underscore.
  for (const flag of ['dry-run', 'dry_run']) {
    const dry = ok(['talk', 'add', '--args', JSON.stringify({ with: 'user', summary: 'asked in JSON', [flag]: true })], ws);
    assert.deepEqual([dry.dry_run, dry.written], [true, false]);
  }
  assert.equal(lines(ws, 'learning/talks.jsonl'), 0);
  // One command in a batch can't be a dry run on its own, and a line of plain words is a command.
  assert.match(piped(['batch', '--json'], ws, JSON.stringify({ run: 'talk add', args: { with: 'user', summary: 'x', 'dry-run': true } })).json.error.message, /covers the whole batch/);
  const words = piped(['batch', '--json'], ws, '["talk", "add", "--with", "user", "--summary", "from a list of words"]');
  assert.deepEqual([words.code, words.json.written], [0, true]);
  // A failed batch has the same error shape as any failed call.
  const failed = piped(['batch', '--json'], ws, JSON.stringify({ run: 'talk add', args: { with: 'nobody', summary: 'x' } })).json;
  assert.deepEqual([failed.ok, failed.error.code, failed.error.fix, failed.error.failed_at], [false, 'batch_failed', 'call', 1]);
  // A file a command writes on request goes into exports/ and nowhere else.
  for (const out of ['workspace.yaml', '.git/hooks/pre-commit', 'learning/talks.jsonl', 'exports', '../x.ndjson']) {
    assert.equal(gluely(['export', '--out', out, '--json'], ws).json.error.code, 'bad_path', out);
    assert.equal(gluely(['dashboard', '--out', out, '--json'], ws).json.error.code, 'bad_path', out);
  }
  assert.equal(ok(['export', '--out', 'exports/all.ndjson'], ws).file, path.join('exports', 'all.ndjson'));
  assert.ok(fs.readFileSync(path.join(ws, 'workspace.yaml'), 'utf8').includes('Acme'));
  assert.equal(gluely(['log', 'promote', 'log-000000', '--to', '../outside.md', '--json'], ws).json.error.code, 'bad_path');
  // A workspace named by hand that isn't one is refused, for a write, a read and the brief.
  const nowhere = path.join(tempDir(), 'nope');
  for (const call of [['talk', 'add', '--with', 'user', '--summary', 'x'], ['scoreboard'], ['brief'], ['doctor']]) {
    const r = gluely([...call, '--json'], ws, { GLUELY_WORKSPACE: nowhere });
    assert.deepEqual([r.code, r.json.error.code], [2, 'no_workspace'], call.join(' '));
  }
  assert.ok(!fs.existsSync(nowhere));
  assert.equal(gluely(['talk', 'add', '--args', '@exports', '--json'], ws).json.error.code, 'missing_file');
  // An unknown flag is an unknown flag wherever it sits, and a number is plain digits.
  assert.equal(gluely(['talk', '--bogus', '--json'], ws).json.error.code, 'unknown_flag');
  assert.equal(gluely(['talk', '--json', '--bogus'], ws).json.error.code, 'unknown_flag');
  for (const n of ['1e308', '0x10', 'abc', '-1']) assert.equal(gluely(['talk', 'list', '--limit', n, '--json'], ws).json.error.code, 'bad_number', n);
  assert.equal(gluely(['bets', 'measure', 'clinic-email', '--n', '10.5', '--hits', '1', '--json'], ws).json.error.code, 'bad_number');
  // Retracting twice is retracting once.
  const row = ok(['bets', 'measure', 'clinic-email', '--n', '10', '--hits', '1'], ws).added.id;
  assert.equal(ok(['retract', row, '--why', 'wrong week'], ws).already, undefined);
  assert.equal(ok(['retract', row, '--why', 'wrong week'], ws).already, true);
  assert.equal(lines(ws, 'learning/measurements.jsonl'), 2);
  // The usual disguises of an address are seen through, and a long text with no spaces is quick.
  for (const text of ['mira＠fernwick.example', 'mira [at] fernwick.example', 'mira%40fernwick.example', 'mi​ra@fernwick.example', 'see lnkd.in/abc123']) {
    assert.equal(gluely(['talk', 'add', '--with', 'user', '--summary', text, '--json'], ws).json.error.code, 'personal_data', text);
  }
  const started = Date.now();
  assert.equal(piped(['talk', 'add', '--args', '-', '--dry-run', '--json'], ws, JSON.stringify({ with: 'user', summary: 'x'.repeat(300000) })).code, 0);
  assert.ok(Date.now() - started < 8000, 'a long unbroken text is checked in a blink');
  // Drawn for a person, logged text can't retitle the terminal or clear the screen.
  const drawn = gluely(['talk', 'add', '--with', 'user', '--summary', 'hello\u001b]0;owned\u0007\u001b[2J there', '--dry-run'], ws).out;
  assert.ok(!drawn.includes('\u001b]') && !drawn.includes('\u001b[2J'));
  assert.equal(gluely(['commands', 'bets measure', '--json'], ws).json.command, 'bets measure');
  assert.equal(status(ws).includes('workspace.yaml'), false);
  assert.ok(clean !== undefined);
});
