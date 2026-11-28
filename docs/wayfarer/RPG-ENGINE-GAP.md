# RPG-Engine → Wayfarer: unported features

Audit of the current RPG-Engine port against Wayfarer. This is a menu, not a commitment:
each row is a capability Wayfarer does **not** have in the same form. SillyTavern basics
(edit, swipe, delete, branches, groups, personas) are excluded because they are already native.

- **RPG-Engine source:** `public/scripts/extensions/rpg-engine/rpg-engine-port/rpg-engine/app/src`, nested repo at `fa12ddc`, plus `PATCHES.md`.
- **Wayfarer source:** `public/scripts/extensions/wayfarer` on `feature/wayfarer`, Wave 1.
- **Count after Wave 1:** 28 audited features: 6 done, 22 remaining (10 missing, 12 partial).
  Remaining layer: 7 backend, 4 frontend, 11 both.

## Legend

| Mark | Meaning |
| --- | --- |
| **Done** | Implemented in Wayfarer's own idiom during Wave 1. |
| **Missing** | No Wayfarer implementation of the capability. |
| **Partial** | A smaller or different version exists; the listed RPG-Engine behavior does not. |
| **Inherited** | SillyTavern already supplies it; only the state-aware integration may still be missing. |
| **Poor fit** | Possible, but it fights the native chat surface, immersion, or the security model. |

Sizes are rough: **S** under a day, **M** 1–3 days, **L** 4–8 days, **XL** 1–2+ weeks. They assume one developer and tests, not a finished art pass.

## How to use this

Tick the `Pick` box in a row, or reply with the IDs (for example `T01, T03, T05`).
Rows are grouped by domain. `Layer` says where the work lives, not where the user sees it.

### Trackers & sheets

| Pick | ID | Feature | Layer | Status | Wayfarer today | What porting adds | Size |
| :--: | :-- | --- | :-- | :-- | --- | --- | :--: |
| [ ] | **T01** | **Custom tracker definitions** | Both | Done | World definitions carry key/label/scope/start/max, visible/header, locked, unlimited and per-op cap. Settings edits the table; removal records a per-sheet opt-out. | Deferred: formulas and semantic role bindings (T02). | L |
| [ ] | **T02** | **Tracker formulas + semantic roles** | Backend | Missing | Numeric values are clamped; there is no formula parser and no link between a tracker and a system. | Safe formulas (for example level*20+80), derived caps, and life/level/exp/location/quest/day/time bindings. | L |
| [ ] | **T03** | **NPC trackers** | Both | Done | Cast cards render HP plus any local/shared trackers; each NPC has a sheet editor. `cast.resource` and `cast.stat` resolve by id/name/alias and label receipts with the owner. | Per-NPC trigger defaults and off-screen life remain M04. | L |
| [ ] | **T04** | **Per-message snapshots + rewind** | Backend | Done | Every completed pass stores a full normalized state snapshot in `message.extra.wayfarer`. Edit/swipe/delete restores the nearest earlier snapshot, trims later receipts, and re-runs the affected turn. Journal exposes per-turn edit and restore. | Full message-version branching is still ST-native swipe/edit. | M |
| [ ] | **T05** | **Tracker bar + editors** | Frontend | Done | Bars honor visible/header/locked/unlimited. Hero and NPC sheets add/remove trackers and stats, edit levels/XP/conditions/avatar. Journal opens a per-turn tracker editor. | — | M |
| [ ] | **T06** | **Hero stat economy** | Both | Done | Free-build stats, XP/level, automatic XP level-up with remainder, and a manual Level up action. | Wave 1 deliberately deferred point-buy, spending floors/save, and creation-wizard budgets (W04). | M |
| [ ] | **T07** | **Actions & abilities** | Both | Partial | abilities is a list of labels. The director can add one, but it has no mechanical effect. | Passive/active stat deltas, effective stats, GM award cards, auto-invoke from the player text, generated offers. | L |

### Resolution & story rails

