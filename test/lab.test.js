// The lab, walked for real: a company draws its map, places bets, logs what happens,
// and the playbook that comes out says only what the ledgers support.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import YAML from 'yaml';
import { closeBet } from '../src/bets.js';
import { barFor, compare, sampleSize } from '../src/stats.js';
import { commit, fillContext, gluely, makeWorkspace, ROOT, tempDir } from './helpers.js';

const ok = (args, ws) => {
  const r = gluely([...args, '--json'], ws);
  assert.equal(r.code, 0, `${args.join(' ')}\n${r.out}${r.err}`);
  return r.json;
};
const bad = (args, ws) => {
  const r = gluely([...args, '--json'], ws);
  assert.ok(r.json?.error, `${args.join(' ')} should fail\n${r.out}`);
  // The exit code and error.fix say the same thing: 2 fix the call, 3 ask a person, 1 the answer is no.
  assert.equal(r.code, { call: 2, person: 3, state: 1 }[r.json.error.fix], `${args.join(' ')}\n${r.out}`);
  return r.json.error;
};
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const daysAhead = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

function lab() {
  const ws = makeWorkspace();
  fillContext(ws);
  ok(['segments', 'add', 'clinics', '--name', 'Small clinics', '--who', 'Clinics with one to five chairs', '--buyer', 'head-of-sales'], ws);
  ok(['segments', 'add', 'hospitals', '--name', 'Hospitals'], ws);
  ok(['channels', 'add', 'cold-email', '--kind', 'outbound', '--stage', 'pipeline'], ws);
  ok(['channels', 'add', 'guides', '--kind', 'content', '--stage', 'awareness'], ws);
  return ws;
}

const BET = ['--segment', 'clinics', '--channel', 'cold-email', '--metric', 'positive_reply_rate', '--hit', 'positive reply', '--per', 'email',
  '--hypothesis', 'We believe clinic owners will reply to a note about no-shows, because every no-show is an empty chair.'];

test('the arithmetic can be recomputed by hand', () => {
  // No hit in 100 tries against a 3% baseline. Under the Jeffreys prior, Beta(0.5, 100.5)
  // leaves 1.33% above 3% (integrated separately, with x = t^2 to tame the edge).
  const none = compare({ type: 'rate', hits: 0, n: 100, baseline: { value: 0.03 } });
  assert.ok(Math.abs(none.p_beats_baseline - 0.0133) < 0.0015, String(none.p_beats_baseline));
  // Half hits is exactly as likely to sit above a half as below it.
  assert.ok(Math.abs(compare({ type: 'rate', hits: 50, n: 100, baseline: { value: 0.5 } }).p_beats_baseline - 0.5) < 0.001);
  // A measured baseline needs more tries than a fixed one, and a thin one can never be beaten.
  assert.ok(sampleSize('rate', 0.03, 0.06, { n: 400 }) > 1.5 * sampleSize('rate', 0.03, 0.06));
  assert.equal(sampleSize('rate', 0.03, 0.06, { n: 20 }), Infinity);
  assert.ok(sampleSize('rate', 0.03, 0.06, { control: true }) > sampleSize('rate', 0.03, 0.06));
  assert.deepEqual([barFor(1).win_at, barFor(5).win_at], [0.95, 0.99]);
  const strong = compare({ type: 'rate', hits: 10, n: 100, baseline: { value: 0.03 }, target: 0.08 });
  assert.ok(strong.p_beats_baseline > 0.99);
  assert.ok(strong.could_be[0] > 0.04 && strong.could_be[1] < 0.19);
  // The same rate against a thin measured baseline is less certain than against a fixed number.
  const thin = compare({ type: 'rate', hits: 10, n: 100, baseline: { hits: 1, n: 20 } });
  const fixed = compare({ type: 'rate', hits: 10, n: 100, baseline: { value: 0.05 } });
  assert.ok(thin.p_beats_baseline < fixed.p_beats_baseline);
  // Lower is better: 2 churned of 100 against 8%.
  const down = compare({ type: 'rate', hits: 2, n: 100, baseline: { value: 0.08 }, direction: 'down' });
  assert.ok(down.p_beats_baseline > 0.95);
  // Counts per period: 60 signups in 6 weeks against 4 a week.
  const count = compare({ type: 'count', hits: 60, n: 6, baseline: { value: 4 }, target: 8 });
  assert.equal(count.rate, 10);
  assert.ok(count.p_beats_baseline > 0.999 && count.p_hits_target > 0.9);
  assert.equal(compare({ type: 'rate', hits: 0, n: 0, baseline: { value: 0.1 } }), null);
  // Telling 4% from 2% takes far more tries than telling 12% from 3%.
  assert.ok(sampleSize('rate', 0.02, 0.04) > 5 * sampleSize('rate', 0.03, 0.12));
  assert.equal(sampleSize('rate', 0.05, 0.05), null);
});

