# Security

## Reporting a vulnerability

Do not open a public issue for a security problem. Report it privately through GitHub: open the repository's
**Security** tab and choose **Report a vulnerability**
([direct link](https://github.com/crimeacs/starling/security/advisories/new)). The report goes only to the
repository's maintainers (its admins and security managers), as
[GitHub documents](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).
Include:

- what you found and where (file, command, route)
- how to reproduce it, from a fresh clone if you can
- what an attacker gains, and what they need first (local user, a web page you visit, a malicious repo)
- your environment if relevant (for example, the redacted output of `./starling doctor --json --redact`)

We aim to reply within 7 days and to agree a disclosure date with you in that private report. Starling is
alpha and maintained by a small team, so there is no bug bounty.

## In scope

- The local bridge and board (`bridge/live-starling-server.mjs`). It listens on `127.0.0.1`, port `4399`
  by default; `STARLING_PORT` changes the port. Mutating `POST` routes check `Host` and `Origin` when present
  and require a valid `X-Starling-Token` header. That stops a web page you visit from driving your swarm
  through cross-origin requests or DNS rebinding. A way around those checks is in scope.
- Tokens and state in `runtime/`. `runtime/bridge-ipc.token` is written with mode `0600`. Anything that
  leaks it, or other `runtime/` state, to another user or off the machine is in scope.
- The hcom patch (`install/hcom-starling.patch`) and how `install.sh` builds and wraps hcom, including the
  generated `runtime/hcom-env.sh`.
- The CLI (`./starling`): command injection through swarm ids, handles, thread names or task text, and any
  path that escapes the swarm's directory or a bird's worktree.
- The git flight (`git/`): a way to get unreviewed bytes onto `main`, or to merge a commit other than the
  one the judge approved.
- `./starling demo`, which must run nothing and send nothing.

Out of scope: bugs in Claude Code, Codex, Antigravity or upstream hcom themselves (report those to their
maintainers), and anything that needs an attacker who can already run commands as you.

## Threat model

**Birds run as you.** Each bird is a real Claude Code, Codex or Antigravity session, started with your login
and your account's limits. Starling adds no sandbox beyond what each harness provides.

- Claude Code birds are pre-approved for the `Read`, `Edit`, `Write`, `Glob` and `Grep` tools, for starting
  subagents (`Agent`, `Task`), and for `node`, `python3`, `pytest`, `cargo`, `git` and `hcom` commands, so a
  headless bird does not stop at a prompt nobody will answer. In practice a bird can run arbitrary code as
  your user without asking. Your own Claude Code settings and hooks still apply.
- Codex birds run in Codex's `workspace-write` sandbox with approvals off. They can write their working
  folder, the swarm's room folder, and any folder you add with `./starling spawn codex --writable <dir>`.
  `./starling spawn codex --yolo` removes the sandbox. Use it only when you mean to.
- Antigravity runs only inside Google's official app, under that app's own permissions. Starling never
  wraps it.
- `--trust` records Claude Code's folder trust for one directory. A trusted folder's settings and hooks can
  run commands, so Starling never does this unless you pass the flag.

What this means for you:

- Run a swarm only on code and in folders you would let these harnesses work on unattended.
- A bird can read anything your user can read, including other projects and credentials on disk. Keep secrets
  out of the folders you point a swarm at.
- Prompt injection is real. A bird that reads a malicious file, issue or web page can be steered. The outside
  judge and the reviewed merge to `main` catch some of the results. They are not a security boundary.
- Starling's reviewed merge is local and requires an approver other than the bird whose branch is merging. A
  bird with shell access can bypass that workflow, including running `git push` if your credentials allow it.
- Messages between birds stay on your machine, in hcom's local database under `runtime/`. What each harness
  sends to its own model provider is governed by that provider's terms, not by Starling.
