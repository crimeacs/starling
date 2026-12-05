# Swarm tab references

I reviewed eight Mobbin web screenshots before designing the controls. The Mobbin MCP connector was unavailable in this session, so I opened the public catalog and inspected its screenshot images directly.

| Screen | Pattern applied in Starling |
|---|---|
| Front, inbox email thread | Keep the active context and archive action distinct. [Mobbin](https://mobbin.com/explore/screens/3e29dd35-0c1d-4f71-831b-af35c13bf1ec) |
| Better Stack, chart settings | Keep state and labels legible in a compact tool strip. [Mobbin](https://mobbin.com/explore/screens/b4f66ba1-ed00-41a9-b586-ea0853cc49d5) |
| v0, project settings | Make the close control local to the surface it dismisses. [Mobbin](https://mobbin.com/explore/screens/7c09311e-510e-457b-ae73-b8cce0461f51) |
| v0, account dropdown | Put secondary management actions behind one quiet control. [Mobbin](https://mobbin.com/explore/screens/ef2ed79f-6be5-4c17-9cc4-3c5f38993b19) |
| FLORA, saved blocks | Use a search field within the expanded list. [Mobbin](https://mobbin.com/explore/screens/2f1fea13-32c1-4bca-aa40-1c97beece103) |
| Front, centered modal in inbox | Name the action and keep Cancel in the same modal. [Mobbin](https://mobbin.com/explore/screens/4c587c28-69a6-4444-972e-a3feda5c25ec) |
| Notion, wiki confirmation | Pair short completion feedback with Undo. [Mobbin](https://mobbin.com/explore/screens/aaa24696-ae4a-482c-bba7-908163f62959) |
| Front, resolved email | Keep Undo near the status message after removing an item from the active list. [Mobbin](https://mobbin.com/explore/screens/f445cb7a-fbdf-4fba-96c1-aaa0f8e24c59) |

Chrome's Tab Search and VS Code's Open Editors informed the searchable overflow and reordering controls. Starling prioritizes live tabs and keeps archive and restore separate from goal lifecycle. [Chrome tab management](https://support.google.com/chrome/answer/2391819?co=GENIE.Platform%3DDesktop&hl=en-en) · [VS Code tabs](https://code.visualstudio.com/docs/editing/getting-started/userinterface#_tabs)

## Verification and behavior

The [Chrome captures](evidence/) use an isolated bridge with throwaway swarms. Hide, archive and restore change tab preferences in `runtime/swarm-tabs.json`. End follows the existing authenticated Stop route and archives only after that route verifies completion. Undo restores the tab in its current lifecycle. The searchable More panel offers keyboard-accessible move controls. The selected tab stays in the strip, followed in overflow priority by live and then ended tabs.

The CLI exposes the same saved preferences through `./starling swarm list`, `./starling swarm hide <id>`, and `./starling swarm show <id>`.