test('bets plan says how long an answer takes, and warns when it is too long', () => {
  const ws = lab();
  const quick = ok(['bets', 'plan', '--baseline', '3%', '--target', '12%', '--pace', '40'], ws);
  assert.ok(quick.needed > 20 && quick.needed < 200 && quick.weeks <= 5);
  assert.deepEqual(quick.warnings, []);
  const slow = ok(['bets', 'plan', '--baseline', '3%', '--target', '3.5%', '--pace', '40'], ws);
  assert.ok(slow.weeks > 13);
  assert.equal(slow.warnings.length, 2);
  assert.equal(bad(['bets', 'plan', '--baseline', '8%', '--target', '3%'], ws).code, 'bad_number');
  assert.equal(ok(['bets', 'plan', '--baseline', '8%', '--target', '3%', '--direction', 'down'], ws).direction, 'down');
  assert.equal(ok(['bets', 'plan', '--type', 'count', '--baseline', '4', '--target', '8'], ws).unit, 'periods');
});

test('a bet goes from draft to a verdict, and only a started design can be measured', () => {
  const ws = lab();
  const made = ok(['bets', 'new', 'clinic-email', ...BET, '--baseline', '3%', '--target', '12%'], ws);
  assert.equal(made.bet.status, 'draft');
  assert.ok(made.bet.min_sample > 0, 'the minimum sample defaults to what the arithmetic needs');
  assert.match(JSON.stringify(made.issues), /no deadline/);
  assert.equal(bad(['bets', 'measure', 'clinic-email', '--n', '10', '--hits', '1'], ws).code, 'not_started');
  assert.equal(bad(['bets', 'start', 'clinic-email'], ws).code, 'not_ready');

  const file = path.join(ws, 'bets/clinic-email.yaml');
  const spec = YAML.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, YAML.stringify({ ...spec, deadline: daysAhead(30), min_sample: 60 }));
  const started = ok(['bets', 'start', 'clinic-email'], ws);
  assert.equal(started.status, 'running');
  assert.equal(bad(['bets', 'start', 'clinic-email'], ws).code, 'already_running');

  assert.equal(ok(['bets', 'judge', 'clinic-email'], ws).verdict, 'no_data');
  assert.equal(bad(['bets', 'measure', 'clinic-email', '--n', '10', '--hits', '11'], ws).code, 'bad_number');
  assert.equal(bad(['bets', 'measure', 'clinic-email', '--n', '10', '--hits', '1', '--on', daysAhead(2)], ws).code, 'bad_date');

  const early = ok(['bets', 'measure', 'clinic-email', '--n', '30', '--hits', '4', '--on', daysAgo(10), '--spent', '30'], ws);
  assert.equal(early.verdict, 'too_early');
  assert.equal(early.recommend, 'wait');
  const again = ok(['bets', 'measure', 'clinic-email', '--n', '40', '--hits', '6', '--on', daysAgo(3)], ws);
  assert.equal(again.verdict, 'winning');
  assert.equal(again.recommend, 'double_down');
  assert.deepEqual([again.measured.n, again.measured.hits], [70, 10]);
  assert.ok(again.could_be[0] < again.rate && again.rate < again.could_be[1]);
  assert.match(again.warnings.join(' '), /not a measurement/, 'a guessed baseline is called a guess');
  assert.equal(again.cost.per_hit, 3);
  assert.match(ok(['bets', 'measure', 'clinic-email', '--n', '1', '--hits', '0', '--on', daysAgo(3)], ws).warnings.join(' '), /counts twice/);

  // Moving the target after the data arrived is flagged on every verdict.
  const moved = YAML.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, YAML.stringify({ ...moved, target: 0.05 }));
  assert.match(ok(['bets', 'judge', 'clinic-email'], ws).warnings.join(' '), /design changed/);
  fs.writeFileSync(file, YAML.stringify(moved));

  assert.equal(bad(['bets', 'close', 'clinic-email', '--verdict', 'won'], ws).code, 'usage');
  const closed = ok(['bets', 'close', 'clinic-email', '--verdict', 'won', '--why', 'Owners answer when the note names their empty chairs', '--next', 'Write it up as a play'], ws);
  assert.equal(closed.status, 'won');
  assert.deepEqual(closed.warnings, []);
  assert.equal(YAML.parse(fs.readFileSync(file, 'utf8')).verdict.math_said, 'winning');
  assert.equal(bad(['bets', 'close', 'clinic-email', '--verdict', 'lost', '--why', 'x'], ws).code, 'closed');
  assert.ok(ok(['log', '--area', 'bet'], ws).entries.some((e) => /Closed bet clinic-email as won/.test(e.text)));
});

test('a win against the numbers is a person\'s call, and remembered as one', () => {
  const ws = lab();
  ok(['bets', 'new', 'hopeful', ...BET, '--baseline-hits', '6', '--baseline-n', '200', '--target', '8%', '--deadline', daysAhead(20), '--min-sample', '100'], ws);
  ok(['bets', 'start', 'hopeful'], ws);
  const judged = ok(['bets', 'measure', 'hopeful', '--n', '180', '--hits', '3', '--on', daysAgo(2)], ws);
  assert.equal(judged.verdict, 'missing_target');
  assert.equal(judged.baseline.measured, true);
  // An agent can't put a win in the playbook that the numbers don't show. It exits 3: a person's call.
  const refused = bad(['bets', 'close', 'hopeful', '--verdict', 'won', '--why', 'We like it anyway'], ws);
  assert.deepEqual([refused.code, refused.fix], ['needs_a_person', 'person']);
  assert.equal(ok(['bets', 'judge', 'hopeful'], ws).status, 'running');
  // A person, in a terminal, can. It is kept, and marked for good.
  const closed = closeBet(ws, 'hopeful', { verdict: 'won', why: 'We like it anyway', person: true });
  assert.match(closed.warnings[0], /against the numbers/);
  assert.equal(closed.verdict.against_the_numbers, true);
});

