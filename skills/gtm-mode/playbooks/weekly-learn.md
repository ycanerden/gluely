# Weekly learning

This is the recursive loop: outcomes change context, tests protect it, and the next round is compared with the last.

1. Run `gluely doctor --json`, `gluely test --json` and `gluely learn --json`.
2. Gather the week's evidence: review rejections, reply labels, call notes, won and lost reasons. Add each play's numbers with `gluely results add <play> --on <YYYY-MM-DD> --touches <n> --replies <n> --positive <n> --meetings <n> --spent <n> --json`, one batch for each day that had activity, using the sender's daily stats. A whole week added as one batch lands on one day in `gluely dashboard`. Skip days already added, and read `warnings` if one repeats. Then read `gluely results <play> --json`.
   - `check_deliverability` or `fix_deliverability` comes first. Zero replies is often spam placement, not bad copy.
   - `kill` is a suggestion. Show the numbers and the range the rate could really be, and the founder sets `status: killed`.
3. Start from `gluely next --json`, which lists what is waiting, most urgent first. Then go through the bets with `gluely scoreboard --json`:
   - Add any missing measurements first (`gluely bets measure`), one batch per day.
   - For each bet in `needs_a_decision`, read the founder the verdict from `gluely bets judge <id> --json`: the rate, the range it could be, and the chance it beats the baseline. They close it with `gluely bets close`, in their words.
   - Log the week's conversations (`/log-it`), then read `gluely talk themes --json`. A pain or objection from two independent accounts is `repeated` and may deserve a context change. One account is a hunch.
   - Run `gluely competitors --json` and check whatever is stale (`/competitor-watch`).
   - Look at `untested` cells and `wild_share`. If nothing wild is running, run `/roulette`.
4. Separate what's solid (repeated corrections, the same objection in several calls) from noise (small rate differences).
5. Propose at most three context changes, on a branch, each with its evidence and the test that proves it.
6. Run the brain tests on the branch. A change that makes a test worse doesn't ship.
7. The founder merges. The next context version starts collecting results.
8. Run `gluely playbook build --json` and commit it with the week's ledgers. Finish with `gluely flow`, and say what changed in one sentence.
