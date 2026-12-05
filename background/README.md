# Optional historical research

`swarm-derisk-kit-2026-12-03.zip` is the unchanged earlier research kit. Its SHA-256 is:

`8bb36b24ec02ddfc92b24ffb9d9ef1ef2035b6d4fb59053c2bb295913695f455`

**The user subsequently asked us to simplify and focus on collaboration.** The active direction is in the handover root. Earlier Paseo-first selection, custom coordinator architecture, and broad acceptance gates are historical proposals; they are not requirements for this milestone.

The archive is retained to avoid rediscovering concrete evidence:

- Powerpack reader probes reproduced empty observations above 2/4 MiB thresholds and an mtime-based working-to-waiting heuristic.
- An independent bounded reader passed 21 reader cases, five activity cases, and input-bound assertions; maximum observed read was 262,145 bytes.
- A synthetic SQLite coordination model passed 29 tests after independent review, including delayed child discovery, late acknowledgments, stale inclusive usage, and resumed work after review.
- Source notes describe native-child, configuration, authentication, renderer, and distribution concerns.

Those tests ran in Linux with fake runtimes or extracted MIT bridge functions. They are not real provider tests, Mac performance evidence, or a working extension. The model assumes trusted adapter observations, does not implement provider cancel/approval delivery, and cannot fence real filesystem writes.

Open this material only when a concrete implementation issue makes it useful. No Google renderer assets, user credentials, or project repository are included.
