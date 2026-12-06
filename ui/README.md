# Code-drawn starlings and the compact Swarm board

Double-click **[demo.html](demo.html)** to open it in a modern browser. The file contains its own JavaScript and CSS, needs no server, and makes no provider calls. Pick **3, 24, or 50 simulated outer agents**, select a row to see its task and conversation, and send a demo message. The message stays in the page with a receipt marked simulated. "Open native session" is disabled: the demo has no native-session adapter.

The birds are drawn in code and replace the earlier raster avatar pack: no bitmaps, downloaded fonts, image decoders, framework dependencies, or external character assets.

## Files

- [starling.mjs](starling.mjs): original bird geometry, deterministic color and shape variants, SVG markup, and Canvas drawing.
- [swarm-ui.mjs](swarm-ui.mjs): normalized presentation state, markup, and a small mount/update/callback layer.
- [swarm-ui.css](swarm-ui.css): compact monospace roster, 28 px avatars, 36 px desktop rows, and larger controls for coarse pointers.
- [demo-model.mjs](demo-model.mjs), [demo.mjs](demo.mjs): simulated collaboration data and interactions.
- [build-demo.mjs](build-demo.mjs): bundles those local sources into the standalone HTML file.
- [export-characters.mjs](export-characters.mjs): exports [SVG examples](assets/characters.svg) from the same geometry. They are optional previews; the runtime draws from code.
- [INTEGRATION.md](INTEGRATION.md): verified hcom commands, identity and state mapping, and what each control does.

This is drawing and presentation code only. It installs no pane extension and provides no live bridge or server. The existing Antigravity pane is still the preferred renderer for the eventual integration. Its mixed-harness integration API is still unverified.

## Draw a character

A bird is drawn on a 128 × 128 grid (`STARLING_GRID = 128`, perched toes at `STARLING_PERCH = 116.2`). Detail follows size:

- `full` at 56 px and above, once [flock-stage.mjs](flock-stage.mjs) registers feather-level plumage with `setStarlingPlumage`
- `mid` at 30–55 px
- `mini`, a crisp silhouette, below 30 px

Harness variants are `copper` (Claude Code), `cobalt` (Antigravity), and `jade` (Codex), plus downy juvenile fledglings (`chick: true`). A stable ID always gets the same variant, whatever its task status.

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

Pass `label` instead of `decorative: true` when the SVG needs its own accessible name. Board avatars are decorative because the adjacent name and state are real text. The caller owns canvas sizing and device-pixel ratio; drawing saves and restores the context.

Expressions are `idle`, `focused`, `waiting`, `asking`, `done`, and `error`. `blink` runs from 0 to 1 and `look` from −1 to 1. Expressions are poses, not evidence of execution: the happy `done` pose does not mark a board task completed.

The renderer has no clock or animation timer. The demo's "Blink once" schedules one short animation and respects `prefers-reduced-motion`. An embedding host owns motion scheduling and should do the same.

### Model size on the live stage

The canvas uses `stage.agents[].modelTier` (1–3), or the reported `stage.agents[].model` ID for older snapshots. The tier scales the bird's fitted size, including its ring and pointer target. Tier 3 also gets a fuller chest and wider wing. The lead has its own base size and perch.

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

Tiers are relative within a harness: `gpt-6.2-astra` is larger than `gpt-6.2-sol`, and `claude-opus-5-5` is larger than a Sonnet bird in the same role. The tooltip still shows the snapshot's model ID.

## Mount the compact board

Include `swarm-ui.css` in the host and give `mountSwarm` our presentation model, **not raw hcom JSON**:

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

`adapter` is your own application boundary; none is supplied. Replace the example identity values with observed bindings. Each callback receives a frozen `{id, incarnation, sessionId, key}` captured for its target. Revalidate it against current adapter state before acting, and never silently substitute whichever session is selected later. A missing binding or handler disables its action.

Send receipts:

- `{kind:'routed', eventId:'…'}` means the message was routed, not that an agent read it or acted on it.
- `{kind:'simulated'}` is accepted only when `demo:true`.
- Anything else stays unverified. A failure is uncertain: reconcile with the journal before retrying.

## Show only what is known

A row shows name, harness, and state as text. Selecting it adds the current task, artifact reference, resolution text, request/reply/review conversation, and reported native children. Artifact references are text and do not open files yet. The adapter supplies the conversation; the thread keeps its latest 50 entries.

Unknown states become `unknown`. `children:null` means the snapshot does not expose children; an array lists reported children, not necessarily the whole native tree. Listening, inactivity, or silence never proves completion. Keep native sessions reachable and follow [INTEGRATION.md](INTEGRATION.md): a generic hcom "Stop" would conflate different operations.

## Rebuild and validate

From the handover root:

```sh
node ui/build-demo.mjs
node ui/export-characters.mjs
node ui/validate-ui.mjs
```

[validate-ui.mjs](validate-ui.mjs) exercises the code with a mock host. It does not cover real browser rendering, accessibility devices, macOS, or harness integration. The 50-row demo is a layout exercise, **not an M1 capacity benchmark**. The next integration is still the real three-harness collaboration in the parent handover.

The board aims for terminal-like density in an editor pane, but SVG and Canvas need a graphical surface, so it is not a plain-text terminal renderer. Harness names, agent names, and state stay as text so a later TTY view can keep their meaning.
