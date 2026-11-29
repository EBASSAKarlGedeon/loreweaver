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
    trackers.js         world tracker definitions, per-entity seeding, scope/flags
    ops.js              whitelisted bookkeeping operations and evidence gate
    snapshot.js         bounded prompt injection, compact state digest, thread pressure
    timeline.js         per-message state snapshots, restore, trim, rewind
    director.js         prompt contract, JSON parsing, validation, strict repair path
    adopt.js            raw-transcript adoption prompt and apply path
    checks.js           local d20/d100 referee, DC bands, crits, spend, pending injection
    death.js            life-tracker death record, ending prompt and composer lock
    facts.js            durable Fact Ledger, evidence, supersession, secret knowledge
    chronicle.js        scene/chapter roll-up on a separate Chronicler profile
    continuity.js       manual continuity findings and quote verification
    atlas.js            Memory Atlas projection and World Index links
    lore.js             active World Info retrieval, keyword/selective/chance gates and caps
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
world { name, template, ritualRequired, notes, trackers [definition] },
hero (entity), cast { id: entity }, present [id],
scene { location, region, time, day, weather, situation },
map { pins, regions }, threads, memory, lore { entries }, ledger { facts },
chronicle { scenes, chapters }, continuity { findings }, journal, proposals,
seq, lastMessageIndex, timelineDirty, director { ... }, adoption
```

`normalizeState` is the only gatekeeper for loaded state. It rebuilds missing resources from the selected
template, clamps coordinates and resource values, drops invalid references, and keeps the last 200 journal
entries. A state loaded from an older build therefore gains fields instead of breaking the panel.

### Tracker model

A world definition is `{ key, label, scope, start, max, visible, header, locked, unlimited, cap, order }`.
`scope` decides whether it seeds the hero, the cast, or both. `seedEntityTrackers` materializes a definition
as a per-entity `resource`; the definition stays authoritative for label, cap, visibility and locks. A sheet
removal records the key in `entity.trackerOptOut`, and normalization respects that list until an explicit world
definition is saved again. A tracker added only to an NPC is deliberately not promoted to the world table.

### Message metadata

Each completed director pass writes a receipt to `message.extra.wayfarer`: sequence, timestamp, summary, up
to eight chips, and a full `snapshot` of the normalized state at that turn. Echoes render from the receipt.
The snapshot is the exact recovery point: editing, swiping, or deleting a bookkept message restores the
nearest earlier snapshot, trims later receipts, and re-runs the affected assistant turn. Old chats without
snapshots fall back to the bounded transcript rebuild.

## Turn lifecycle

1. `GENERATION_ENDED` fires with `chat.length` (one past the new message). `resolveAssistantIndex` maps that
   payload to the completed assistant message before scheduling.
2. `scheduleTurn` checks the campaign and the auto-director setting, then debounces for 650 ms.
3. `runTurn` skips user/system messages, serializes against the current busy flag, and guards against a chat
   switch by comparing the captured state object with the live state after the network call.
4. `refreshLore` reads the active World Info through Loreweaver's loader, activates eligible entries against
   the recent prose and scene, and caches the bounded result in state.
5. `runDirector` builds a bounded state digest, active lore and transcript window and sends **one** request to
   the selected free Connection Manager profile.
6. Valid JSON is normalized and clamped. Invalid JSON gets exactly one strict repair request. A second
   failure is reported to the Journal and leaves the old state untouched.
7. A successful `scene` becomes a `scene.set` op, followed by the validated ops. Every op passes the evidence
   gate unless it came from adoption or a manual control.
8. `applyOps` enforces the op limit, duplicate fingerprints, the per-turn memory cap, tracker locks and caps,
   and then records chips, proposals, errors, and warnings. XP can cross a level threshold and carry the
   remainder.
9. State is saved to metadata; the receipt and snapshot are attached to the message; the Journal gets a new
   entry. A failure stores its error receipt and snapshot too, so the turn can be retried.

A chat switch during the network call discards the result. Editing or deleting a bookkept message restores the
previous snapshot before re-running; old chats without snapshots trigger a rebuild from the last 30 turns.

## Director contract

The model must return one JSON object:

```json
{"scene":{"location":"","region":"","time":"","weather":"","situation":"","advanceDay":false},
 "ops":[{"op":"...","evidence":"..."}],
 "summary":"one or two sentences"}
