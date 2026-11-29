# {{company}} GTM brain

Private. This repo holds company data, so never make it public.

| Folder | Holds | Changed by |
|---|---|---|
| `context/` | What we believe: company, ICP, segments, personas, channels, competitors, proof, objections, messaging, exclusions | A person approves every change |
| `bets/` | What we are testing: one experiment per file, with one number, a baseline, a target and a deadline | `gluely bets` |
| `plays/` | How we execute: repeatable motions and their workflows | `gluely plays` |
| `automations/` | How the work gets done, by hand or by machine | `gluely automations` |
| `learning/` | What happened: append-only ledgers. Never edited, only added to | every `gluely ... add` |
| `playbook/` | What works today, generated from everything above | `gluely playbook build` |
| `tests/` | Corrections kept as tests | `gluely test add` |
| `exports/`, `runs/` | Lists and run files. Ignored by git | |

The ledgers in `learning/`:

| File | One row is |
|---|---|
| `log.jsonl` | a decision or a correction |
| `measurements.jsonl` | what a bet measured on one day |
| `talks.jsonl` | a conversation, with its pains, objections, requests and quotes |
| `revenue.jsonl` | a deal opened, won, lost, grown or churned |
| `sightings.jsonl` | something a competitor was seen doing |
| `ideas.jsonl` | a roulette spin, or an idea from one |
| `plays.jsonl` | a day of results for a play |

Start with `gluely doctor`. Find anything with `gluely search "<words>"`. See where everything lives with `gluely map`.
