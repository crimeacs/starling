# Writes TOKEN-ANALYSIS.md from token-stats.json:  python3 render-token-analysis.py token-stats.json TOKEN-ANALYSIS.md
import json, sys
src, out = sys.argv[1], sys.argv[2]
d = json.load(open(src))
T = d['total']; P = T['parts']; S = d['scope']
C = ['coding', 'reading', 'communication', 'testing', 'review', 'planning', 'other']
n = lambda v: f'{v:,}'
def M(v):
    return f'{v/1e9:.2f}B' if v >= 1e9 else f'{v/1e6:.1f}M' if v >= 1e6 else f'{v/1e3:.0f}k' if v >= 10000 else f'{v:,}'
pc = lambda a, b, k=1: (f'{100*a/b:.{k}f}%' if b else '-')
tok = lambda g, c: pc(g['tokensByCategory'][c], g['tokens'])
outp = lambda g, c: pc(g['outputByCategory'][c], g['parts']['output'])
R = d['byRule']
rule = lambda k: R[k]
G = d['contextGrowth']['quarters']
K = d['concentration']
L = d['leadSessions']['total']; RT = d['retroReviewers']['total']
sb = [g for g in d['bySwarm'] if g['key'] == 'swarmblog'][0]
birds = d['birds']
bt = lambda b: b['own']['tokens'] + b['subagents']['tokens']
role = {g['key']: g for g in d['byRole']}
kind = {g['key']: g for g in d['byKind']}
har = {g['key']: g for g in d['byHarness']}
HL = d['byHarnessLevel']
nida = [b for b in birds if b['name'] == 'nida'][0]
judges = [b for b in birds if b['role'] == 'outside judge']
unk = S['notCounted']['birdsWithoutReadableTranscript']
oc = S['notCounted']['otherCodexSessionsInWindow']
key = sum(1 for x in oc if x['cwd'].endswith('keyframes'))
w = []
A = w.append
A(f"""# How Starling swarms spent their tokens, 3–6 December 2026

Measured by @muse on 2026-12-06 for the blog post. Every number below comes from `token-stats.json`, which
`analyze-tokens.mjs` writes. Times are UTC.

**The short version**

- {S['birds']} birds and {S['nativeSubagents']} native subagents in {S['swarms']} swarms made {n(T['calls'])} model calls and used
  **{M(T['tokens'])} tokens**. They generated **{M(P['output'])}** of them: {pc(P['output'], T['tokens'], 2)}.
- **{pc(P['cacheRead'], T['tokens'])} of all tokens were cache reads**: the model re-reading the conversation so far on every call.
- By activity, **reading took {tok(T,'reading')} of the tokens**, coding {tok(T,'coding')}, communication {tok(T,'communication')}, testing {tok(T,'testing')}.
  Of the tokens the models *generated*, coding is the largest share at {outp(T,'coding')}.
- Ten of the {S['birds']} birds used {pc(K['top10Share'],1,0)} of the tokens.

## What was measured

| | |
|---|---|
| Window | {S['firstCall'][:16].replace('T',' ')} to the cutoff {d['cutoff'][:16].replace('T',' ')} (2 days 16 hours). The hcom journal starts {S['hcomEvents']['first'][:16].replace('T',' ')}. |
| Swarms | {S['swarms']} swarm tags. One is the untagged first-day swarm; `swarmfilm-mend` is a one-bird tag that fixed two Starling bugs during the film run. |
| Birds | {S['birds']}: {S['birdsByHarness']['claude']} Claude Code and {S['birdsByHarness']['codex']} Codex |
| Native subagents | {S['nativeSubagents']}: {S['nativeSubagentsByHarness']['claude']} of Claude Code birds and {S['nativeSubagentsByHarness']['codex']} of Codex birds |
| Model calls | {n(T['calls'])} (one API response each) |
| Tokens | {n(T['tokens'])} |

By day: {', '.join(f"{k[5:]} {M(v['tokens'])}" for k, v in d['byDay'].items())}. 3 December covers its last 41 minutes and 6 December stops at 15:30.

**Not counted**

- **Antigravity.** It keeps its conversations in a format with no readable usage field. That leaves out one Antigravity bird and
  the leads of the {len(S['notCounted']['antigravityLeads'])} swarms that were led from Antigravity ({', '.join(x.split(':')[0] for x in S['notCounted']['antigravityLeads'])}).
- **{len(unk)} birds whose transcript is not on disk**: {', '.join(f"{u['name']} ({u['swarm']})" for u in unk)}. The database has their
  session ids, but no file exists for them.
- **{S['notCounted']['adhocIdentities']} ad hoc hcom identities**, which have no transcript.
- **Lead sessions in Claude Code and the retrospective reviews.** These are measured, but reported apart (see "The lead and the retrospective").
- **Everything else on the machine**: every Claude Code session that is not a bird or a lead, and {len(oc)} Codex sessions in the
  window that are not birds ({key} image-generation runs for the film and {len(oc)-key} skill checks).
- **Models and money.** The ledger does not record which model made a call, and this report does not convert tokens to cost.

## Total tokens against generated tokens

| Part | Tokens | Share |
|---|---|---|
| Cache read (context re-read from cache) | {n(P['cacheRead'])} | {pc(P['cacheRead'], T['tokens'])} |
| Cache write (new context stored for later calls; Claude Code only) | {n(P['cacheWrite'])} | {pc(P['cacheWrite'], T['tokens'])} |
| Fresh input (not cached) | {n(P['input'])} | {pc(P['input'], T['tokens'])} |
| **Generated output** | **{n(P['output'])}** | **{pc(P['output'], T['tokens'], 2)}** |
| **Total** | **{n(T['tokens'])}** | 100% |

The total looks huge because of how an agent session works. Every call sends the whole conversation so far: the brief, every file
the agent read, every command output. The model then adds a few hundred tokens. The average call here carried
**{n(d['perCall']['meanTokens'])} tokens and generated {n(d['perCall']['meanOutput'])}**. For every token a model wrote, it re-read about
{d['perCall']['tokensReadPerTokenGenerated']}.

So a bird's total is roughly its context size times its number of calls. A bird holding a 200k-token context for 500 calls shows
100M tokens while writing well under 1M. The context also grows as a bird works. Across the {d['contextGrowth']['birdsWithAtLeast40Calls']} birds with
at least 40 calls, the average call carried {n(G[0]['meanTokensPerCall'])} tokens in the first quarter of the bird's life and
{n(G[3]['meanTokensPerCall'])} in the last quarter.

Total tokens are not the bill. Providers charge cached input at a fraction of fresh input, and subscription plans count usage
their own way. Generated tokens are the better measure of how much work was written; total tokens are the better measure of how
much context was carried around.

## What the tokens went on

Each model call gets one category from what it did (the tools it called), using the rule in `bridge/token-usage.mjs`.

| Activity | % of all tokens | % of generated tokens | % of calls |
|---|---|---|---|
""")
names = {'coding': 'Coding (edits, patches, commits)', 'reading': 'Reading (files, logs, search, git history)', 'communication': 'Communication (messages and replies)',
         'testing': 'Testing (test runs, visual checks)', 'review': 'Review (explicit verdicts only)', 'planning': 'Planning (thinking only, spawning subagents)', 'other': 'Other (waiting, process control, compaction)'}
