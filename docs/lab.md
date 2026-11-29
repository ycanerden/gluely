# The lab

Version 0.2 turns the brain into a lab. GTM is trial and error, so Gluely now treats it that way: a belief becomes a bet, a bet has one number, and everything that happens is logged the day it happens. The playbook is whatever the logs can support.

```text
  WHAT WE BELIEVE            WHAT WE TEST             WHAT HAPPENED              WHAT WORKS TODAY
  context/                   bets/                    learning/                  playbook/
  segments, personas,   ──►  one bet per          ──► measurements, talks,   ──► PLAYBOOK.md, rebuilt
  channels, competitors      segment x channel        revenue, sightings,        from everything else
        ▲                    with one number          ideas, decisions                  │
        └──────────────── a won bet raises a claim, a lost bet stops a retry ◄──────────┘
```

Gluely still never calls a model. Your agent designs the bet, writes the ideas and reads the competitor's site. Gluely holds the design still, does the arithmetic, and remembers.

## Where everything lives

```text
my-brain/                      your private repo, one per company
  context/                     WHAT WE BELIEVE. A person approves every change
    company.md icp.md positioning.md
    segments/<id>.md           who you could sell to, with buyer, users and influencers
    personas/<id>.md           role: buyer | user | champion | influencer | blocker
    channels/<id>.md           every way you reach people, including by hand
    competitors/<id>.md        who else they could pick. Doing nothing counts
    proof/ objections/ messaging/ exclusions/
  bets/<id>.yaml               WHAT WE TEST. One experiment per file
  plays/<id>.yaml              HOW WE EXECUTE. Repeatable motions and their workflows
  automations/<id>.yaml        how the work gets done, by hand or by machine
  learning/                    WHAT HAPPENED. Append-only, one JSON row per line
    log.jsonl                  decisions and corrections
    measurements.jsonl         what a bet measured on one day
    talks.jsonl                conversations, with pains, objections, requests and quotes
    revenue.jsonl              deals opened, won, lost, grown and churned
    sightings.jsonl            what a competitor was seen doing
    ideas.jsonl                roulette spins and ideas
    plays.jsonl                a day of results for a play
  playbook/                    WHAT WORKS TODAY. Generated, never edited
    PLAYBOOK.md index.json
  tests/                       corrections kept as tests
  exports/ runs/               ignored by git
```

Three commands make it searchable for an agent:

```bash
gluely map --json                 # every folder and every kind of thing, with counts and paths
gluely search "till integration"  # context, bets and every ledger. Each hit names its file and line
gluely next --json                # what needs doing this week, most urgent first
```

Search is plain word matching over files that are already text. There is no index to build and nothing to go stale.

## A bet

```yaml
id: cfo-linkedin-dm
status: running            # draft, running, paused, won, lost, inconclusive
hypothesis: >
  We believe finance leads will reply when we write the week they post a job for an
  accountant, because hiring means month-end is hurting.
segment: scaleup-finance   # context/segments/
channel: linkedin-dm       # context/channels/
stage: pipeline            # awareness, acquisition, activation, pipeline, revenue, retention, referral
metric: { name: positive_reply_rate, type: rate, hit: positive reply, per: message }
baseline: { hits: 6, n: 200, source: last quarter's cold email }
target: 0.10
min_sample: 60
deadline: 2026-12-31
how: { kind: manual, steps: [Find the posts each Monday, Write each one by hand] }
```

The life of a bet:

```bash
gluely bets plan --baseline 3% --target 10% --pace 30     # can this be answered, and how long would it take?
gluely bets new cfo-linkedin-dm --segment scaleup-finance --channel linkedin-dm ...
gluely bets set cfo-linkedin-dm --target 12%              # a draft can still change
gluely bets start cfo-linkedin-dm                         # fixes the design. --started <day> for a bet that already ran
gluely bets measure cfo-linkedin-dm --n 25 --hits 3 --on 2026-11-20
gluely bets judge cfo-linkedin-dm                         # the arithmetic
gluely bets close cfo-linkedin-dm --verdict won --why "..." --surprise "..." --next "..."
```