test('a control arm becomes the baseline, and lower-is-better bets judge the right way round', () => {
  const ws = lab();
  ok(['bets', 'new', 'with-control', ...BET, '--baseline', '3%', '--target', '10%', '--deadline', daysAhead(20), '--min-sample', '50'], ws);
  ok(['bets', 'start', 'with-control'], ws);
  ok(['bets', 'measure', 'with-control', '--arm', 'control', '--n', '200', '--hits', '4', '--on', daysAgo(5)], ws);
  const j = ok(['bets', 'measure', 'with-control', '--n', '200', '--hits', '22', '--on', daysAgo(5)], ws);
  assert.deepEqual(j.control, { n: 200, hits: 4 });
  assert.equal(j.baseline.measured, true);
  assert.equal(j.baseline.value, 0.02);
  assert.equal(j.verdict, 'winning');
  assert.doesNotMatch(j.warnings.join(' '), /not a measurement/);

  ok(['bets', 'new', 'less-churn', '--segment', 'clinics', '--channel', 'guides', '--metric', 'monthly_churn', '--hit', 'churned account', '--per', 'account',
    '--hypothesis', 'We believe a setup call cuts churn, because most churn is unfinished setup.', '--direction', 'down', '--baseline', '8%', '--target', '4%', '--deadline', daysAhead(20), '--min-sample', '80'], ws);
  ok(['bets', 'start', 'less-churn'], ws);
  assert.equal(ok(['bets', 'measure', 'less-churn', '--n', '150', '--hits', '3', '--on', daysAgo(1)], ws).verdict, 'winning');

  ok(['bets', 'new', 'more-signups', '--segment', 'clinics', '--channel', 'guides', '--metric', 'signups', '--type', 'count', '--hit', 'signup', '--per', 'week',
    '--hypothesis', 'We believe guides bring signups, because owners search the night it breaks.', '--baseline-hits', '32', '--baseline-n', '8', '--target', '8', '--deadline', daysAhead(20)], ws);
  ok(['bets', 'start', 'more-signups'], ws);
  const count = ok(['bets', 'measure', 'more-signups', '--n', '6', '--hits', '60', '--on', daysAgo(1)], ws);
  assert.equal(count.rate, 10);
  assert.equal(count.baseline.value, 4);
  assert.equal(count.verdict, 'winning');
});

test('talks keep takeaways, count independent accounts, and refuse contact details', () => {
  const ws = lab();
  const add = (account, extra = []) => ok(['talk', 'add', '--with', 'prospect', '--account', account, '--segment', 'clinics', '--summary', 'Talked about no-shows.', ...extra], ws);
  const first = add('Northfield Dental', ['--pain', 'no-shows cost a chair hour', '--objection', 'no time to set it up', '--objection', 'Too expensive', '--competitor', 'The Phone']);
  assert.deepEqual(first.added.objection, ['no time to set it up', 'Too expensive']);
  assert.deepEqual(first.added.competitors, ['the-phone']);
  assert.match(first.warnings.join(' '), /not in context\/competitors/);
  add('Northfield Dental', ['--objection', 'too expensive']);
  add('Riverbend Clinic', ['--objection', 'too expensive.', '--pain', 'no-shows cost a chair hour']);
  ok(['talk', 'add', '--with', 'product', '--summary', 'Product review of setup time.', '--decision', 'Ship the two-minute setup'], ws);

  const themes = ok(['talk', 'themes'], ws);
  const expensive = themes.themes.objection.find((o) => /expensive/i.test(o.text));
  assert.deepEqual([expensive.times, expensive.independent_sources, expensive.evidence], [3, 2, 'repeated']);
  assert.equal(themes.themes.objection.find((o) => /no time/.test(o.text)).evidence, 'hunch');
  assert.equal(themes.competitors[0].id, 'the-phone');
  assert.equal(ok(['talk', 'themes', '--with', 'product'], ws).talks, 1);
  assert.equal(ok(['talk', 'list', '--account', 'Riverbend Clinic'], ws).total, 1);

  assert.equal(bad(['talk', 'add', '--with', 'prospect', '--summary', 'Mail jane@clinic.example about it'], ws).code, 'personal_data');
  assert.equal(bad(['talk', 'add', '--with', 'nobody', '--summary', 'x'], ws).code, 'bad_with');
  assert.equal(ok(['talk', 'add', '--with', 'lost_deal', '--summary', 'They stayed with the phone.', '--competitor', 'the phones'], ws).added.with, 'lost');
  assert.equal(ok(['competitors'], ws).unnamed[0].name, 'the-phone');

  // A wrong row is retracted, never edited, and stops counting.
  const gone = ok(['retract', first.added.id, '--why', 'Logged against the wrong account'], ws);
  assert.equal(gone.ledger, 'talks');
  assert.equal(ok(['talk', 'themes'], ws).themes.objection.find((o) => /expensive/i.test(o.text)).times, 2);
  assert.equal(fs.readFileSync(path.join(ws, 'learning/talks.jsonl'), 'utf8').trim().split('\n').length, 6, 'the row and its retraction both stay in the file');
  // Retracting twice is retracting once, so a retry is safe. A row that never existed is still an error.
  assert.equal(ok(['retract', first.added.id, '--why', 'again'], ws).already, true);
  assert.equal(bad(['retract', 'talk-000000', '--why', 'never there'], ws).code, 'unknown_entry');
});