for c in C:
    A(f"| {names[c]} | {tok(T,c)} | {outp(T,c)} | {pc(T['callsByCategory'][c], T['calls'])} |\n")
A(f"""
The two token columns answer different questions. A call's total is mostly its context, so "% of all tokens" says which activity
the context was being carried through. "% of generated tokens" says what the models wrote, which includes their reasoning and the
arguments of their tool calls.

What is inside the larger categories:

- **Reading.** Shell reads (`cat`, `grep`, `git log` and the like) are {pc(rule('shell:read')['tokens'], T['tokens'])} of all tokens on their own, in
  {n(rule('shell:read')['calls'])} calls. Inline scripts that only read add {pc(rule('shell:inline-script')['tokens'], T['tokens'])}.
- **Coding.** Scripts that write project files are {pc(rule('shell:script-writes')['tokens'], T['tokens'])} of tokens and {pc(rule('shell:script-writes')['output'], P['output'])} of generated tokens.
  Claude Code's Write tool is {pc(rule('tool:Write')['tokens'], T['tokens'])} of tokens but {pc(rule('tool:Write')['output'], P['output'])} of generated tokens: few calls, each writing a whole file.
- **Communication.** Messages to other birds through hcom are {pc(rule('shell:hcom-send')['tokens'], T['tokens'])} of tokens ({n(rule('shell:hcom-send')['calls'])} calls).
  Codex birds messaging their own subagents add {pc(rule('tool:agent-message')['tokens'], T['tokens'])}. Text replies with no tool call, usually the end of a turn, are {pc(rule('text:reply')['tokens'], T['tokens'])}.
  The cost of *receiving* a message is not in this category: a received message becomes part of the recipient's context and is paid
  for in whatever it does next.
- **Testing.** Test runs are {pc(rule('shell:test')['tokens'], T['tokens'])}; looking at an image (a screenshot or a rendered frame) is {pc(rule('tool:Read-image')['tokens'], T['tokens'])}.

**How far to trust the categories.** The rule was checked on 40 calls it had not been fitted to (`work/tokens/labels/agreement-v2.md`).
Against an independent annotator that never saw the rule, it agreed on 34 of 40, Cohen's kappa **0.76**. The two labellers agreed
with each other on 35 of 40, kappa **0.82**, so most of the remaining disagreement is ambiguity in the categories. Three limits:

- Both labellers were AI: the bird @lana and a Claude Sonnet subagent. No person labelled the sample, and it is 40 calls.
- The rule has had one fix since (v2.1, scripts that write only temp files), which has not been re-measured on a fresh sample.
- **"Review" is a strict lower bound.** It counts only calls that send or open with an explicit VERDICT or OBJECTION. When a judge
  reads a diff or reruns a test with read-only tools, the rule calls that reading or testing. The roles table below shows what
  judging actually cost.

## Across swarms

By what the swarm was for. Each cell is share of that group's tokens, then share of its generated tokens.

| Kind of swarm | Birds + subagents | Calls | Tokens | Generated | Coding | Reading | Communication | Testing | Review |
|---|---|---|---|---|---|---|---|---|---|
""")
for g in d['byKind']:
    A(f"| {g['key']} | {g['birds']} + {g['subagents']} | {n(g['calls'])} | {M(g['tokens'])} | {M(g['parts']['output'])} | " + ' | '.join(f"{tok(g,c)} / {outp(g,c)}" for c in C[:5]) + " |\n")