| Pick | ID | Feature | Layer | Status | Wayfarer today | What porting adds | Size |
| :--: | :-- | --- | :-- | :-- | --- | --- | :--: |
| [ ] | **R01** | **Skill checks + referee** | Both | Missing | Wayfarer deliberately has no pre-call referee; the model narrates outcomes without a check. | Referee call, DC bands, configurable die, crits, stat modifiers, dice pip, optional tracker inclusion. | M |
| [ ] | **R02** | **Death & game over** | Both | Missing | HP clamps at zero, but there is no death state, death scene, badge or composer lock. | Life tracker transition, death scene call, game-over badge, composer lock, and revive on rewind. | M |
| [ ] | **R03** | **Scene manager + scene dice** | Backend | Partial | The director can emit scene.set; cast presence is changed by hand. No staging call and no direction die. | Dedicated staging call, present-cast synchronization, and a d20 direction nudge every 15 turns. | M |
| [ ] | **R04** | **Thread pressure** | Both | Done | Threads record opened turn and age; at eight turns they show `OVERDUE`. A deterministic d20 selects one and injects a fiction-only resurfacing directive. | — | S |
| [ ] | **R05** | **Choices / CYOA** | Both | Missing | The player types every action; there are no suggested actions or choice buttons. | Parse [[CHOICE]], render 2-6 buttons, submit a choice as the action, suppress on death/edit/generation. | S |

### Memory & NPCs

| Pick | ID | Feature | Layer | Status | Wayfarer today | What porting adds | Size |
| :--: | :-- | --- | :-- | :-- | --- | --- | :--: |
| [ ] | **M01** | **Layered narrative history** | Backend | Missing | The director sees a bounded recent transcript plus per-turn memories. Nothing compresses older story. | Delta summary layers, always-fed narrative history, token budget, and rewind when past text changes. | L |
| [ ] | **M02** | **Memory cadence + importance** | Backend | Partial | Up to five memories are written per turn; there is no roll-up cadence, importance rating, or owner gate. | Every-N-turn roll-up, importance 1-3, pinned verbatim commitments, owner/trigger-gated feeding. | L |
| [ ] | **M03** | **Manual memory controls** | Frontend | Partial | The Memory panel can record a witnessed note and archive/unarchive it; witness labels are supported. | Edit, pin, delete, auto/manual grouping, per-NPC memory view, and trigger words. | M |
| [ ] | **M04** | **NPC off-screen life** | Backend | Missing | A cast member is present or absent, with notes. Nothing happens to them while off-screen. | Background tick, mini-goals, NPC-owned memories, importance, and day/time/location anchors. | L |
| [ ] | **M05** | **NPC profile, portrait, colors** | Frontend | Partial | Cast cards show identity, tier, status and notes. Avatar is a static field; no profile popup or portrait tools. | Profile popup with bio, portrait generate/upload, dialogue color, and a per-character memory tab. | M |

### World & lore

| Pick | ID | Feature | Layer | Status | Wayfarer today | What porting adds | Size |
| :--: | :-- | --- | :-- | :-- | --- | --- | :--: |
| [ ] | **W01** | **Lorebook / World Info retrieval** | Both | Partial | The main chat sees Loreweaver World Info, but the Wayfarer director digest contains no lorebook at all. | Typed lore entries, always/keyword activation, regex/selective/chance/order/depth, BM25/embeddings, feed caps. | L |
| [ ] | **W02** | **AI map + travel** | Both | Partial | A flat map with pins added by hand or by a director op; no POI generation, scale or travel. | POI call, seven scale tiers/units, placement and spacing rules, and travel between places. | L |
| [ ] | **W03** | **World packs, editor, openings** | Both | Missing | Campaign state lives per chat. There is no world file, world editor, gallery, or multiple openings. | .mno-world format, world editor tabs, AI craft, multiple starts, custom opening, tracker overrides. | XL |
| [ ] | **W04** | **Creation wizard** | Frontend | Partial | Start asks for campaign title, hero name, world name, template and the ritual-naming rule. | Bio/avatar/stats/actions/trackers/opening/review steps, with a persisted draft. | M |
| [ ] | **W05** | **Loreweaver import** | Backend | Partial | Adoption reads the raw chat. There is no persona/card/book import and no refresh path. | Persona to hero, card to NPC/world, World Info to lore, chat import, dedupe and refresh. | M |

### Presentation & system

| Pick | ID | Feature | Layer | Status | Wayfarer today | What porting adds | Size |
| :--: | :-- | --- | :-- | :-- | --- | --- | :--: |
| [ ] | **P01** | **Scene images** | Both | Missing | Wayfarer has no image path; it never drafts a prompt or renders a scene image. | Prompt drafting, provider selection, aspect/refs, image turns, and a lightbox. | L |
| [ ] | **P02** | **Context assembly + budget meter** | Both | Partial | A bounded digest and a 700-token character-based estimate; no section breakdown or live meter. | Explicit context sections, per-section budget, live token estimate, and per-call caps. | M |
| [ ] | **P03** | **Per-job model routing** | Backend | Missing | One free director profile handles every bookkeeping job. | Separate profiles for GM/check/trackers/memory/scene, sampling, max tokens, streaming, fallback. | M |
| [ ] | **P04** | **Full backup / merge** | Both | Partial | JSON export/import of one campaign state. No adventures, worlds, heroes, prefs, or merge/replace. | One backup for adventures + worlds + heroes + prefs + libraries, with merge or replace. | M |
| [ ] | **P05** | **Version history + state rollback** | Frontend | Partial | SillyTavern swipes and rerolls the text; Wayfarer has no state version browser or rollback. | Version browser tied to tracker snapshots; restore text and state together. | M |
| [ ] | **P06** | **Saved hero library + portrait gallery** | Both | Missing | One hero per campaign. ST personas/characters can supply a name/avatar, but not a reusable Wayfarer sheet. | Global saved heroes with portrait/bio/stats/trackers, pick/reuse at Start, 40-hero cap. | M |