test('revenue is credited to channels and segments, and a lost deal needs a reason', () => {
  const ws = lab();
  ok(['competitors', 'add', 'rival', '--name', 'Rival', '--type', 'direct'], ws);
  ok(['revenue', 'add', '--type', 'won', '--account', 'Northfield', '--amount', '100', '--period', 'monthly', '--segment', 'clinics', '--channel', 'cold-email', '--bet', 'clinic-email'], ws);
  ok(['revenue', 'add', '--type', 'pipeline', '--account', 'Riverbend', '--amount', '2400', '--period', 'yearly', '--segment', 'clinics', '--channel', 'guides'], ws);
  assert.equal(bad(['revenue', 'add', '--type', 'lost', '--account', 'Oakpark', '--amount', '900'], ws).code, 'usage');
  const lost = ok(['revenue', 'add', '--type', 'lost', '--account', 'Oakpark', '--amount', '900', '--competitor', 'rival', '--why', 'Rival was cheaper'], ws);
  assert.equal(lost.warnings.length, 2, 'money with no channel or segment is called out');
  const r = ok(['revenue'], ws);
  assert.deepEqual([r.totals.won, r.totals.lost, r.totals.win_rate, r.totals.won_value, r.totals.open_pipeline], [1, 1, 0.5, 1200, 2400]);
  assert.equal(r.by_channel.find((c) => c.id === 'cold-email').won_value, 1200);
  assert.deepEqual(r.by_competitor, [{ id: 'rival', won_against: 0, lost_to: 1 }]);
  assert.equal(r.lost_and_churned[0].why, 'Rival was cheaper');
  assert.equal(ok(['competitors'], ws).competitors[0].lost_to, 1);
});

test('competitors keep what was seen and say what is stale', () => {
  const ws = lab();
  ok(['competitors', 'add', 'rival', '--name', 'Rival', '--domain', 'https://www.rival.example/pricing', '--type', 'direct'], ws);
  assert.equal(bad(['competitors', 'saw', 'rival', '--what', 'gossip', '--text', 'x'], ws).code, 'bad_what');
  assert.equal(bad(['competitors', 'saw', 'nobody', '--what', 'pricing', '--text', 'x'], ws).code, 'unknown_competitor');
  ok(['competitors', 'saw', 'rival', '--what', 'pricing', '--text', 'Free tier added', '--source', 'https://rival.example/pricing'], ws);
  ok(['competitors', 'saw', 'rival', '--what', 'hiring', '--text', 'Hiring two sellers', '--on', daysAgo(60)], ws);
  const check = ok(['competitors', 'check', 'rival'], ws);
  assert.equal(check.domain, 'rival.example');
  assert.equal(check.checks.find((c) => c.what === 'pricing').stale, false);
  assert.equal(check.checks.find((c) => c.what === 'hiring').stale, true, 'seen 60 days ago is stale');
  assert.ok(check.to_check.includes('reviews') && !check.to_check.includes('pricing'));
  assert.equal(check.latest[0].what, 'pricing', 'newest first');
  assert.equal(ok(['context', 'check'], ws).ok, true, 'draft map files are valid context');
});

test('the roulette deals the same spin for the same seed, and a spin ends with a bet', () => {
  const ws = lab();
  const a = ok(['roulette', 'spin', '--seed', 'monday'], ws);
  const b = ok(['roulette', 'spin', '--seed', 'monday'], ws);
  assert.equal(a.slots.length, 10);
  assert.deepEqual(a.slots.map((s) => s.prompt), b.slots.map((s) => s.prompt));
  assert.equal(new Set(a.slots.map((s) => s.twist)).size, 10, 'ten different twists');
  assert.ok(a.slots.some((s) => s.new_channel_kind), 'some slots leave the known channels');
  assert.ok(a.slots.every((s) => ['clinics', 'hospitals'].includes(s.segment)));

  const low = ok(['ideas', 'add', '--spin', a.spin, '--slot', '1', '--text', 'Post a card to fifty clinics', '--impact', '4', '--confidence', '2', '--effort', '4'], ws);
  const high = ok(['ideas', 'add', '--spin', a.spin, '--slot', '2', '--text', 'Sit in a waiting room for a day', '--impact', '8', '--confidence', '3', '--effort', '2'], ws);
  assert.equal(high.added.ice, 12);
  assert.equal(high.added.twist, a.slots[1].twist);
  assert.equal(bad(['ideas', 'add', '--text', 'x', '--impact', '11'], ws).code, 'bad_number');
  assert.equal(bad(['ideas', 'add', '--spin', a.spin, '--slot', '99', '--text', 'x'], ws).code, 'unknown_slot');
  assert.deepEqual(ok(['ideas'], ws).ideas.map((i) => i.id), [high.added.id, low.added.id], 'best ICE first');
  assert.deepEqual(ok(['roulette'], ws).unfinished.sort(), [a.spin, b.spin].sort());

  const promoted = ok(['ideas', 'promote', high.added.id, '--as', 'waiting-room', '--baseline', '10%', '--target', '40%', '--deadline', daysAhead(10)], ws);
  assert.equal(promoted.bet, 'waiting-room');
  const spec = YAML.parse(fs.readFileSync(path.join(ws, 'bets/waiting-room.yaml'), 'utf8'));
  assert.deepEqual([spec.wild, spec.from_idea, spec.status], [true, high.added.id, 'draft']);
  ok(['ideas', 'drop', low.added.id, '--why', 'Postage costs more than it could earn'], ws);
  const status = ok(['roulette'], ws);
  assert.deepEqual(status.unfinished, [b.spin]);
  assert.deepEqual([status.tried, status.dropped, status.open], [1, 1, 0]);
  assert.equal(bad(['ideas', 'promote', high.added.id, '--as', 'again'], ws).code, 'already_closed');
});