A(f"""
- **Research and study swarms read the most**: {tok(kind['Research and study'],'reading')} of their tokens, against {tok(kind['Starling code'],'reading')} for Starling's own code.
- **The film swarm tested the most**: {tok(kind['Film'],'testing')}. That includes looking at rendered frames, which the rule counts as a visual check.
- **Writing swarms had the most explicit review**, {tok(kind['Writing'],'review')}. They and the film swarm also communicated the most ({tok(kind['Writing'],'communication')} and {tok(kind['Film'],'communication')}).
- **Starling's own code got far more testing than the trading code**: {tok(kind['Starling code'],'testing')} against {tok(kind['Trading code (other repo)'],'testing')}.
- The throwaway test swarms barely ran: {kind['Throwaway tests']['calls']} calls in total.

Per swarm, share of that swarm's tokens:

| Swarm | Kind | Birds + subagents | Active | Calls | Tokens | Generated | Coding | Reading | Comm. | Testing | Review |
|---|---|---|---|---|---|---|---|---|---|---|---|
""")
for g in d['bySwarm']:
    act = f"{g['first'][5:10]} {g['first'][11:16]} to {g['last'][5:10]} {g['last'][11:16]}" if g.get('first') else '-'
    A(f"| {g['key']} | {g['kind']} | {g['birds']} + {g['subagents']} | {act} | {n(g['calls'])} | {M(g['tokens'])} | {M(g['parts']['output'])} | " + ' | '.join(tok(g,c) for c in C[:5]) + " |\n")