**The design is fixed when the bet starts.** Gluely keeps a fingerprint of the hypothesis, baseline, target, sample and deadline. Change any of them after data arrives and every verdict says so. None of the GTM tools we looked at write the target down before the result.

**Two kinds of number cover GTM.** A `rate` is hits out of tries: replies per message, demos per introduction, paid per trial. A `count` is hits per period: visitors a week, signups a day. Add `direction: down` when lower is better, such as churn.

**Your own baseline.** The baseline is your number, never an industry benchmark. It can be a guess, and then every verdict says it is a guess. A measured baseline (`hits` and `n`) is better. A control run beside the bet (`--arm control`) is best, and replaces the baseline.

## The arithmetic

All of it is in [src/stats.js](../src/stats.js), about 130 lines, with nothing random in it. Three test founders built made-up startups on it before release, and one of them audited the maths by hand. What they broke is fixed and is now a test.

- Gluely works out what the true rate could be, given the data: a Beta posterior for a rate, a Gamma posterior for a count, both on a grid. The priors are the Jeffreys ones, which lean on the data as little as a prior can, so a handful of tries isn't mistaken for a result. `could_be` is the middle 95% of it.
- `p_beats_baseline` is the chance the true number is better than the baseline. A measured baseline carries its own doubt, so a thin baseline makes a win harder to call.
- `p_hits_target` is the chance it reaches the target.
- `needed_sample` is the number of tries that tells the target from the baseline four times in five. A baseline that was itself measured adds its own noise, so it takes more tries to beat, and a control arm takes about twice as many. A baseline too thin for any sample to settle is reported as such.
- **Looking often can't manufacture a winner.** Every day of results after the minimum sample is another look, and another chance to be fooled by luck. The bar rises with the looks: 95% on the first, 97.5% on the second, 99% on the fifth. Closing a bet on its first look is the honest way to run it.
- **A baseline of zero proves nothing,** because one hit beats it. Such a bet is judged against its target alone.

The verdicts:

| Verdict | When | Suggests |
|---|---|---|
| `no_data` | nothing measured | measure |
| `too_early` | under `min_sample` and before the deadline | wait |
| `winning` | sure enough it beats the baseline (95% on the first look) | double down |
| `small_win` | it beats the baseline, and almost surely misses the target | decide |
| `losing` | 5% or less chance it beats the baseline | kill |
| `missing_target` | unclear against the baseline, and almost surely misses the target | kill |
| `inconclusive` | the deadline passed, with too few tries or with data that can't tell | decide |
| `keep_going` | none of the above yet | wait |

No verdict comes from fewer than ten tries or four periods, whatever the formula or the bet file says. A passed deadline never turns a small sample into a result. If the design changed after the start, the suggestion drops to "decide". A person closes every bet. An agent can record their verdict when the arithmetic supports it, or a loss, or "we can't tell". A win the numbers don't show can only be entered by a person in a terminal (the command exits 3 for an agent), and the scoreboard and the playbook then say it was closed against the numbers.

What this arithmetic does not do: it assumes tries are independent and weeks are alike. A launch, a season or one viral post breaks that, and only a control arm guards against it.

## The scoreboard

`gluely scoreboard` puts every bet on a channel by segment grid:

```text
                        hotel-kitchens independent-re restaurant-gro
  cold-email            · untested     · untested     ✕ not_working
  linkedin-dm           · untested     · untested     ◐ testing
  seo-guides            · untested     ◕ promising    · untested
  technician-referrals  ○ planned      ● working      · untested
  9 of 15 cells were never tested.
```

Most of any grid is untested, and saying so is the point. The scoreboard also gives the hit rate (of the bets that got an answer, how many were a yes), the share of running bets that are wild, bets by stage of the revenue engine, and revenue by channel and segment.

## The ledgers