```

Supported operations: `scene.set`, `hero.resource`, `hero.tier`, `hero.level`, `hero.xp`, `hero.stat`,
`hero.ability`, `hero.condition`, `name.grant`, `cast.meet`, `cast.update`, `cast.resource`, `cast.stat`,
`cast.leave`, `cast.enter`, `cast.beat`, `thread.open`, `thread.resolve`, `memory.add`, `memory.archive`,
`fact.add`, `fact.update`, `fact.retire`, `map.pin`, `map.move`.
`cast.resource` and `cast.stat` resolve a person by id, name, alias, or designation; receipts carry the owner's
name so an NPC change cannot be mistaken for the hero's.

Parsing is forgiving about wrappers, keyed op objects, tag/type/action aliases, and top-level arrays, but
validation is strict about shape: unknown ops are skipped, string fields are capped, numeric fields are
clamped, and every accepted op needs an evidence quote. This is intentionally not a code-execution surface.

## Naming

Entities have a stable `id`, a `designation` used before a name is earned, an optional `name`, `aliases`,
`titles`, and a `names` history. `findEntity` resolves by id, name, designation, or alias. Grants that
collide with another entity create a merge proposal instead of overwriting. In a ritual world a named
monster becomes a pending proposal until an explicit ritual grant passes.

## Memory layers

`state` is the only authority. The other layers are derived and replayable:

- `state.chronicle` holds prose scene cards and chapter groups produced by the Chronicler. A scene records its
  source message range; a chapter groups scenes. `buildInjection` prefers the current scene and sheet over the
  recap, and caps the recap at 1,500 characters.
- `state.ledger.facts` holds durable facts. Each fact has a type, importance, durability, subjects, triggers,
  source quote, valid-from/valid-to, and optional `supersededBy`. Only active facts are injected; pinned and
  important facts sort first. A secret also has `knownBy` subject IDs.
- `state.memory` holds witnessed moments. It is intentionally smaller: text, witnesses, optional owner,
  importance 1–3, pinned flag, triggers, source and archive flag. Pinned memories lead the injection window.
- `state.lore` is a per-turn cache of active World Info entries, not a source of truth.

The **Memory Atlas** (`atlas.js`) projects all layers onto one event list with source message indices and a
World Index that links cast to known/unknown secrets. Continuity review is a manual diagnostic pass: findings
are stored with a verified evidence quote and never auto-applied.

## Checks and endings

`rollCheck` is local and deterministic after the player rolls: d20 or d100, a DC band, the effective stat, an
optional tracker spend, and critical/fumble bands. The result becomes `state.pendingCheck` and is injected as
fiction-facing direction, not as a number the model must narrate. Active abilities add a one-shot bonus only to
their own stat.

`deathFromState` watches the tracker whose definition has `role: 'life'`. At zero it creates `state.death`, locks
the composer, and renders the ending from its own prose call into the HUD/Journal. The ending is never inserted
as a synthetic chat message. Rewinding the lethal turn clears death and removes the lock.

## UI

- `headerHtml` is a compact HUD: hero name/tier, scene, resources, active thread count, and dock toggle.
  Tracker definitions with `header: false` stay out of it.
- `dockHtml` renders eight icon-above-label tabs; below 760 px labels are hidden and icons remain tappable.
- `panels.js` returns HTML strings only; all dynamic text is escaped with `esc`. Hero and NPC sheets share
  tracker/stat editors. Settings edits world definitions; Journal renders the snapshot timeline and editor.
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
- The injection carries the exact hero sheet, present-NPC vitals, active lore, off-screen cast, Chronicle,
  facts and a priority-20 `NARRATION` contract. The
  main model must not name or quantify HP, MP, stamina, levels, XP, coins, tiers, checks, rolls, trackers, or
  status headers. Exact values stay in the prompt because they are authoritative; the contract keeps them out
  of the prose.
- Open threads expose their age. At eight turns a deterministic d20 roll selects an overdue thread, and the
  injection asks the model to let that promise intrude **in fiction** without naming a mechanic or die.
- Resource receipts store the previous value and the signed change. `echoHtml` renders the delta as a chip,
  so mechanics are visible in the interface and absent from the story text.

## Failure behavior

- No free profile: visible Settings error; no director call.
- Invalid JSON: one repair call; if it still fails, no ops are applied.
- Empty response: explicit `Director JSON invalid` error, with finish reason when available.
- Chat switch during a call: result discarded; toast reports it.
- Edited/deleted/swiped bookkept message: restore the previous snapshot, trim later receipts, then replay the
  affected assistant turn and up to seven later assistant turns so a mid-chat edit leaves no stale tail. A
  longer tail marks the timeline dirty and rebuilds once on the next turn. Chat text is never rewritten.
- Import: normalized before replacement, then confirmed; malformed files leave the old state.
- Unknown display data: text is escaped, unknown references are dropped, and empty panels show a hint.