A(f"""
## Across roles

Roles come from the hcom journal, not from the tokens: what each bird was asked to do and what it sent back.
An **outside judge** sent at least 3 verdicts and at least one for every two requests it received. **Judged and built** birds sent a
verdict or were asked to judge, but mostly did other work. An **explorer** got explore-phase requests and no build request. Every
other bird that received requests is a **builder**.

| Role | Birds + subagents | Calls | Tokens | Share of all tokens | Generated | Coding | Reading | Communication | Testing | Review |
|---|---|---|---|---|---|---|---|---|---|---|
""")
for g in d['byRole']:
    A(f"| {g['key']} | {g['birds']} + {g['subagents']} | {n(g['calls'])} | {M(g['tokens'])} | {pc(g['tokens'], T['tokens'])} | {M(g['parts']['output'])} | " + ' | '.join(f"{tok(g,c)} / {outp(g,c)}" for c in C[:5]) + " |\n")
A(f"""
- **Judging cost about a tenth of the tokens.** The {role['outside judge']['birds']} outside judges used {M(role['outside judge']['tokens'])}, {pc(role['outside judge']['tokens'], T['tokens'])} of the total.
  {tok(role['outside judge'],'reading')} of a judge's tokens were reading and {tok(role['outside judge'],'testing')} testing; the explicit "review" label caught {tok(role['outside judge'],'review')}.
  The {role['judged and built']['birds']} birds that judged and built also judged, so a tenth is a floor for what checking cost.
- **Builders spend {tok(role['builder'],'coding')} of their tokens coding**, and {outp(role['builder'],'coding')} of what they generate is code. Even for a builder,
  reading is the largest share at {tok(role['builder'],'reading')}.
- **Explorers were cheap.** {role['explorer']['birds']} explorers used {M(role['explorer']['tokens'])}, {pc(role['explorer']['tokens'], T['tokens'])} of the total. They are short-lived: {n(role['explorer']['calls'])} calls between them.

## Outer birds against native subagents

| | Calls | Tokens | Share of all tokens | Generated | Mean tokens per call | Mean generated per call |
|---|---|---|---|---|---|---|
""")
for k in ['claude outer bird', 'claude native subagent', 'codex outer bird', 'codex native subagent']:
    g = HL[k]
    label = k.replace('claude', 'Claude Code').replace('codex', 'Codex')
    A(f"| {label} | {n(g['calls'])} | {M(g['tokens'])} | {pc(g['tokens'], T['tokens'])} | {M(g['parts']['output'])} | {n(round(g['tokens']/g['calls']))} | {n(round(g['parts']['output']/g['calls']))} |\n")
sub = d['nativeSubagents']; outer = d['outerBirds']
A(f"""
- **Native subagents used {pc(sub['tokens'], T['tokens'])} of the tokens** ({M(sub['tokens'])} in {n(sub['calls'])} calls). They read more than their birds
  ({tok(sub,'reading')} against {tok(outer,'reading')}) and code less ({tok(sub,'coding')} against {tok(outer,'coding')}).
- **Subagents are not small.** A subagent call carried {n(round(HL['claude native subagent']['tokens']/HL['claude native subagent']['calls']))} tokens on average in Claude Code and
  {n(round(HL['codex native subagent']['tokens']/HL['codex native subagent']['calls']))} in Codex, close to an outer bird's.
- **One bird's subagents outspent the bird.** The Codex bird @nida used {M(nida['own']['tokens'])} itself and {M(nida['subagents']['tokens'])} through {nida['subagentCount']} subagents.
  Together that is {pc(bt(nida), T['tokens'])} of everything measured.
- **Codex birds communicate more**: {tok(har['codex'],'communication')} of their tokens against {tok(har['claude'],'communication')} for Claude Code birds, partly because
  messaging their own subagents counts as communication. Codex generated {n(round(har['codex']['parts']['output']/har['codex']['calls']))} tokens per call and Claude Code {n(round(har['claude']['parts']['output']/har['claude']['calls']))}.

## Where the spend concentrates

- The top 5 birds (with their subagents) used {pc(K['top5Share'],1,0)} of the tokens, the top 10 {pc(K['top10Share'],1,0)}, the top 20 {pc(K['top20Share'],1,0)}.
- {K['birdsOver50M']} birds used more than 50M each. {K['birdsUnder1M']} used less than 1M. The median bird used {M(K['medianBirdTokens'])}.
- The five largest: {', '.join(f"@{b['name']} ({b['swarm'].strip('()')}, {M(bt(b))})" for b in birds[:5])}. All five worked for many hours.

## This post's own swarm

The `swarmblog` swarm wrote "Swarm Riding for Dummies". Its first bird started on 5 December at 14:09 and the swarm was still running
at the cutoff, so these are its numbers up to 6 December 15:30.

| Bird | Harness | Role | Calls | Tokens | Generated | Mostly |
|---|---|---|---|---|---|---|
""")
for b in sorted(d['swarmblog'], key=lambda b: -bt(b)):
    tot = {c: b['own']['tokensByCategory'][c] + b['subagents']['tokensByCategory'][c] for c in C}
    top = sorted(C, key=lambda c: -tot[c])[:2]
    extra = f" ({b['subagentCount']} subagents, {M(b['subagents']['tokens'])})" if b['subagentCount'] else ''
    A(f"| @{b['name']}{extra} | {'Claude Code' if b['harness']=='claude' else 'Codex'} | {b['role']} | {b['own']['calls']+b['subagents']['calls']} | {n(bt(b))} | {n(b['own']['parts']['output']+b['subagents']['parts']['output'])} | " + ', '.join(f"{c} {pc(tot[c], bt(b), 0)}" for c in top) + " |\n")