| Log | Command | What it answers later |
|---|---|---|
| A conversation | `gluely talk add --with customer --summary "..." --pain "..." --objection "..."` | "How often did we hear this, and from how many accounts?" |
| A measurement | `gluely bets measure <bet> --n 40 --hits 3` | "Is this working?" |
| A deal | `gluely revenue add --type won --account "..." --amount 90 --period monthly --channel ... --bet ...` | "Which channel pays?" |
| A competitor | `gluely competitors saw <id> --what pricing --text "..." --source <url>` | "What changed, and what is stale?" |
| A decision | `gluely log add --kind decision --area pricing --text "..." --why "..."` | "Why did we do that?" |
| History | `gluely import talks calls.csv`, and the same for `revenue` and `measurements` | Everything from before Gluely, all rows or none. Columns are the flags of the add command |

`gluely talk themes` counts pains, objections and requests by how many independent accounts said them. Two accounts make a theme `repeated`. One account saying it three times is still a hunch.

Ledgers are never edited. `gluely retract <id> --why "..."` adds a row that cancels a wrong one, so the mistake and the correction both stay in the history. Talks keep roles and account names, and refuse email addresses and profile links.

## The creative roulette

Execution got cheap, so the scarce thing is a bet nobody else would place.

```bash
gluely roulette spin
#  1. For Independent restaurants, on Technician referrals: Do it by hand for ten people this week. No tool, no automation. Shape it as a one-day test.
#  3. For Small restaurant groups, on a new event channel: Put it on paper. Something physical arrives at a desk. Shape it as a give-away.
gluely ideas add --spin <spin> --slot 3 --text "..." --impact 6 --confidence 2 --effort 2
gluely ideas promote <idea> --as fridge-magnet-walk-ins
```

A spin deals ten constraints from your own segments and channels, and every third slot leaves the channels you know. Your agent answers each with an idea. The backlog is ordered by ICE (impact times confidence, divided by effort). The one rule: a spin is not finished until one idea became a bet. Wild bets are marked, stay small, and the scoreboard shows what share of your bets are wild.

## The playbook

`gluely playbook build` writes `playbook/PLAYBOOK.md`: what works today and how to run it, what died and why, what is running, who you sell to, the grid, the revenue engine, what you keep hearing, competitors, how the work gets done, and recent decisions. Every claim names the bet, talk or file it came from. A win against a guessed baseline says so. A bet closed against the numbers says so.

Commit it with the ledgers. `git log -p playbook/PLAYBOOK.md` is the history of what you learned.

## Where it is stored

Today everything is files in a git repo on your own machine: YAML and markdown for what people write, JSON lines for what happened. That is enough for one company for years, it diffs, and any agent can read it.

Every ledger goes through two functions in [src/ledger.js](../src/ledger.js), `append` and `read`. Moving the memory to a database means replacing those two, which is the store contract in [store-contract.md](store-contract.md). Until then, `gluely export --out exports/ledgers.ndjson` writes every row as one stream you can load into SQLite, Postgres or a warehouse.

## Try it on a made-up company

```bash
gluely demo ../kettlewick-demo && cd ../kettlewick-demo
gluely scoreboard
gluely next
gluely bets judge linkedin-dm-ops
gluely talk themes
gluely search "till integration"
open playbook/PLAYBOOK.md
```

Kettlewick doesn't exist. It sells maintenance scheduling to commercial kitchens, it has six bets, and one of them is about fridge magnets.

## What the lab doesn't do yet

- **Funnels and cohorts.** A bet moves one number. Signup to activated to paid as one chain, and retention curves, are not modelled.
- **Subscription money.** Revenue rows give won value, pipeline, churn and a simple MRR, and a row can stand for a cohort with `--customers`. There is no LTV or CAC per channel.
- **B2C words.** The stack layers, the flow drawing and some roulette twists still speak of buyers, deals and outreach. The bets, ledgers and playbook work the same for a consumer product.
- **Seasons.** A count per week assumes weeks are alike. A control arm is the only guard against a season.
- **Attribution.** A deal is credited to one channel and one bet.
- **The dashboard page** still shows play results only. Bets live in `gluely scoreboard` and the playbook.
- **Outcomes arriving on their own.** A person or an agent still logs them. An agent can do that with the CLI alone: see [agents.md](agents.md).
