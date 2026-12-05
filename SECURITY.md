# Security

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately through GitHub: open the
repository's **Security** tab and choose **Report a vulnerability**
([direct link](https://github.com/crimeacs/starling/security/advisories/new)). As
[GitHub documents](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability), the report goes privately to the repository's maintainers (its admins
and security managers), not to the public. Please include:

- what you found and where (file, command, route)
- how to reproduce it, from a fresh clone if you can
- what an attacker gains, and what they need first (local user, a web page you visit, a malicious repo)

We aim to reply within 7 days and to agree on a disclosure date with you in that private report. Starling is alpha and maintained by a
small team, so there is no bug bounty.

## In scope

- **The local bridge and board** (`bridge/live-starling-server.mjs`). It listens on `127.0.0.1:4399` only.
  Mutating `POST` routes check `Host`, `Origin` and an `X-Starling-Token` header, to stop a web page you visit
  from driving your swarm (cross-origin requests and DNS rebinding). A way around those checks is in scope.
- **Tokens and state in `runtime/`.** `runtime/bridge-ipc.token` is written with mode `0600`. Anything that leaks
  it, or other `runtime/` state, to another user or off the machine is in scope.
- **The hcom patch** (`install/hcom-starling.patch`) and how `install.sh` builds and wraps hcom, including the
  generated `runtime/hcom-env.sh`.
- **The CLI** (`./starling`): command injection through swarm ids, handles, thread names or task text; a path
  that escapes the swarm's directory or a bird's worktree.
- **The git flight** (`git/`): a way to get unreviewed bytes onto `main`, or to merge a commit other than the one
  the judge approved.
- **`./starling demo`**, which must run nothing and send nothing.

Out of scope: bugs in Claude Code, Codex, Antigravity or upstream hcom themselves (report those to their
maintainers), and anything that needs an attacker who can already run commands as you.

## Threat model, honestly

**Birds run as you.** Each bird is a real Claude Code, Codex or Antigravity session, started with your login and
your account's limits. Starling adds no sandbox beyond what each harness provides:

- **Claude Code birds** are pre-approved for file reads and edits, and for `node`, `python3`, `pytest`, `cargo`,
  `git` and `hcom` commands, so a headless bird does not stop at a prompt nobody will answer. In practice that
  means a bird can run arbitrary code as your user without asking. Your own Claude Code settings and hooks still
  apply.
- **Codex birds** run in Codex's `workspace-write` sandbox with approvals off. They can write their working
  folder and the swarm's room folder, plus any folder you add with `./starling spawn codex --writable <dir>`.
  `./starling spawn codex --yolo` removes the sandbox; use it only when you mean to.
- **Antigravity** runs only inside Google's official app, under that app's own permissions. Starling never wraps
  it.
- **`--trust`** records Claude Code's folder trust for one directory. A trusted folder's settings and hooks can
  run commands, so Starling never does this unless you pass the flag.

What follows from that:

- Run a swarm only on code and in folders you would let these harnesses work on unattended.
- A bird can read anything your user can read, including other projects and credentials on disk. Keep secrets
  out of the folders you point a swarm at.
- Prompt injection is real. A bird that reads a malicious file, issue or web page can be steered. The outside
  judge and the reviewed merge to `main` catch some of the results; they are not a security boundary.
- Birds cannot push or publish on Starling's behalf: merges into `main` need an approver who is not the author, and
  nothing is pushed. That is a workflow rule enforced by Starling's commands, not by the operating system. A bird
  with shell access can still run `git push` itself if your credentials allow it.
- Messages between birds stay on your machine (hcom's local database under `runtime/`). What each harness sends
  to its own model provider is governed by that provider's terms, not by Starling.
