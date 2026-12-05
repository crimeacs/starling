# Code-native starlings and compact Swarm UI

Open **[demo.html](demo.html)** directly in a modern browser—double-clicking the file is sufficient. It contains its JavaScript and CSS, requires no server, and makes no provider calls. Choose **3, 24, or 50 simulated outer agents**, select a row, inspect the task and conversation, and send a demo message. Demo messages stay in the page and receive an explicit simulated receipt. “Open native session” remains disabled because the demo has no native-session adapter.

This code-native renderer supersedes the earlier raster avatar pack. There are no bitmap assets, downloaded fonts, image decoders, framework dependencies, or external character assets to load.

## What is included

- [starling.mjs](starling.mjs): original bird geometry, deterministic color/shape variants, SVG markup, and Canvas drawing.
- [swarm-ui.mjs](swarm-ui.mjs): normalized presentation state, markup, and a small mount/update/callback layer.
- [swarm-ui.css](swarm-ui.css): compact monospace roster, 28 px avatars, 36 px desktop rows, and larger coarse-pointer controls.
- [demo-model.mjs](demo-model.mjs), [demo.mjs](demo.mjs): explicitly simulated collaboration data and interactions.
- [build-demo.mjs](build-demo.mjs): bundles those local sources into the standalone HTML file.
- [export-characters.mjs](export-characters.mjs): exports [SVG examples](assets/characters.svg) from the same geometry. These are optional previews; the runtime draws directly from code.
- [INTEGRATION.md](INTEGRATION.md): verified hcom commands, identity/state mapping, and control semantics.

The existing Antigravity pane remains the preferred renderer for the eventual integration. Its exact mixed-harness integration API is still unverified. These components are reusable drawing and presentation code; this package does not install a pane extension or provide a live bridge/server.

## Draw a character

The character is authored on a 128 × 128 coordinate system (`STARLING_GRID = 128`, perched toes at `STARLING_PERCH = 116.2`) with multi-level detail (`full` ≥ 56 px when [flock-stage.mjs](flock-stage.mjs) registers feather-level plumage via `setStarlingPlumage`, `mid` at 30–55 px, and crisp `mini` silhouettes below 30 px). The three harness variants are `copper` (Claude Code), `cobalt` (Antigravity), and `jade` (Codex), plus downy juvenile fledglings (`chick: true`). A stable ID selects a repeatable variant, independent of changing task status.

```js
import {
  renderStarlingSvg, drawStarling, variantForId, starlingShapes,
} from './starling.mjs';

const options = {
  variant: variantForId('local-room/nova'),
  expression: 'focused', blink: 0, look: 0, theme: 'light',
};

avatarElement.innerHTML = renderStarlingSvg({
  ...options, size: 28, decorative: true,
});
drawStarling(canvasContext, 0, 0, 28, options);
const primitives = starlingShapes(options); // For a native drawing port.
```

Supply `label` instead of `decorative: true` when the SVG itself needs an accessible name. The board's avatars are decorative because the adjacent name and state supply real text. Canvas sizing and device-pixel ratio belong to the caller; drawing saves and restores the context.

Expressions are `idle`, `focused`, `waiting`, `asking`, `done`, and `error`; `blink` ranges from 0 to 1 and `look` from −1 to 1. These are poses, not execution evidence. In particular, the standalone happy/`done` pose does not mark a board task completed.

The renderer has no internal clock or continuous animation timer. The demo's “Blink once” schedules one short animation and honors `prefers-reduced-motion`. Any embedding host owns motion scheduling and should preserve that behavior.

### Model size on the live stage

The canvas prefers `stage.agents[].modelTier` (1–3). Older snapshots use the reported `stage.agents[].model` ID. Tier 3 also has a fuller chest and wider wing. Each tier scales the bird's fitted size, including its ring and pointer target. The lead has its own base size and perch.

| Reported family | Scale |
| --- | ---: |
| Codex Astra | 1.20× |
| Codex Sol | 1.00× |
| Claude Opus | 1.20× |
| Claude Sonnet | 1.00× |
| Claude Haiku | 0.85× |
| Gemini Pro | 1.20× |
| Gemini Flash | 1.00× |
| Missing or other model ID | 1.00× |

These are relative visual tiers within each harness. For example, `gpt-6.2-astra` is larger than `gpt-6.2-sol`, and `claude-opus-5-5` is larger than a Sonnet bird in the same role. The snapshot's model ID also remains available in the bird tooltip.

## Mount the compact board

Include `swarm-ui.css` in the host. Feed `mountSwarm` our presentation model, **not raw hcom JSON**:

```js
import { mountSwarm } from './swarm-ui.mjs';

const model = {
  title: 'Swarm', demo: false,
  agents: [{
    id: 'local-room/nova', incarnation: 17,
    sessionId: 'verified-provider-session',
    name: 'Nova', provider: 'Claude Code', state: 'active',
    task: 'Review the delivery change',
    artifact: 'src/hooks/common.rs',
    children: null, thread: [],
  }],
};

const view = mountSwarm(panelElement, model, {
  async onSend(target, body) {
    await adapter.requireCurrent(target);
    return adapter.send(target, body); // Validated receipt, as described below.
  },
  async onOpenSession(target) {
    await adapter.requireCurrent(target);
    return adapter.openSession(target);
  },
});

view.update(nextVerifiedSnapshot);
view.select('local-room/nova');
// On host teardown:
view.destroy();
```

`adapter` above is an illustrative application boundary, not a supplied implementation. The example identity values must be replaced with observed bindings. Every callback receives a frozen captured `{id, incarnation, sessionId, key}`. Revalidate that captured target against current adapter state before acting; do not silently substitute whichever session is selected later. Missing bindings or missing handlers disable the corresponding actions.

A routed receipt requires `{kind:'routed', eventId:'…'}` and means the message was routed, not that an agent read or acted on it. `{kind:'simulated'}` is accepted only for `demo:true`. Other results remain unverified; failures remain uncertain and require journal reconciliation before retrying.

## Preserve truthful detail

Rows show name, harness, and explicit state text. Selection exposes the current task, artifact reference, resolution text, request/reply/review conversation, and reported native children. Artifact references are currently text, not automatically opened files. Conversation evidence is supplied by the adapter, and the displayed thread is bounded to its latest 50 entries.

Unknown state values normalize to `unknown`. `children:null` means the snapshot does not expose children; an array means reported children, not necessarily a complete native tree. Listening, inactivity, or silence never proves completion. Keep native sessions reachable and follow [INTEGRATION.md](INTEGRATION.md); a generic hcom “Stop” would conflate different operations.

## Rebuild and validate

From the handover root:

```sh
node ui/build-demo.mjs
node ui/export-characters.mjs
node ui/validate-ui.mjs
```

[validate-ui.mjs](validate-ui.mjs) exercises the code with a mock host. Those checks are not actual browser rendering, accessibility-device testing, macOS execution, or harness integration. The 50-row demo is a layout exercise, **not an M1 capacity benchmark**. The next integration remains the real three-harness collaboration described in the parent handover.

The design aims for terminal-style density in an editor pane. SVG and Canvas require a graphical surface; this component is not a plain-text terminal renderer. Harness names, agent names, and state remain explicit text so a later TTY view can preserve the same meaning.