## Inherited from SillyTavern (not gaps by themselves)

| Capability | Where it lives | Caveat |
| --- | --- | --- |
| Edit / delete / regenerate / swipe | ST message controls | Text is reverted; tracker state is not. See **T04** / **P05**. |
| Branching, groups, personas | ST chat model | Wayfarer stays per chat; it does not need a second chat client. |
| Stop generation | ST stop button | The director does not run on a partial turn; no snapshot is written. |
| Multiple campaigns | ST chat list | A campaign is a chat; there is no separate campaign manager. |
| Local autosave + sync | ST chat and `chatMetadata.wayfarer` | Full campaign/world backup is **P04**. |
| World Info in the main chat | ST World Info | The director does not see it. See **W01**. |
| Prompt presets/regex in the main chat | ST prompt manager | The director prompt is fixed; its stack is not configurable. |
| Image Generation extension | ST extension | No scene or portrait integration. See **P01**. |
| Themes, TTS, mobile shell | ST | Wayfarer inherits the theme instead of reskinning. |
| Character cards and avatars | ST character library | The hero can borrow a name/avatar; card import is **W05**. |

## Deliberately not planned

| Feature | Why not |
| --- | --- |
| Community catalog, publishing, profiles, moderation, share links | A standalone social product with a server backend. Wayfarer is local and chat-scoped. |
| Landing page / Worlds gallery | SillyTavern is the shell. Wayfarer has a Start tab, not a second home screen. |
| Dark-fantasy reskin and icon set | Wayfarer deliberately inherits the Loreweaver/SillyTavern theme. |
| NPC dialogue bubbles and duets | Would parse model prose into separate messages and fight the native chat/immersion contract. |
| Inline GFX panels / raw HTML in messages | A live-HTML security surface. ST markdown and images already cover the safe cases. |
| Character cells | Explicitly banned; Wayfarer is not a grid. |
| Announcements / changelog banner | No product surface to announce to. |

## Suggested bundles

These are implementation bundles, not a priority order imposed on you.

| Bundle | IDs | What it closes |
| --- | --- | --- |
| Tracker foundation | T01, T03, T05, T04, T02 | Custom bars for the hero **and NPCs**, editable, with exact rewind. Start here if trackers are the goal. |
| Consequences | T06, T07, R01, R02 | Stats that can be spent, abilities that do math, checks that decide, death that ends. |
| Continuity | M01, M02, M03, M04, W01 | Long-game memory, off-screen NPC life, and lore the director can actually retrieve. |
| World-building | W03, W04, W05, W02 | World packs/editor, wizard, imports, and an AI map. |
| Presentation | P01, P02, P05, P06 | Scene images, a real budget readout, state-aware version history, and saved heroes. |

## The shortest useful first slice

If the question is still “trackers for me and the NPCs”, the smallest coherent slice is:

1. **T01** — let a tracker exist at all (add/remove/rename, show/hide).
2. **T03** — attach trackers to NPCs, not just the hero.
3. **T05** — render and edit them in the Hero and Cast panels.
4. **T04** — snapshot each turn so edit/reroll/delete actually rewinds.
5. **T02** — formulas and semantic links once the shape is stable.

That order keeps every step shippable and avoids building a formula engine on a tracker model that is still fixed to HP/MP.

## Sources for the audit

- RPG-Engine `app/src/README.md` §2 (feature checklist), §6.3–6.8 (trackers, NPC trackers, stats, memory, NPCs, lorebook, map), §6.9–6.16 (editor, UI, storage, choices, images, backup, settings).
- RPG-Engine `PATCHES.md`: 005 (free build/tracker modes), 009 (layered history), 013 (threads), 014 (scene dice), 019/025 (actions), 024 (image bridge), 029 (World Info parity).
- Wayfarer `README.md`, `ARCHITECTURE.md`, and `src/` (`ops.js`, `snapshot.js`, `schema.js`, `ui/panels.js`, `ui/components.js`).
