# Starling board and components

To see the board that ships, run `./starling demo --no-open` from the repo root and
open the printed URL. It serves the real board with scripted events and no live agents.
Stop the replay with Ctrl-C. Check both themes and the affected interaction in a browser.

The live page comes from `CLIENT_HTML` in [the bridge](../bridge/live-starling-server.mjs).
[The demo](../bridge/demo-server.mjs) reads that same HTML. When adding a browser
module, serve it from both servers. Open tabs use `UI_VERSION` to detect a new client.
See [focused checks](../CONTRIBUTING.md#focused-checks) for the mock and replay tests.

## Standalone component demo

This folder draws Starling's birds and the compact board that lists them. The birds are drawn in code, to SVG or Canvas, with no image files, downloaded fonts, or framework dependencies.

To see it, double-click **[demo.html](demo.html)**. It needs no server and makes no provider calls. Pick **3, 24, or 50 simulated outer agents**, select a row, and send a message. Demo messages stay in the page and are marked simulated. "Open native session" is disabled because the demo has no native-session adapter.

This standalone page has no live connection. Edit its source modules and rebuild it with
`node ui/build-demo.mjs` from the repo root. Changes to the live board can be tested
through the scripted replay above.

## Draw a bird

[starling.mjs](starling.mjs) holds the bird geometry, color and shape variants, and the SVG and Canvas drawing.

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

Each harness has a variant: `copper` for Claude Code, `cobalt` for Antigravity, `jade` for Codex. `variantForId` picks one from a stable ID, so a bird keeps its look whatever its task status. `chick: true` draws a downy fledgling.

`expression` is `idle`, `focused`, `waiting`, `asking`, `done`, or `error`. These are poses, not evidence: a bird drawn `done` does not mark its task completed. `blink` runs from 0 to 1 and `look` from −1 to 1.

Detail follows size: `mini` silhouettes below 30 px, `mid` at 30–55 px, and `full` from 56 px once [flock-stage.mjs](flock-stage.mjs) registers feather-level plumage with `setStarlingPlumage`. Every size is drawn on a 128 × 128 grid (`STARLING_GRID = 128`, perched toes at `STARLING_PERCH = 116.2`).

Pass `label` instead of `decorative: true` when the SVG needs its own accessible name. The caller sets canvas size and device-pixel ratio, and drawing saves and restores the context. The renderer has no timer, so the host schedules any motion and should respect `prefers-reduced-motion`, as the demo's "Blink once" does.

On the live stage, [flock-stage.mjs](flock-stage.mjs) sizes each bird by `stage.agents[].modelTier` (1–3), or by the reported `stage.agents[].model` ID: 0.85× for Claude Haiku, 1.20× for Claude Opus, Codex Astra, and Gemini Pro, and 1.00× for the rest.

## Mount the board

[swarm-ui.mjs](swarm-ui.mjs) and [swarm-ui.css](swarm-ui.css) draw the board: 28 px avatars, 36 px desktop rows, and larger controls for coarse pointers. Include the CSS and give `mountSwarm` our presentation model, **not raw hcom JSON**. [INTEGRATION.md](INTEGRATION.md) shows how to build one from hcom.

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

`adapter` is your code, and the identity values are examples to replace with bindings you observed. Each callback receives a frozen `{id, incarnation, sessionId, key}` for the bird it was invoked on. Check that it is still current before acting; do not act on whichever session is selected later. An action with no binding or no handler is disabled.

`onSend` should return `{kind:'routed', eventId:'…'}`, which means the message was routed, not that an agent read it or acted on it. `{kind:'simulated'}` is accepted only when `demo:true`. Anything else is shown as unverified. A failed send is uncertain, so reconcile it with the journal before retrying.

A row shows name, harness, and state as text. Selecting it shows the task, the artifact reference (text, not a link that opens the file), resolution, the request/reply/review thread (its latest 50 entries), and reported native children. An unrecognized state shows as `unknown`. `children:null` means the snapshot does not expose children, and an array may not be the whole native tree. Listening, inactivity, or silence never proves a task is done. Keep native sessions reachable, and do not add a generic hcom "Stop": [INTEGRATION.md](INTEGRATION.md) explains why stop and kill differ.

## Rebuild and test

From the repo root:

```sh
node ui/build-demo.mjs
node ui/export-characters.mjs
node ui/validate-ui.mjs
```

[build-demo.mjs](build-demo.mjs) bundles [demo-model.mjs](demo-model.mjs) and [demo.mjs](demo.mjs) into demo.html. [export-characters.mjs](export-characters.mjs) writes optional [SVG examples](assets/characters.svg); the runtime draws from code.

[validate-ui.mjs](validate-ui.mjs) runs the code against a mock host, not a real browser, accessibility device, macOS, or harness. The 50-row demo is a layout exercise, **not an M1 capacity benchmark**. The board needs a graphical surface; it is not a plain-text terminal renderer.
