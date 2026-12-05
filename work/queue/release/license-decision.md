# License for Starling: decision for the founder

**Recommendation: Apache-2.0.** The alternative is MIT. Either lets the project spread; the founder picks.
Nothing has been added to the repo yet: the README links `LICENSE`, which the founder's choice creates.

| | Apache-2.0 | MIT | AGPL-3.0 / source-available |
|---|---|---|---|
| Companies can adopt without a legal review fight | yes | yes | often blocked by corporate policy |
| Explicit patent grant from contributors, and patent-retaliation clause | **yes** | no | AGPL: yes |
| Length / simplicity | long, with a NOTICE file | 20 lines | long |
| Compatible with hcom (MIT, the dependency we build) | yes | yes | yes |
| Stops a cloud vendor from hosting Starling as a paid service without giving back | no | no | AGPL: partly |
| Fits "easy open-source swarm tool, go viral" | yes | yes | works against it |

Why Apache-2.0 over MIT: Starling coordinates agents from several vendors, and contributors may include
people at those companies. The explicit patent grant is what corporate legal teams look for before they let
engineers contribute or adopt a tool. MIT is a fine choice if the founder values the shortest possible license
over that.

Dependency obligations, whichever is chosen:
- **hcom** (github.com/aannoo/hcom, MIT, © 2025 aannoo): `install.sh` clones it and applies
  `install/hcom-starling.patch`. Keep hcom's MIT notice; it is already in `validation/HCOM_LICENSE.txt`.
  Upstreaming the patch to hcom is good citizenship and makes installs simpler.
- **No other runtime dependencies** (the CLI and bridge use only Node built-ins).
- The film's music and generated footage: check the license of each source in `film/swarm-riding/` before
  the video is attached to a public release.

To apply: add the license text as `LICENSE` at the root, plus a `NOTICE` (Apache) naming the copyright holder
the founder chooses (person or company).
