# Starling retrospective for swarmblog

Reviewed 129 events (#11793 through #12170) from the goal that started 2026-12-05T14:08:04.876Z.
Journal SHA-256 `795f8140c58837bda7b71b09b5220344d8cdf20aceac59294c8a352849d31f42`.

# PR proposal — Make Starling’s handoffs and completion verifiable

The journal records acceptance of both deliverables. The blog post passed its second review at **#12145**. The Russian teaser passed at **#12169**, after the first close at **#12148** and the operator reopen at **#12156**. The clearest CLI defect is independently reproducible from committed source. The main workflow gap is that Starling could close the goal without a record of which deliverables still needed review.

I parsed all **129 records** in five chunks after extracting the event sequence. The scoped journal runs from **#11793** through **#12170**. I inspected committed Starling source at `66d0c942`. The post and teaser are absent from that revision, and the original Telegram thread was inaccessible during the review. The reported 16-question coverage, artifact hashes, and validation results therefore come from the journal.

## 1. Track required reviews before closing a goal

**Change.** Let a goal declare which artifacts require independent acceptance. Show each artifact’s review state on the board and require an `ACCEPT` tied to its current digest before offering or recording successful completion. Provide an explicit way to end an unfinished goal.

**Evidence.** The teaser assignment asked for a character count (**#12091**), and its author reported 922 characters (**#12106**). The post passed review (**#12145**) and the lead closed the swarm with the teaser described as done (**#12148**). The first explicit teaser review request came after reopen (**#12156**, **#12164**), and the review passed **8m 34s** after the first close (**#12169**). Whether teaser review was intended at the time of the first close is inconclusive. The current completion projection uses room rows and board cards, and the explicit end path can settle the board without checking required artifact verdicts. `adapter/visual-beats.mjs:616–638`, `bridge/live-starling-server.mjs:1870–1878`, `starling:1455–1495`, `adapter/ams.mjs:473–485`.

**Acceptance check.** Replay a two-artifact goal. A post acceptance plus a teaser author acknowledgment leaves the teaser visibly pending and rejects a successful close. A linked verdict for the teaser’s current digest enables close. A verdict for an earlier digest leaves it pending. An explicit unfinished close records the outstanding review.

## 2. Reject the unsupported `dispatch --swarm` flag and correct CLI help

**Change.** Make `dispatch` reject `--swarm` before the `--` separator, with a diagnostic explaining how to address the recipient. Preserve literal message text after `--` and existing bare prose. Advertise the supported `up --label`, `up --goal`, and `status --swarm` flags.

**Evidence.** The writer removed the unsupported flag from the example (**#12083**, **#12085**). In a read-only probe of the committed parser, the flag and its value became part of the outgoing body and produced no swarm selection. The missing help entries were reported at **#12136** and **#12144** and are visible in the committed source. The journal shows the example being corrected. It establishes no misdelivery. `starling:645–665`, `starling:879–921`, `starling:1037–1059`, `starling:2476–2483`, `starling:2503–2511`.

**Acceptance check.** In `validation/cli-regressions.test.mjs`, pass the unsupported flag before `--` and assert a nonzero exit and zero sends. Pass the same text after `--` and assert that it arrives verbatim. Assert that help lists the three supported flags.

## 3. Keep exploration submissions private until selection

**Change.** Give AMS a lead-only candidate submission path. Withhold candidate summaries from peer delivery and the shared board until the lead opens the results or selects a candidate.

**Evidence.** The three exploration requests called for independent work (**#11833**, **#11835**, **#11837**). One candidate summary was addressed to the lead and other explorers, and Starling recorded delivery to `lozi` before `lozi` submitted its own candidate (**#11883**, **#11902**, **#11907**). The initial draft write was already recorded at **#11901**. The exposure is observable. Its effect on either candidate is inconclusive. `starling:2355–2375` issues the independence prompt, while `bridge/live-starling-server.mjs:1880–1886` projects AMS from the goal’s events.

**Acceptance check.** In a three-explorer fixture, the first submission is visible to the lead while the other explorers receive zero candidate messages and see zero candidate summaries on the shared board. Opening the results reveals the recorded submissions once.

## 4. Separate blind probes from ordinary artifact review

**Change.** For an opt-in blind probe, give the reviewer the variants and the sources needed to assess their claims. Withhold the canonical artifact, its identifying digest, and the answer key until the reviewer records a variant, the false claim, and a source. Record ordinary artifact review and blind-probe results separately.

**Evidence.** The first review caught substantive problems despite the automated check passing (**#12127**), and the second review verified the corrections (**#12145**). Both A/B rounds also provided the canonical artifact path and hash, and the recorded tool calls compared both variants directly against that artifact (**#12109**, **#12113**, **#12139**, **#12141**). The judge identified and explained both false claims. The run cannot establish blind detection because either planted copy could be identified by comparison with the canonical bytes. `starling:2401–2455`, `docs/blog/agentic-swarms.md:108–114`.

**Acceptance check.** Run two fixtures with the planted variant swapped. Before the answer is recorded, the reviewer can read the variants and factual references but cannot retrieve the canonical bytes, identifying digest, or answer key through the review interface. A correct label without the false claim and a supporting source earns zero blind-probe credit.

## 5. Measure time waiting for work and time waiting for capacity

**Change.** Reuse Starling’s work queue and launch receipts to track when a task becomes eligible, a worker becomes ready, a request is sent, delivery is observed, and a reply arrives. Record dependencies and reserved roles so the board can explain why an eligible worker is waiting. Carry these timestamps into the scoped retrospective.

**Evidence.**

| Observed interval | Journal evidence |
| --- | --- |
| Request to observed recipient activity took **59–110 ms** on six paired requests. Two others took **566 ms** and **1.525 s**. | #12057→#12058, #12088→#12089, #12109→#12110, #12130→#12131, #12139→#12140, #12164→#12165, #11833→#11838, #12091→#12093 |
| The writer’s process exit to renewed readiness took **18.0 s**. The write request followed **29.8 s** later. The last candidate reply to the write request spanned **16m 01s**. | #12018→#12046→#12057, #11939→#12057 |
| The replacement judge became ready **71.6 s** before the first review request. The teaser writer became ready **29.5 s** before assignment. The teaser waited **12m 32s** from author acknowledgment to review request. | #12077→#12109, #12080→#12091, #12106→#12164 |

These are observed intervals. A listening worker can hold a claim, have unread work, or be reserved for a dependency. The journal cannot establish how much idle capacity was avoidable, how much of the 16-minute gap was downtime, or whether faster transport would have changed the outcome. It records one process exit and renewed readiness. The broader restart, Flash `429`, and ignored `--name` are participant reports (**#11907**, **#12057**, **#12085**, **#12102**), without the original launch receipt or provider response needed to diagnose them. Committed code already has distinct hcom and Antigravity naming paths. `bridge/swarm-work.mjs:10–39` and `:79–97`, `bridge/spawn-launch.mjs:93–111`, `starling:1761–1766` and `:1812–1833`, `bridge/swarm-retro.mjs:99–115`.

**Acceptance check.** With a fake clock, make an independent reviewer ready before its artifact dependency. The board reports the dependency wait and sends zero review requests until the artifact is ready. Once eligible, exactly one request is sent, including after bridge restart. The retrospective reports separately the dependency wait, eligible-to-dispatch delay, and send-to-observed-delivery interval. A missing event yields an unknown interval.