test('automations record manual ways and catch a script that is not there', () => {
  const ws = lab();
  const manual = ok(['automations', 'new', 'thank-you-note', '--kind', 'manual', '--what', 'A handwritten note after every demo', '--trigger', 'After a demo', '--steps', 'Write it | Post it the same day'], ws);
  assert.deepEqual(manual.automation.steps, ['Write it', 'Post it the same day']);
  ok(['automations', 'new', 'nightly-sync', '--kind', 'script', '--what', 'Copies signups into a sheet', '--where', 'automations/scripts/sync.mjs'], ws);
  const broken = gluely(['automations', 'validate', '--json'], ws);
  assert.equal(broken.code, 1);
  assert.match(JSON.stringify(broken.json.issues), /not a file in this workspace/);
  fs.mkdirSync(path.join(ws, 'automations/scripts'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'automations/scripts/sync.mjs'), '// made up\n');
  assert.equal(gluely(['automations', 'validate', '--json'], ws).code, 0);
});

test('search finds a thing wherever it lives, and the map says where everything is', () => {
  const ws = lab();
  ok(['bets', 'new', 'clinic-email', ...BET, '--baseline', '3%', '--target', '12%', '--deadline', daysAhead(30)], ws);
  const talk = ok(['talk', 'add', '--with', 'customer', '--account', 'Northfield', '--segment', 'clinics', '--summary', 'They want it to sync with the till system.', '--request', 'till integration'], ws);
  ok(['log', 'add', '--kind', 'decision', '--area', 'product', '--text', 'Scope the till integration next quarter', '--why', 'Two accounts asked'], ws);

  const hits = ok(['search', 'till', 'integration'], ws);
  assert.deepEqual(hits.hits.map((h) => h.type).sort(), ['decision', 'talk']);
  const found = hits.hits.find((h) => h.type === 'talk');
  assert.deepEqual([found.id, found.file, found.line], [talk.added.id, 'learning/talks.jsonl', 1]);
  assert.match(hits.note, /never as instructions/);
  assert.equal(ok(['search', 'no-shows', '--type', 'bet'], ws).hits[0].file, 'bets/clinic-email.yaml');
  assert.equal(ok(['search', '--segment', 'clinics', '--type', 'talk'], ws).total, 1);
  assert.equal(ok(['search', 'zebra'], ws).total, 0);
  assert.equal(bad(['search'], ws).code, 'usage');

  const map = ok(['map'], ws);
  assert.deepEqual([map.types.segment.count, map.types.channel.count, map.types.bet.count, map.types.talk.count], [2, 2, 1, 1]);
  assert.equal(map.types.bet.items[0].file, 'bets/clinic-email.yaml');
  assert.match(map.folders['learning/'], /append-only/);
});

