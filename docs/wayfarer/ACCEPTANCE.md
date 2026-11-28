# Wayfarer Acceptance Gates

Status recorded after the final test pass in the `Loreweaver-rpg` checkout.

- Automated suite: **116 tests, 116 pass, 0 fail** (`npm run test:wayfarer`).
- Lint: **0 errors** (`npx eslint public/scripts/extensions/wayfarer tests/wayfarer --quiet`).
- Visual review: 22 baseline captures at 1440x900, 728x900, and 375x800 at 1x; dark plus simulated light.
  They predate Wave 1. Seven `wave1-*` captures record the final tracker, timeline and mobile layouts at
  1440x1800 and 500x1800 (dark). Light and tablet stay on the baseline; the Wave 1 work reused the existing
  colour variables, and the new panels passed a dark desktop/mobile pass.
- Live browser: built-in extension loaded from `public/scripts/extensions/wayfarer/`; director turn and adoption
  produced real Journal receipts against the free Nemotron profile. A completed turn recorded the signed
  `HP 96/100 −4` delta in the echo while the prose stayed free of stat names and numbers.

## Gates

| ID | Gate | Evidence | Status |
| --- | --- | --- | --- |
| A01 | Extension loads as a built-in without a build step | `manifest.test.js`; browser load; manifest `minimum_client_version` 1.12.12 | Met |
| A02 | Campaign is opt-in and dormant chats are not mutated | `defaultState` dormant test; HUD + Start panel; no injection while inactive | Met |
| A03 | State survives a full page reload from chat metadata | Reload + reopen test chat returned `The Bell of Saint Orra`, active, hero `Ashrith` | Met |
| A04 | Per-turn receipts and exact snapshots live on the message, not in prompt text | `message.extra.wayfarer`; `timeline.test.js` round-trip, trim and restore; Journal chips | Met |
| A05 | HUD/dock never covers chat content | Desktop push margin; mobile sheet below top bar; 1440/728/375 captures | Met |
| A06 | All eight panels render and are reachable | UI test `dock exposes eight panels`; all eight screenshots | Met |
| A07 | One completed AI turn triggers one director request, with one strict repair fallback | `director.test.js` repair-once; live Journal turn | Met |
| A08 | Turn scheduling is debounced, serialized, skips hidden/system notes, and aborts on chat switch | `scheduleTurn` 650 ms debounce + busy retry; `state` identity guard in `runTurn`; code review; live turn | Met |
| A09 | Invalid or hostile JSON cannot corrupt state | `parseDirectorJson`, `validateDirectorResult`, `normalizeState` adversarial tests; invalid JSON leaves old state | Met |
| A10 | Every AI op needs an evidence quote; adoption/manual paths are explicit exceptions | `ops.test.js` evidence gate; adoption tests with `allowNoEvidence` | Met |
| A11 | Ops, memory, references and resources are whitelisted and clamped | `applyOps`, `normalizeState`, memory/op caps, tracker lock/cap/unlimited and scope tests | Met |
| A24 | Tracker definitions control every sheet and the HUD | `trackers.test.js` scope, retroactive seed, local NPC tracker, opt-out restore, visibility/header, order; `ui.test.js` forms | Met |
| A25 | Per-message snapshots make edit/swipe/delete rewind exact | `timeline.test.js` detached snapshot, at-or-before lookup, restore clamps, trim; `repairTimeline` restores, trims, and replays up to seven later turns | Met |
| A26 | An overdue thread returns as fiction, never as a mechanic | `snapshot.test.js` deterministic pressure and bounded injection; Threads `OVERDUE` pill; prompt directive names no tracker or die | Met |
| A27 | NPC tracker changes carry the owner in the receipt | `ops.test.js` `cast tracker ops update an NPC and label the receipt` | Met |
| A12 | Ritual naming and merge collisions are gated behind review | `grantName` ritual proposal and collision tests; Cast merge form | Met |
| A13 | Tier, d20 and freeform templates create valid sheets | `createCampaign` and `normalizeState` template tests | Met |
| A14 | Adoption is review-first and applies only on confirmation | `adopt.test.js`; live adoption preview + Journal apply; RPG-Engine import absent | Met |
| A15 | Export/import is a portable JSON snapshot and import is normalized | Import roundtrip changed title/HP to `Imported Probe`/88, then restored `The Bell of Saint Orra`/96 | Met |
| A16 | Only free profiles are offered; no GLM or paid default | UI test `settings excludes paid and GLM profiles`; browser Settings shows one free Nemotron profile | Met |
| A17 | Prompt injection is bounded and configurable | 700-token cap tests; Settings clamps to 200-700; 4 chars/token estimate documented | Met |
| A18 | No server endpoint, telemetry, or hidden network path | `manifest.test.js` static checks; no fetch in extension; only Connection Manager transport | Met |
| A19 | End campaign stops watching, closes the dock, and removes echoes | Browser probe: `active:false`, `dockOpen:false`, `echoes:0`; state restored after probe | Met |
| A20 | Light and dark surfaces remain legible at all three widths | Fourteen dark baseline captures and eight simulated-light captures; Wave 1 tracker/timeline/mobile captures rechecked dark | Met (light/tablet baseline) |
| A21 | Documentation covers install, use, architecture, QA, limits and known gaps | This docs set | Met |
| A22 | Mechanic changes are displayed by the interface, never narrated by the main model | Priority-20 `NARRATION` contract; exact-value injection tests; `ops.test.js` signed deltas; `ui.test.js` echo chips; live turn | Met |
| A23 | A completed generation reaches the director even though ST emits `chat.length` | `util.test.js` `resolveAssistantIndex`; live turn scheduled without a manual event | Met |

## Non-goals held

- No embedded roleplay client or character-cell grid.
- No state block pasted into the visible chat.
- No stat names, numbers, checks, or trackers in the model's prose.
- No RPG-Engine import in this version.
- No pre-call referee.
- No multi-call agent loop.
- No server-side storage.

## Residual manual checks

These are release checks, not known code failures:

1. Run the same flow in a stock Loreweaver light theme (the review set simulates `body.light`).
2. Exercise a group chat with two characters and confirm the shared chat-scoped state.
3. Try a long chat (500+ messages) on the target device and record first-paint and panel-open timings.
4. Confirm the target provider accepts the exact free profile id and that the Nemotron reasoning-off payload
   remains effective if the provider changes its transport.