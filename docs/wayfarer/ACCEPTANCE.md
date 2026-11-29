# Wayfarer Acceptance Gates

Status recorded after the final test pass in the `Loreweaver-rpg` checkout.

- Automated suite: **186 tests, 186 pass, 0 fail** (`npm run test:wayfarer`).
- Lint: **0 errors** (`npx eslint public/scripts/extensions/wayfarer tests/wayfarer --quiet`).
- Visual review: 22 baseline captures at 1440x900, 728x900, and 375x800 at 1x; dark plus simulated light.
  They predate the memory, lore and resolution work. Seven `wave1-*` captures record the tracker, timeline and
  mobile layouts at 1440x1800 and 500x1800 (dark). The newer Memory/World/Cast CSS is covered by unit markup
  checks but still needs a fresh browser capture pass; treat the visual evidence for those panels as pending.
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
| A20 | Light and dark surfaces remain legible at all three widths | Fourteen dark baseline captures and eight simulated-light captures; Wave 1 tracker/timeline/mobile captures rechecked dark | Met (baseline); newer Memory/World/Cast panels need a fresh capture pass |
| A21 | Documentation covers install, use, architecture, QA, limits and known gaps | This docs set | Met |
| A22 | Mechanic changes are displayed by the interface, never narrated by the main model | Priority-20 `NARRATION` contract; exact-value injection tests; `ops.test.js` signed deltas; `ui.test.js` echo chips; live turn | Met |
| A23 | A completed generation reaches the director even though ST emits `chat.length` | `util.test.js` `resolveAssistantIndex`; live turn scheduled without a manual event | Met |
| A28 | Durable facts keep evidence, supersession and secret knowledge | `facts.test.js` evidence/mechanics/duplicate gates, supersession chain, expiry, pin/retire; `snapshot.test.js` active-only injection; `atlas.test.js` secret projection | Met |
| A29 | Chronicle is a replayable prose layer, not a second ledger | `chronicle.test.js` due/slice/prompt/run/apply/idempotence; mechanics leak rejection; bounded injection | Met |
| A30 | Memory Atlas projects every layer and gates secrets | `atlas.test.js` scenes/facts/memories/threads, source turns, World Index links, reveal gate | Met |
| A31 | Continuity review is manual, diagnostic, and quote-verified | `continuity.test.js` normalization, prompt, transport, failure preservation, quote verification, migration | Met |
| A32 | Active World Info reaches the director within a hard cap | `lore.test.js` always/keyword/selective/chance activation, ordering, zero cap, injection section; browser panel | Met |
| A33 | Checks are local and never narrated as numbers | `checks.test.js` DC bands, crits/fumbles, effective stats, spend, invalid targets; pending injection | Met |
| A34 | Death is a game-over surface, not a synthetic message | `death.test.js` life transition, prompt, normalization, compose lock path; rewind clears | Met |
| A35 | Off-screen cast cannot be invented by the model | `ops.test.js` `cast.beat` evidence and scene anchors; `snapshot.test.js` ELSEWHERE injection; cast dossier UI | Met |

## Non-goals held

- No embedded roleplay client or character-cell grid.
- No state block pasted into the visible chat.
- No stat names, numbers, checks, or trackers in the model's prose.
- No RPG-Engine import in this version.
- No pre-call LLM referee; checks are local and deterministic after the player rolls.
- No multi-call agent loop.
- No server-side storage.

## Residual manual checks

These are release checks, not known code failures:

1. Run the same flow in a stock Loreweaver light theme (the review set simulates `body.light`).
2. Exercise a group chat with two characters and confirm the shared chat-scoped state.
3. Try a long chat (500+ messages) on the target device and record first-paint and panel-open timings.
4. Confirm the target provider accepts the exact free profile id and that the Nemotron reasoning-off payload
   remains effective if the provider changes its transport.