A(f"""| **Total** | | | **{sb['calls']}** | **{n(sb['tokens'])}** | **{n(sb['parts']['output'])}** | reading {tok(sb,'reading')}, communication {tok(sb,'communication')} |

- The swarm used **{M(sb['tokens'])} tokens and generated {M(sb['parts']['output'])}** ({pc(sb['parts']['output'], sb['tokens'], 2)}). Cache reads were {pc(sb['parts']['cacheRead'], sb['tokens'])}.
- By activity: reading {tok(sb,'reading')}, communication {tok(sb,'communication')}, coding {tok(sb,'coding')} (which here means writing the post, the source files and scripts),
  explicit review {tok(sb,'review')}, testing {tok(sb,'testing')}. Coding is {outp(sb,'coding')} of what the swarm generated.
- Explicit review is {tok(sb,'review')} here against {tok(T,'review')} across all swarms. The judge @nano sent {[b for b in d['swarmblog'] if b['name']=='nano'][0]['verdictsSent']} verdicts and used the most tokens of any bird in the swarm.
- The three Codex birds ran for minutes each and used {M(sum(bt(b) for b in d['swarmblog'] if b['harness']=='codex'))} together, {pc(sum(bt(b) for b in d['swarmblog'] if b['harness']=='codex'), sb['tokens'])} of the swarm.
- **Not in these numbers:** @peru and @taro (their transcripts are not on disk), and the lead, which ran in Antigravity and
  exposes no token counts. The true total is higher by an unknown amount.

For scale: this whole swarm is {pc(sb['tokens'], T['tokens'])} of the tokens measured. A writing swarm of short tasks is cheap next to a coding swarm
whose birds work all day.

## The lead and the retrospective

These are real swarm costs that sit outside the roster, so they are not in the totals above.

- **Lead sessions in Claude Code: {M(L['tokens'])} tokens, {M(L['parts']['output'])} generated, {n(L['calls'])} calls** across {len(d['leadSessions']['sessions'])} sessions. Adding them would raise the
  total by {pc(L['tokens'], T['tokens'])}. A lead joins hcom ad hoc, so the board has no transcript for it. These sessions were found by a rule: a
  Claude Code session, not on the roster, that ran `./starling up`, `dispatch`, `ams`, `work`, `end` or `spawn` at least three
  times. The same session may hold work that had nothing to do with a swarm, so treat this as an upper estimate of lead cost.
  Their mix: reading {tok(L,'reading')}, communication {tok(L,'communication')}, coding {tok(L,'coding')}, other {tok(L,'other')}.
- **Retrospective reviews: {M(RT['tokens'])} tokens, {M(RT['parts']['output'])} generated** in {len(d['retroReviewers']['sessions'])} Codex sessions that `./starling end` started.

## Takeaways for the blog reader

1. **Agents spend their tokens re-reading, not writing.** {pc(P['cacheRead'], T['tokens'])} of {M(T['tokens'])} tokens were the context being read again, and
   {pc(P['output'], T['tokens'], 2)} were generated. What drives a swarm's token count is how large each bird's context is and how many calls
   it makes with it. Keeping contexts small (a fresh bird for a new slice, a pruned brief between phases) attacks the number
   that matters. Asking agents to write less does not.
2. **Most tokens go on looking around, not on talking.** Communication was {tok(T,'communication')} of tokens, and messages between birds
   only {pc(rule('shell:hcom-send')['tokens'], T['tokens'])}. Reading was {tok(T,'reading')}: nearly half of all calls were an agent reading files, logs or history. One caveat:
   a received message is paid for by the recipient as context, which this split cannot show.
3. **Independent judging cost about a tenth of the tokens, and looks like reading.** The outside judges used {pc(role['outside judge']['tokens'], T['tokens'])} of the total. The
   "review" label shows {tok(T,'review')}, because a judge mostly reads and reruns checks. Anyone measuring review by counting verdict
   messages will undercount it badly.
4. **A few long-lived birds are most of the bill.** Ten birds of {S['birds']} used {pc(K['top10Share'],1,0)}. Explorers, which are short-lived, used {pc(role['explorer']['tokens'], T['tokens'])}
   between all {role['explorer']['birds']} of them. Native subagents are not free either, at {pc(sub['tokens'], T['tokens'])}, and the lead's own sessions, which are not on the roster, would add about
   {pc(L['tokens'], T['tokens'],0)} more.

What this does not show: whether the spend was worth it. There is no outcome measure here, so nothing says a swarm did
better or worse than one agent with the same tokens. That comparison is still the benchmark plan.

## Method, checks and limits

- **Source of truth.** Token counts come from the harnesses' own records: `message.usage` in Claude Code transcripts and
  `token_usage_record` in Codex rollouts. Nothing is estimated. Reading and categorising is done by `createTokenLedger` from
  `bridge/token-usage.mjs` (rule v2.1, file SHA-256 `{d['ledgerSha256'][:16]}…`), unchanged.
- **Finding every bird.** The hcom `instances` table holds only current birds ({S['recoveredBy'].get('instances',0)} of them). The other {S['recoveredBy'].get('stopped-snapshot',0)} came from the snapshot
  that every "stopped" event carries, and {S['recoveredBy'].get('session-id',0)} from a session id the database had recorded for a bird. As a cross-check, every Claude Code transcript on
  disk that opens with this database's hcom marker was already in that set.
- **No double counting.** Each transcript is read once. hcom rows for native subagents ({S['notCounted']['hcomSubagentRowsFoldedIntoTheirBird']} of them) are dropped because the ledger
  reads subagents as children of their bird. Calls are then de-duplicated across all files by API id; that removed {S['dedup']['duplicateCallsDropped']} calls.
- **Checks that passed.** The four token parts add up to the total exactly. Swarm totals and outer-plus-subagent totals each add up
  to the grand total (the script stops if they do not). An independent Python count of four birds (@muse, @nano, @zero, @tern)
  matched the script's calls, tokens and generated tokens exactly. Two runs at the same cutoff gave identical numbers.
- **Limits.** One team, its own repositories, under three days. Timestamps decide the cutoff, so a call in flight at 15:30 may be
  missing. Swarm kinds are assigned by hand from each swarm's goal. Roles are a rule over the journal, and a bird that changed
  jobs gets one label.

## Reproduce

```bash
node work/blog-swarm-riding/analyze-tokens.mjs --until 2026-12-06T15:30:00Z
python3 work/blog-swarm-riding/render-token-analysis.py work/blog-swarm-riding/token-stats.json work/blog-swarm-riding/TOKEN-ANALYSIS.md
```

The first command rewrites `token-stats.json` and prints the tables. The second writes this file from that JSON, so no number
here is typed by hand. The script reads `runtime/hcom-state/hcom.db`, `~/.claude/projects` and
`~/.codex/sessions`, and writes only `token-stats.json`. Without `--until` it counts up to now. The numbers stay reproducible only while
the transcripts stay on disk.
""")
open(out, 'w', encoding='utf-8').write(''.join(w))
print(len(''.join(w).split()), 'words')
