// `gluely demo <dir>`: a made-up company with a few months of GTM history, so the whole
// engine can be seen in a minute. Everything in here is invented. Kettlewick does not
// exist, its domain ends in .example, and no real person, company or number is used.
// The demo goes through the same functions as the CLI, so it also proves they fit together.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { newAutomation } from './automations.js';
import { closeBet, measureBet, newBet, startBet } from './bets.js';
import { addIdea, promoteIdea, spin } from './ideas.js';
import { initWorkspace } from './init.js';
import { addEntry } from './log.js';
import { addChannel, addCompetitor, addSegment, sawCompetitor } from './market.js';
import { fail } from './output.js';
import { writePlaybook } from './playbook.js';
import { addRevenue } from './revenue.js';
import { addTalk } from './talks.js';
import { git } from './workspace.js';

const DAY = 86400000;
const BY = 'gluely-demo';

export function seedDemo(dir, { noGit = false, now = Date.now() } = {}) {
  if (!dir) fail('usage', 'Usage: gluely demo <dir>. Pick a new folder outside the Gluely repo, for example ../kettlewick-demo.');
  const ago = (days) => new Date(now - days * DAY).toISOString().slice(0, 10);
  const ahead = (days) => new Date(now + days * DAY).toISOString().slice(0, 10);
  const { dir: ws } = initWorkspace({ dir, company: 'Kettlewick (demo)', domain: 'kettlewick.example', market: 'b2b', motion: 'founder_led', noGit: true });
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true }); fs.writeFileSync(path.join(ws, rel), text); };
  const front = (data, body) => `---\n${YAML.stringify(data)}---\n${body}\n`;

  // ---- what the brain believes (all invented) ----
  for (const rel of ['positioning.md', 'messaging/voice.md', 'messaging/excuses.md', 'exclusions/rules.md']) {
    const file = path.join(ws, 'context', rel);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('status: template', 'status: draft').replace(/<[a-z][a-z0-9 -]*>/g, 'made up for the demo'));
  }
  write('context/company.md', front({ id: 'company', status: 'draft', updated: ago(0) }, `# Kettlewick (demo)

**What we sell, in one sentence:** Maintenance scheduling for commercial kitchens, so a fridge is serviced before it fails.
**To whom:** Restaurant owners and operations directors of small restaurant groups.
**The problem it removes:** "The walk-in died on a Friday night and we threw away a week of stock."
**Why now:** Repair call-outs got slower and dearer, so a missed service costs more than it used to.
**Proof we can claim today:** None that is measured yet. This company is invented for the demo.`));
  write('context/icp.md', front({ id: 'icp', status: 'draft', updated: ago(0) }, `# ICP

## Must have
Any miss scores 0.
- Runs at least one commercial kitchen with refrigeration it owns

## Strong fit
+30 each, capped at 60.
- Two to fifteen sites
- Had an equipment failure in the last twelve months

## Weak fit
+10 each.
- Uses an outside technician on call

## Disqualifiers
Any match scores 0.
- Kitchen equipment is leased with service included

## Scoring
0 if a must-have fails or a disqualifier matches. Otherwise 40 + strong + weak, up to 100.
Hot is 70 or more. Warm is 50 to 69. Ignore is below 50.`));
  write('context/exclusions/companies.csv', 'domain,name,reason,owner\nharbour-table.example,Harbour Table,customer,\nfigtree-kitchens.example,Figtree Kitchens,customer,\n');
  const persona = (id, role, name, owns) => write(`context/personas/${id}.md`, front({ id, status: 'draft', role, titles_include: [name], titles_exclude: [], updated: ago(0) }, `# ${name}\n\n**Owns:** ${owns}`));
  persona('owner-operator', 'buyer', 'Owner-operator', 'The whole restaurant, including every repair bill.');
  persona('ops-director', 'buyer', 'Operations director', 'Uptime and cost across every site in the group.');
  persona('head-chef', 'user', 'Head chef', 'The kitchen running tonight.');
  persona('equipment-technician', 'influencer', 'Equipment technician', 'Keeping the kit alive. Owners ask them what to buy.');

  addSegment(ws, 'independent-restaurants', { name: 'Independent restaurants', who: 'Single-site restaurants where the owner still works the floor.', why: 'One fridge failure can wipe out a week of margin.', recognise: 'One location, owner listed as manager, open more than two years.', size: 9000, buyer: 'owner-operator', user: 'head-chef', influencer: 'equipment-technician' });
  addSegment(ws, 'restaurant-groups', { name: 'Small restaurant groups', who: 'Groups with two to fifteen sites and one person responsible for operations.', why: 'Nobody knows which site is overdue for service.', recognise: 'Several locations under one brand or holding, with an operations title.', size: 1200, buyer: 'ops-director', user: 'head-chef' });
  addSegment(ws, 'hotel-kitchens', { name: 'Hotel kitchens', who: 'Independent hotels with a full kitchen.', why: 'A hunch: breakfast service makes downtime very visible.', recognise: 'Hotel with a restaurant and no chain facilities team.', size: 2500, buyer: 'ops-director' });

  addChannel(ws, 'cold-email', { name: 'Cold email', kind: 'outbound', stage: 'pipeline', how: 'A short note to the operations director, sent by hand from a list.', cost: 'About three hours a week.' });
  addChannel(ws, 'linkedin-dm', { name: 'LinkedIn messages', kind: 'outbound', stage: 'pipeline', how: 'A message to operations directors after they post about a site opening.', cost: 'About two hours a week.' });
  addChannel(ws, 'technician-referrals', { name: 'Technician referrals', kind: 'referral', stage: 'acquisition', how: 'Repair technicians introduce us to the kitchens they service.', cost: 'A thank-you fee per booked demo.' });
  addChannel(ws, 'seo-guides', { name: 'Maintenance guides', kind: 'content', stage: 'awareness', how: 'Plain guides such as "how often to service a walk-in fridge".', cost: 'One guide a week, four hours each.' });
  addChannel(ws, 'kitchen-walk-ins', { name: 'Walking into kitchens', kind: 'other', stage: 'acquisition', how: 'Visiting between lunch and dinner service with something useful in hand.', cost: 'An afternoon a week.' });

  addCompetitor(ws, 'fixloop', { name: 'Fixloop', domain: 'fixloop.example', type: 'direct', segments: 'restaurant-groups', sells: 'A maintenance ticketing app for hospitality.', wins: 'We schedule before it breaks. They log it after.', loses: 'They already integrate with the till systems groups use.', pricing: 'Per site, per month.' });
  addCompetitor(ws, 'paper-logbook', { name: 'The paper logbook', type: 'status_quo', segments: 'independent-restaurants', sells: 'Nothing. A binder by the fridge door.', wins: 'The binder never reminds anyone.', loses: 'It is free and the inspector accepts it.' });
  sawCompetitor(ws, 'fixloop', { what: 'pricing', text: 'Pricing page now shows a free tier for a single site.', source: 'https://fixloop.example/pricing', on: ago(12), by: BY });
  sawCompetitor(ws, 'fixloop', { what: 'hiring', text: 'Two openings for partnerships with equipment suppliers.', source: 'https://fixloop.example/careers', on: ago(40), by: BY });
  sawCompetitor(ws, 'fixloop', { what: 'positioning', text: 'Homepage headline changed from "tickets" to "never miss a service".', source: 'https://fixloop.example', on: ago(5), by: BY });

  // ---- the bets ----
  const place = (id, flags, { started, measures = [], close } = {}) => {
    newBet(ws, id, flags);
    if (started === undefined) return;
    startBet(ws, id, { by: BY });
    const file = path.join(ws, 'bets', `${id}.yaml`);
    const spec = YAML.parse(fs.readFileSync(file, 'utf8'));
    spec.started = ago(started);
    spec.registered.on = ago(started);
    fs.writeFileSync(file, YAML.stringify(spec, { lineWidth: 100 }));
    for (const [days, n, hits, extra = {}] of measures) measureBet(ws, id, { n, hits, on: ago(days), by: BY, ...extra });
    if (close) closeBet(ws, id, { ...close, by: BY, person: true });
  };

  place('technician-referrals-indie', {
    hypothesis: 'We believe independent restaurant owners will book a demo when their own repair technician introduces us, because they already trust that person with the kitchen.',
    segment: 'independent-restaurants', persona: 'owner-operator', channel: 'technician-referrals', stage: 'acquisition',
    metric: 'demo_rate', type: 'rate', hit: 'demo booked', per: 'introduction',
    baseline: '5%', 'baseline-source': 'a guess from cold outreach', target: '20%', deadline: ahead(20), budget: 600,
    how: 'Ask a technician we know for three kitchens they service | Write the introduction for them to forward | Pay the thank-you fee when a demo is booked',
  }, {
    started: 70,
    measures: [[60, 12, 3, { spent: 90 }], [45, 14, 5, { spent: 150 }], [30, 14, 5, { spent: 150 }]],
    close: { verdict: 'won', why: 'Owners took the call because the technician vouched for us. One in three introductions became a demo.', surprise: 'Technicians asked for a co-branded service sticker, not more money.', next: 'Recruit ten more technicians and write the introduction into an automation.', claims: 'proof/technician-intros' },
  });

  place('cold-email-groups', {
    hypothesis: 'We believe operations directors at restaurant groups will reply to a cold email about overdue services, because uptime across sites is their number.',
    segment: 'restaurant-groups', persona: 'ops-director', channel: 'cold-email', stage: 'pipeline',
    metric: 'positive_reply_rate', type: 'rate', hit: 'positive reply', per: 'email',
    'baseline-hits': 6, 'baseline-n': 200, 'baseline-source': 'our first 200 emails, any segment', target: '8%', 'min-sample': 150, deadline: ago(10), budget: 100,
    how: 'Build a list of groups with two to fifteen sites | Run gluely guard on it | Send by hand, forty a week',
  }, {
    started: 75,
    measures: [[65, 60, 1], [50, 60, 1], [35, 60, 1]],
    close: { verdict: 'lost', why: 'Three positive replies from 180. Directors said they forward vendor email to the site managers, who never answer.', surprise: 'The few who replied all had a failure in the last month.', next: 'Try the same segment through a failure signal instead of a cold list.' },
  });

  place('linkedin-dm-ops', {
    hypothesis: 'We believe operations directors will reply to a message sent the week they announce a new site, because a new kitchen means new equipment with no service history.',
    segment: 'restaurant-groups', persona: 'ops-director', channel: 'linkedin-dm', stage: 'pipeline',
    metric: 'positive_reply_rate', type: 'rate', hit: 'positive reply', per: 'message',
    baseline: '3%', 'baseline-source': 'the cold-email-groups bet', target: '12%', 'min-sample': 60, deadline: ahead(25),
    how: 'Search for site-opening posts each Monday | Check each company with gluely check company | Write one message each, a person sends',
  }, { started: 21, measures: [[14, 20, 2], [7, 25, 2]] });

  place('seo-guides-indie', {
    hypothesis: 'We believe independent owners will sign up for the free service calendar after reading a plain maintenance guide, because they search for the answer the night something breaks.',
    segment: 'independent-restaurants', persona: 'owner-operator', channel: 'seo-guides', stage: 'awareness',
    metric: 'calendar_signups', type: 'count', hit: 'signup', per: 'week',
    'baseline-hits': 32, 'baseline-n': 8, 'baseline-source': 'the eight weeks before the first guide', target: 8, deadline: ahead(30),
    how: 'Publish one guide a week | Link the free service calendar at the top',
  }, { started: 42, measures: [[28, 2, 16], [14, 2, 21], [1, 2, 24]] });

  newBet(ws, 'hotel-breakfast-partner', {
    hypothesis: 'We believe independent hotels will take a pilot through their breakfast equipment supplier, because <why>.',
    segment: 'hotel-kitchens', channel: 'technician-referrals', stage: 'acquisition', metric: 'pilot_rate', type: 'rate', hit: 'pilot agreed', per: 'introduction',
  });

  // ---- the roulette, and one wild bet that came out of it ----
  const wheel = spin(ws, { seed: 'demo', n: 10, by: BY });
  addIdea(ws, { spin: wheel.spin, slot: 1, text: 'Post a laminated "who to call when the fridge dies" card to fifty kitchens, with our number on it.', impact: 6, confidence: 3, effort: 3, by: BY });
  addIdea(ws, { spin: wheel.spin, slot: 2, text: 'Offer to read the temperature logbook for free and send back the three dates they missed.', impact: 7, confidence: 4, effort: 5, by: BY });
  const magnet = addIdea(ws, { spin: wheel.spin, slot: 3, segment: 'independent-restaurants', channel: 'kitchen-walk-ins', text: 'Walk into ten kitchens between services with a fridge magnet that shows the next service date', impact: 5, confidence: 2, effort: 2, by: BY });
  promoteIdea(ws, magnet.added.id, { as: 'fridge-magnet-walk-ins', by: BY });
  const wild = path.join(ws, 'bets', 'fridge-magnet-walk-ins.yaml');
  const wildSpec = YAML.parse(fs.readFileSync(wild, 'utf8'));
  Object.assign(wildSpec, {
    hypothesis: 'We believe owners will give us five minutes if we walk in between services with a fridge magnet showing their next service date, because nobody else shows up in person.',
    persona: 'owner-operator', stage: 'acquisition',
    metric: { name: 'conversation_rate', type: 'rate', hit: 'five-minute conversation', per: 'kitchen visited' },
    baseline: { value: 0.1, source: 'a guess' }, target: 0.4, min_sample: 20, deadline: ahead(14),
    how: { kind: 'manual', steps: ['Print twenty magnets', 'Visit ten kitchens between 3pm and 5pm', 'Log every visit the same day'] },
  });
  fs.writeFileSync(wild, YAML.stringify(wildSpec, { lineWidth: 100 }));
  startBet(ws, 'fridge-magnet-walk-ins', { by: BY });
  measureBet(ws, 'fridge-magnet-walk-ins', { n: 8, hits: 4, on: ago(3), note: 'Two owners asked to keep a second magnet for the bar fridge.', by: BY });

  // ---- what people said ----
  const talks = [
    [58, 'customer', 'Harbour Table', 'independent-restaurants', 'owner-operator', 'technician-referrals', 'Bought after the technician introduced us. Had lost a walk-in the month before.', { pain: 'fridge failed on a busy night', praise: 'the reminder text the day before a service', bet: 'technician-referrals-indie' }],
    [52, 'prospect', 'Saltmarsh Bistro', 'independent-restaurants', 'owner-operator', 'technician-referrals', 'Interested, but keeps a binder by the fridge and says it works.', { pain: 'fridge failed on a busy night', objection: 'we already use a paper logbook', competitor: 'paper-logbook', bet: 'technician-referrals-indie' }],
    [47, 'lost', 'Copperpot Group', 'restaurant-groups', 'ops-director', 'cold-email', 'Chose Fixloop because it plugs into their till system.', { objection: 'no integration with our till system', competitor: 'Fixloop', request: 'till system integration' }],
    [40, 'prospect', 'Elm Street Diner', 'independent-restaurants', 'owner-operator', 'technician-referrals', 'Likes it, thinks the price is high for a single site.', { objection: 'too expensive for one site', pain: 'fridge failed on a busy night' }],
    [33, 'user', 'Harbour Table', 'independent-restaurants', 'head-chef', null, 'Chef uses the calendar daily and wants the fryer on it too.', { request: 'add fryers and extraction to the calendar', praise: 'the reminder text the day before a service' }],
    [26, 'prospect', 'Quayside Rooms', 'independent-restaurants', 'owner-operator', 'seo-guides', 'Found us through the walk-in fridge guide. Uses a binder today.', { objection: 'we already use a paper logbook', competitor: 'paper-logbook' }],
    [19, 'sales', null, 'restaurant-groups', null, 'linkedin-dm', 'Weekly sales review: site-opening messages get replies, but from the wrong person half the time.', { decision: 'Ask who owns equipment service in the first reply', next: 'Rewrite the opener to ask one question' }],
    [12, 'product', null, null, null, null, 'Product review: three accounts asked for till integration. Agreed to scope it, not build it yet.', { decision: 'Scope till integration after two more losses name it', request: 'till system integration' }],
    [6, 'prospect', 'Figtree Kitchens', 'restaurant-groups', 'ops-director', 'linkedin-dm', 'Opening a third site. Wants one view of every service date.', { pain: 'nobody knows which site is overdue', objection: 'too expensive for one site', bet: 'linkedin-dm-ops' }],
  ];
  for (const [days, who, account, segment, personaId, channel, summary, extra] of talks) {
    addTalk(ws, { with: who, on: ago(days), summary, by: BY, ...(account ? { account } : {}), ...(segment ? { segment } : {}), ...(personaId ? { persona: personaId } : {}), ...(channel ? { channel } : {}), ...extra });
  }

  // ---- the money ----
  const money = [
    [55, 'won', 'Harbour Table', 90, 'monthly', 'independent-restaurants', 'technician-referrals', 'technician-referrals-indie', null, null],
    [38, 'won', 'Nettle & Rye', 90, 'monthly', 'independent-restaurants', 'technician-referrals', 'technician-referrals-indie', null, null],
    [45, 'lost', 'Copperpot Group', 5400, 'yearly', 'restaurant-groups', 'cold-email', 'cold-email-groups', 'fixloop', 'No integration with their till system'],
    [30, 'lost', 'Elm Street Diner', 1080, 'yearly', 'independent-restaurants', 'technician-referrals', 'technician-referrals-indie', 'paper-logbook', 'Too expensive for one site, stayed with the binder'],
    [9, 'won', 'Figtree Kitchens', 270, 'monthly', 'restaurant-groups', 'linkedin-dm', 'linkedin-dm-ops', null, null],
    [4, 'pipeline', 'Quayside Rooms', 90, 'monthly', 'independent-restaurants', 'seo-guides', 'seo-guides-indie', null, null],
  ];
  for (const [days, type, account, amount, period, segment, channel, bet, competitor, why] of money) {
    addRevenue(ws, { type, account, amount, period, segment, channel, bet, on: ago(days), by: BY, ...(competitor ? { competitor } : {}), ...(why ? { why } : {}) });
  }

  newAutomation(ws, 'technician-introduction', { kind: 'manual', what: 'Turns a technician we know into three warm introductions.', trigger: 'Every time a technician finishes a job at a customer', owner: 'founder', bet: 'technician-referrals-indie', channel: 'technician-referrals', steps: 'Thank them and ask which three kitchens they service nearby | Send them the introduction text to forward | Log each introduction with gluely bets measure | Pay the thank-you fee when a demo is booked' });
  addEntry(ws, { kind: 'decision', area: 'pricing', text: 'Keep one price per site for now', why: 'Two owners said it is dear for one site, which is two voices, not a pattern yet', by: BY, source: 'human' });
  addEntry(ws, { kind: 'decision', area: 'channel', text: 'Stop cold email to restaurant groups', why: 'The cold-email-groups bet lost: 3 positive replies from 180', by: BY, source: 'human' });

  let committed = 'skipped';
  const save = (message) => { git(ws, ['add', '-A']); return git(ws, ['commit', '-q', '-m', message]); };
  if (!noGit) {
    git(ws, ['init', '-q', '-b', 'main']);
    committed = save('A made-up company for the Gluely demo') === null ? 'initialised, nothing committed: set git user.name and user.email' : 'committed';
  }
  const built = writePlaybook(ws);
  if (!noGit && committed === 'committed') save('Build the playbook');
  return {
    dir: ws,
    company: 'Kettlewick (demo)',
    invented: true,
    git: committed,
    seeded: { segments: 3, channels: 5, competitors: 2, bets: 6, measurements: 13, talks: talks.length, revenue: money.length, ideas: 3, automations: 1 },
    playbook: built.files[0],
    try: [
      `cd ${path.relative(process.cwd(), ws).startsWith('..' + path.sep + '..') ? ws : path.relative(process.cwd(), ws) || '.'}`,
      'gluely scoreboard',
      'gluely bets judge linkedin-dm-ops',
      'gluely talk themes',
      'gluely search "till integration"',
      'open playbook/PLAYBOOK.md',
    ],
  };
}
