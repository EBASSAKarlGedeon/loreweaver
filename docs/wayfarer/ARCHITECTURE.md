# Wayfarer Architecture

## Design rule

Wayfarer is a layer around the chat, never a replacement for it. The chat, message list, swipes, branches,
and group mechanics remain Loreweaver's. Wayfarer owns only campaign state and the UI that displays it.

## Runtime shape

```text
#sheld
  #wayfarer-hud        inserted before #chat
  #chat                untouched message list
  #form_sheld          untouched composer
  #wayfarer-dock       right-side panel / fixed mobile sheet
  #wayfarer-scrim      mobile-only backdrop
#wayfarer-toast        body-level feedback
```

On desktop the dock is absolutely positioned inside `#sheld`; opening it adds a right margin to the HUD,
chat, and composer so no message is hidden. On screens up to 760 px the dock becomes a fixed sheet below
the Loreweaver top bar, the scrim appears, and the chat keeps its full width.

## Modules

```text
public/scripts/extensions/wayfarer/
  index.js              controller, lifecycle, transport, settings, import/export, event wiring
  manifest.json         built-in extension manifest
  style.css             scoped HUD, dock, panels, forms, map, responsive and light rules
  src/
    constants.js        schema version, prompt key, tiers, templates, defaults, limits
    schema.js           entity/campaign creation, normalization, clamps
    util.js             ids, escaping, safe conversion, hashes, debounce, token estimate
    entities.js         name resolution, name grants, merge, aliases/titles, proposals
    ops.js              whitelisted bookkeeping operations and evidence gate
    snapshot.js         bounded prompt injection and compact state digest
    director.js         prompt contract, JSON parsing, validation, strict repair path
    adopt.js            raw-transcript adoption prompt and apply path
    ui/
      dock.js           eight-tab shell
      header.js         HUD markup and controls
      panels.js         panel routes and forms
      components.js     HUD, avatars, pills, bars, sections, echoes
```

All modules are plain ES modules. There is no build step, no framework, and no server endpoint.

## State ownership

### Chat metadata

`chatMetadata.wayfarer` holds the normalized campaign:

```text
schema, active, startedAt, title,
world { name, template, ritualRequired, notes },
hero (entity), cast { id: entity }, present [id],
scene { location, region, time, day, weather, situation },
map { pins, regions }, threads, memory, journal, proposals,
seq, lastMessageIndex, timelineDirty, director { ... }, adoption
```

`normalizeState` is the only gatekeeper for loaded state. It rebuilds missing resources from the selected
template, clamps coordinates and resource values, drops invalid references, and keeps the last 200 journal
entries. A state loaded from an older build therefore gains fields instead of breaking the panel.

### Message metadata

Each completed director pass writes a small receipt to `message.extra.wayfarer`: sequence, timestamp,
summary, and up to eight chips. Echoes render from this receipt, not from a second copy of state. Editing,
swiping, or deleting an already-bookkept message marks the timeline dirty and removes its receipt; the next
turn rebuilds the state from the recent transcript before applying new bookkeeping.

## Turn lifecycle

1. `GENERATION_ENDED` fires with `chat.length` (one past the new message). `resolveAssistantIndex` maps that
   payload to the completed assistant message before scheduling.
2. `scheduleTurn` checks the campaign and the auto-director setting, then debounces for 650 ms.
3. `runTurn` skips user/system messages, serializes against the current busy flag, and guards against a chat
   switch by comparing the captured state object with the live state after the network call.
4. `runDirector` builds a bounded state digest and transcript window and sends **one** request to the selected
   free Connection Manager profile.
5. Valid JSON is normalized and clamped. Invalid JSON gets exactly one strict repair request. A second
   failure is reported to the Journal and leaves the old state untouched.
6. A successful `scene` becomes a `scene.set` op, followed by the validated ops. Every op passes the evidence
   gate unless it came from adoption or a manual control.
7. `applyOps` enforces the op limit, duplicate fingerprints, and the per-turn memory cap, then records chips,
   proposals, errors, and warnings.
8. State is saved to metadata; the receipt is attached to the message; the Journal gets a new entry.

A chat switch during the network call discards the result. A timeline edit before the next pass triggers a
rebuild from the last 30 turns instead of applying bookkeeping to stale facts.

## Director contract

The model must return one JSON object:

```json
{"scene":{"location":"","region":"","time":"","weather":"","situation":"","advanceDay":false},
 "ops":[{"op":"...","evidence":"..."}],
 "summary":"one or two sentences"}
```

Supported operations: `scene.set`, `hero.resource`, `hero.tier`, `hero.level`, `hero.stat`, `hero.ability`,
`hero.condition`, `name.grant`, `cast.meet`, `cast.update`, `cast.leave`, `thread.open`, `thread.resolve`,
`memory.add`, `memory.archive`, `map.pin`, `map.move`.

Parsing is forgiving about wrappers, keyed op objects, tag/type/action aliases, and top-level arrays, but
validation is strict about shape: unknown ops are skipped, string fields are capped, numeric fields are
clamped, and every accepted op needs an evidence quote. This is intentionally not a code-execution surface.

## Naming

Entities have a stable `id`, a `designation` used before a name is earned, an optional `name`, `aliases`,
`titles`, and a `names` history. `findEntity` resolves by id, name, designation, or alias. Grants that
collide with another entity create a merge proposal instead of overwriting. In a ritual world a named
monster becomes a pending proposal until an explicit ritual grant passes.

## UI

- `headerHtml` is a compact HUD: hero name/tier, scene, resources, active thread count, and dock toggle.
- `dockHtml` renders eight icon-above-label tabs; below 760 px labels are hidden and icons remain tappable.
- `panels.js` returns HTML strings only; all dynamic text is escaped with `esc`.
- Forms are delegated at document level through `data-wf-form`; buttons through `data-wf-action`.
- All CSS is scoped under `#wayfarer-*` or `.wf-*`, with light-theme overrides on `body.light`.
- Animations are short and disabled under `prefers-reduced-motion`.

## Persistence and transport

- `saveState` writes `chatMetadata.wayfarer` and uses `saveMetadataDebounced` except for start/end/import.
- `saveChat` is used when a message receipt is removed or added.
- `ConnectionManagerRequestService.sendRequest(profileId, messages, maxTokens, custom, overridePayload)`
  is the only network path. The profile list is filtered to free models and excludes GLM.
- `reasoning_effort: 'none'` is sent at the top level because the Nemotron server transport ignores a nested
  `reasoning` object and would otherwise spend the output budget on reasoning.
- `setExtensionPrompt(PROMPT_KEY, text, 1, 4, false)` installs the bounded injection at chat depth 4.
- The injection carries the exact hero sheet and a priority-20 `NARRATION` contract. The main model must not
  name or quantify HP, MP, stamina, levels, XP, coins, tiers, checks, rolls, trackers, or status headers. Exact
  values stay in the prompt because they are authoritative; the contract keeps them out of the prose.
- Resource receipts store the previous value and the signed change. `echoHtml` renders the delta as a chip,
  so mechanics are visible in the interface and absent from the story text.

## Failure behavior

- No free profile: visible Settings error; no director call.
- Invalid JSON: one repair call; if it still fails, no ops are applied.
- Empty response: explicit `Director JSON invalid` error, with finish reason when available.
- Chat switch during a call: result discarded; toast reports it.
- Import: normalized before replacement, then confirmed; malformed files leave the old state.
- Unknown display data: text is escaped, unknown references are dropped, and empty panels show a hint.