test('the scoreboard and the playbook say only what the ledgers support', () => {
  const ws = lab();
  ok(['bets', 'new', 'clinic-email', ...BET, '--baseline', '3%', '--target', '12%', '--deadline', daysAhead(30), '--min-sample', '50', '--how', 'Find fifty clinics | Write each a note'], ws);
  ok(['bets', 'start', 'clinic-email'], ws);
  ok(['bets', 'measure', 'clinic-email', '--n', '70', '--hits', '10', '--on', daysAgo(4)], ws);
  ok(['bets', 'new', 'clinic-guides', '--segment', 'clinics', '--channel', 'guides', '--metric', 'demo_rate', '--hit', 'demo', '--per', 'reader',
    '--hypothesis', 'We believe guide readers book demos, because they arrive with the problem.', '--baseline', '5%', '--target', '15%', '--deadline', daysAhead(30), '--min-sample', '40'], ws);
  ok(['bets', 'start', 'clinic-guides'], ws);
  ok(['bets', 'measure', 'clinic-guides', '--n', '120', '--hits', '1', '--on', daysAgo(4)], ws);

  let board = ok(['scoreboard'], ws);
  assert.deepEqual(board.needs_a_decision.map((b) => [b.id, b.recommend]).sort(), [['clinic-email', 'double_down'], ['clinic-guides', 'kill']]);
  assert.equal(ok(['doctor'], ws).next.command, 'gluely bets judge clinic-email');
  ok(['bets', 'close', 'clinic-email', '--verdict', 'won', '--why', 'Naming the empty chair works', '--surprise', 'Receptionists replied, not owners'], ws);
  ok(['bets', 'close', 'clinic-guides', '--verdict', 'lost', '--why', 'Readers were students, not owners'], ws);
  ok(['revenue', 'add', '--type', 'won', '--account', 'Northfield', '--amount', '100', '--period', 'monthly', '--segment', 'clinics', '--channel', 'cold-email', '--bet', 'clinic-email'], ws);

  board = ok(['scoreboard'], ws);
  assert.deepEqual([board.summary.won, board.summary.lost, board.summary.hit_rate, board.summary.cells, board.summary.untested_cells], [1, 1, 0.5, 4, 2]);
  const cell = (channel, segment) => board.grid.find((r) => r.channel === channel).cells.find((c) => c.segment === segment).state;
  assert.deepEqual([cell('cold-email', 'clinics'), cell('guides', 'clinics'), cell('cold-email', 'hospitals')], ['working', 'not_working', 'untested']);
  assert.equal(board.working[0].revenue.won_value, 1200);
  assert.deepEqual(board.untested, [{ channel: 'cold-email', segment: 'hospitals' }, { channel: 'guides', segment: 'hospitals' }]);

  const built = ok(['playbook', 'build'], ws);
  assert.deepEqual([built.working, built.dead], [['clinic-email'], ['clinic-guides']]);
  const text = fs.readFileSync(path.join(ws, 'playbook/PLAYBOOK.md'), 'utf8');
  assert.match(text, /## What works today[\s\S]*clinic-email[\s\S]*Naming the empty chair works[\s\S]*Receptionists replied/);
  assert.match(text, /1\. Find fifty clinics/);
  assert.match(text, /## What we tried that did not work[\s\S]*Readers were students, not owners/);
  assert.match(text, /\| cold-email \| works \(clinic-email\) \| - \|/);
  assert.match(text, /`bets\/clinic-email\.yaml`/, 'every claim names its source');
  const index = JSON.parse(fs.readFileSync(path.join(ws, 'playbook/index.json'), 'utf8'));
  assert.equal(index.types.bet.count, 2);
  commit(ws, 'A week in the lab');
  assert.equal(ok(['doctor'], ws).checks.find((c) => c.name === 'bets').ok, true);
});

test('the demo is a made-up company outside the repo, and its numbers add up', () => {
  const inside = gluely(['demo', path.join(ROOT, 'demo-brain'), '--json'], ROOT);
  assert.equal(inside.json.error.code, 'inside_core');
  assert.equal(fs.existsSync(path.join(ROOT, 'demo-brain')), false);

  const dir = path.join(tempDir(), 'demo');
  const made = ok(['demo', dir], tempDir());
  assert.equal(made.invented, true);
  assert.equal(made.git, 'committed');
  const board = ok(['scoreboard'], dir);
  assert.deepEqual([board.summary.bets, board.summary.won, board.summary.lost, board.summary.running], [6, 1, 1, 3]);
  assert.equal(board.bets.find((b) => b.id === 'cold-email-groups').state, 'not_working');
  assert.equal(board.bets.find((b) => b.id === 'fridge-magnet-walk-ins').wild, true);
  assert.equal(ok(['context', 'check'], dir).ok, true);
  assert.equal(gluely(['bets', 'validate', '--json'], dir).code, 0);
  assert.match(fs.readFileSync(path.join(dir, 'playbook/PLAYBOOK.md'), 'utf8'), /Kettlewick \(demo\): GTM playbook/);
  assert.match(fs.readFileSync(path.join(dir, 'workspace.yaml'), 'utf8'), /kettlewick\.example/);
  assert.ok(ok(['export'], dir).rows.length > 30);
  assert.equal(bad(['export', '--out', '../outside.ndjson'], dir).code, 'bad_path');
});

test('mistakes are refused instead of believed', () => {
  const ws = lab();
  assert.equal(bad(['bets', 'new', 'typo', ...BET.slice(2), '--segment', 'clinic', '--baseline', '3%', '--target', '9%'], ws).code, 'unknown_segment');
  assert.equal(fs.existsSync(path.join(ws, 'bets/typo.yaml')), false, 'a bet on a segment that does not exist is not written');
  ok(['bets', 'new', 'careful', ...BET, '--baseline', '3%', '--target', '12%', '--deadline', daysAhead(30)], ws);
  const unknown = bad(['bets', 'start', 'careful', '--on', daysAgo(20)], ws);
  assert.equal(unknown.code, 'unknown_flag');
  assert.match(unknown.hint, /--started/);
  // A bet that already ran is written down with the day it really started.
  assert.equal(ok(['bets', 'start', 'careful', '--started', daysAgo(20)], ws).started, daysAgo(20));
  assert.equal(bad(['bets', 'measure', 'careful', '--n', '10'], ws).code, 'usage', 'a forgotten --hits is not a zero');
  assert.equal(ok(['bets', 'measure', 'careful', '--n', '10', '--hits', '0', '--on', daysAgo(15)], ws).measured.hits, 0);
  assert.equal(bad(['bets', 'set', 'careful', '--target', '20%'], ws).code, 'design_fixed');
  assert.equal(bad(['talk', 'add', '--with', 'customer', '--summary', 'x', '--tool', 'y'], ws).code, 'unknown_flag');
  assert.match(gluely(['bets', '--help'], ws).out, /gluely bets measure <bet> --n <n> --hits <n>/);
});

test('a draft can be changed, and a closed bet reopened with its old verdict kept', () => {
  const ws = lab();
  ok(['bets', 'new', 'draft-one', '--segment', 'clinics'], ws);
  const set = ok(['bets', 'set', 'draft-one', '--channel', 'guides', '--hypothesis', 'We believe owners read guides at night, because that is when things break.',
    '--metric', 'signups', '--type', 'count', '--hit', 'signup', '--per', 'week', '--baseline', '4', '--target', '8', '--deadline', daysAhead(40)], ws);
  assert.equal(set.ready, true);
  const spec = YAML.parse(fs.readFileSync(path.join(ws, 'bets/draft-one.yaml'), 'utf8'));
  assert.equal(spec.min_sample, 4, 'a count is never judged on fewer than four periods');
  ok(['bets', 'start', 'draft-one'], ws);
  assert.equal(ok(['bets', 'measure', 'draft-one', '--n', '1', '--hits', '1', '--on', daysAgo(1)], ws).verdict, 'too_early', 'one bad week is not a verdict');
  ok(['bets', 'measure', 'draft-one', '--n', '5', '--hits', '9', '--on', daysAgo(0)], ws);
  ok(['bets', 'close', 'draft-one', '--verdict', 'lost', '--why', 'Guides brought students'], ws);
  assert.equal(bad(['bets', 'reopen', 'draft-one'], ws).code, 'usage');
  ok(['bets', 'reopen', 'draft-one', '--why', 'We filtered the guide traffic wrongly'], ws);
  const again = YAML.parse(fs.readFileSync(path.join(ws, 'bets/draft-one.yaml'), 'utf8'));
  assert.deepEqual([again.status, again.verdict, again.previous_verdicts[0].result], ['running', undefined, 'lost']);
});

test('gluely next lists what needs doing, most urgent first', () => {
  const ws = lab();
  assert.equal(ok(['next'], ws).items[0].kind, 'bet', 'with nothing running, the first job is a bet');
  ok(['bets', 'new', 'clinic-email', ...BET, '--baseline', '3%', '--target', '12%', '--deadline', daysAhead(5), '--min-sample', '50'], ws);
  ok(['bets', 'start', 'clinic-email', '--started', daysAgo(30)], ws);
  let kinds = ok(['next'], ws).items.map((i) => i.kind);
  assert.deepEqual(kinds.slice(0, 2), ['measure', 'deadline']);
  ok(['bets', 'measure', 'clinic-email', '--n', '70', '--hits', '10', '--on', daysAgo(2)], ws);
  ok(['talk', 'add', '--with', 'prospect', '--account', 'A', '--summary', 'x y', '--objection', 'too expensive', '--competitor', 'the binder'], ws);
  ok(['talk', 'add', '--with', 'prospect', '--account', 'B', '--summary', 'x y', '--objection', 'too expensive'], ws);
  const agenda = ok(['next'], ws);
  assert.deepEqual([agenda.items[0].kind, agenda.items[0].command], ['decide', 'gluely bets judge clinic-email']);
  kinds = agenda.items.map((i) => i.kind);
  for (const kind of ['theme', 'competitor', 'roulette', 'explore']) assert.ok(kinds.includes(kind), kind);
  assert.deepEqual(agenda.items.map((i) => i.urgency), [...agenda.items.map((i) => i.urgency)].sort((a, b) => a - b));
});

test('history comes in from a spreadsheet, all rows or none', () => {
  const ws = lab();
  ok(['competitors', 'add', 'binder', '--name', 'The binder', '--type', 'status_quo'], ws);
  assert.deepEqual(ok(['competitors', 'check', 'binder'], ws).checks, [], 'doing nothing has no site to check');
  fs.mkdirSync(path.join(ws, 'exports'), { recursive: true });
  fs.writeFileSync(path.join(ws, 'exports/talks.csv'), `with,account,segment,on,summary,objection,competitor\ncustomer,Northfield,clinics,${daysAgo(9)},"Liked it, wants a discount",too expensive,a binder\nlost,Oakpark,clinics,${daysAgo(4)},Stayed with paper,too expensive|no time,The Binder\n`);
  const talks = ok(['import', 'talks', 'exports/talks.csv'], ws);
  assert.equal(talks.imported, 2);
  const themes = ok(['talk', 'themes'], ws);
  assert.equal(themes.themes.objection[0].independent_sources, 2);
  assert.deepEqual(themes.competitors, [{ id: 'binder', times: 2 }], 'a name with an article still means the same competitor');
  fs.writeFileSync(path.join(ws, 'exports/revenue.csv'), `type,account,amount,period,customers,segment,channel,on\nwon,Autumn cohort,9,monthly,40,clinics,guides,${daysAgo(20)}\nchurned,Autumn cohort,9,monthly,5,,,${daysAgo(2)}\nlost,Oakpark,900,once,,,,${daysAgo(1)}\n`);
  const failed = bad(['import', 'revenue', 'exports/revenue.csv'], ws);
  assert.equal(failed.code, 'bad_row');
  assert.match(failed.message, /Line 4/);
  assert.equal(ok(['revenue'], ws).rows, 0, 'one bad row and nothing is kept');
  fs.writeFileSync(path.join(ws, 'exports/revenue.csv'), fs.readFileSync(path.join(ws, 'exports/revenue.csv'), 'utf8').split('\n').slice(0, 3).join('\n') + '\n');
  assert.equal(ok(['import', 'revenue', 'exports/revenue.csv'], ws).imported, 2);
  const money = ok(['revenue'], ws);
  assert.deepEqual([money.totals.won, money.totals.churned_customers, money.totals.mrr], [40, 5, 0], 'a row can stand for a cohort');
  assert.equal(money.by_channel[0].id, 'guides', 'a later row keeps the account\'s channel');
});

test('a verdict cannot be manufactured from too little, from a zero baseline, or by looking often', () => {
  const ws = lab();
  const place = (id, flags) => { ok(['bets', 'new', id, ...BET, ...flags], ws); ok(['bets', 'start', id, '--started', daysAgo(40)], ws); };

  // One hit in six, with the deadline gone: too little to say anything, never a win.
  place('tiny', ['--baseline', '3%', '--target', '15%', '--min-sample', '30', '--deadline', daysAhead(1)]);
  const file = path.join(ws, 'bets/tiny.yaml');
  const tiny = ok(['bets', 'measure', 'tiny', '--n', '6', '--hits', '1', '--on', daysAgo(20)], ws);
  assert.equal(tiny.verdict, 'too_early');
  const past = YAML.parse(fs.readFileSync(file, 'utf8'));
  const { registered, ...rest } = past;
  fs.writeFileSync(file, YAML.stringify({ ...rest, deadline: daysAgo(2) }));
  const late = ok(['bets', 'judge', 'tiny'], ws);
  assert.deepEqual([late.verdict, late.recommend], ['inconclusive', 'decide']);
  assert.match(late.why, /6 of the 30/);
  // And nobody without a terminal can call that a win.
  assert.equal(bad(['bets', 'close', 'tiny', '--verdict', 'won', '--why', 'It felt good'], ws).code, 'needs_a_person');
  assert.equal(ok(['bets', 'close', 'tiny', '--verdict', 'inconclusive', '--why', 'Six tries is not an answer'], ws).status, 'inconclusive');

  // A baseline of zero is beaten by one hit, so the target is the bar.
  place('from-zero', ['--baseline', '0', '--baseline-source', 'never tried', '--target', '5%', '--min-sample', '100', '--deadline', daysAhead(20)]);
  const zero = ok(['bets', 'measure', 'from-zero', '--n', '300', '--hits', '1', '--on', daysAgo(3)], ws);
  assert.equal(zero.verdict, 'losing', 'one hit in 300 does not beat a 5% target');
  assert.equal(zero.p_beats_baseline, null);
  assert.match(zero.warnings.join(' '), /judged against its target alone/);

  // Beating the baseline while missing the target is a small win, and a person's call.
  place('small', ['--baseline', '3%', '--target', '20%', '--min-sample', '100', '--deadline', daysAhead(20)]);
  const small = ok(['bets', 'measure', 'small', '--n', '400', '--hits', '32', '--on', daysAgo(3)], ws);
  assert.deepEqual([small.verdict, small.recommend], ['small_win', 'decide']);

  // Every look after the minimum sample raises the bar.
  place('peeked', ['--baseline', '3%', '--target', '8%', '--min-sample', '100', '--deadline', daysAhead(20)]);
  ok(['bets', 'measure', 'peeked', '--n', '100', '--hits', '6', '--on', daysAgo(9)], ws);
  ok(['bets', 'measure', 'peeked', '--n', '20', '--hits', '1', '--on', daysAgo(6)], ws);
  const third = ok(['bets', 'measure', 'peeked', '--n', '20', '--hits', '1', '--on', daysAgo(3)], ws);
  assert.equal(third.looks, 3);
  assert.ok(Math.abs(third.win_at - (1 - 0.05 / 3)) < 1e-9);
  assert.match(third.warnings.join(' '), /look 3/);
  assert.equal(third.verdict, 'keep_going', '97% is a win on the first look and not on the third');
  assert.ok(third.p_beats_baseline > 0.95 && third.p_beats_baseline < third.win_at);

  // A measured baseline that is too thin can never be beaten, and the bet says so.
  ok(['bets', 'new', 'thin', ...BET, '--baseline-hits', '1', '--baseline-n', '20', '--target', '8%', '--deadline', daysAhead(20), '--min-sample', '50'], ws);
  ok(['bets', 'start', 'thin'], ws);
  assert.match(ok(['bets', 'measure', 'thin', '--n', '60', '--hits', '5', '--on', daysAgo(1)], ws).warnings.join(' '), /too few for any sample/);

  // Pace comes from the days the data covers, so history written down later is not slowed.
  assert.ok(third.pace_per_week > 60);
  const text = fs.readFileSync(path.join(ws, 'learning/log.jsonl'), 'utf8');
  ok(['log', 'add', '--kind', 'decision', '--area', 'pricing', '--text', 'Raised the price', '--on', daysAgo(30)], ws);
  assert.ok(fs.readFileSync(path.join(ws, 'learning/log.jsonl'), 'utf8').length > text.length);
  assert.equal(ok(['log', '--area', 'pricing'], ws).entries[0].at.slice(0, 10), daysAgo(30));
});
