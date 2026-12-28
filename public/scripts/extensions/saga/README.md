# Saga — Story Memory

A standalone SillyTavern / Loreweaver extension for long-form story memory. It keeps the recent chat verbatim, compresses older story into chapters, and preserves durable facts as typed, evidence-backed memory cards. It is designed for 500+ turn chats, group chats, and private knowledge without requiring an embedding database.

Version `0.2.0`. Chat data is stored per chat. Cross-chat promotion is opt-in and stored in browser `localStorage`.

## Game Master

In Saga settings, expand **Game Master · Assisted mode**, select a supported Connection Manager profile and enable the Game Master. This opt-in setting applies across chats. Rules, world facts, conditions and the last 100 decisions are saved separately in each chat's `sagaGM` metadata. Rebuilding memories leaves them intact. Export includes this data. Import merges world records, requires activation of outstanding imported conditions and leaves local call history intact.

- **Silent** uses manual questions and scheduled events.
- **Assisted** also injects the editable narrator protocol at system depth 1. A final control line such as `<gm>Which testimony is admissible?</gm>` queues a request. Only one line following narrative text, up to 20 words and 240 characters, is accepted. Ordinary replies require no metadata.
- **Automatic** also checks your configured phrases against player actions outside double quotes and parenthesized OOC notes. These are literal normalized phrases, with no built-in genre vocabulary.

Variant C is the default. Custom narrator instructions are preserved. Choose **Restore default protocol** to replace a custom protocol with Variant C.

**Detect time skips and progression** defaults on in Assisted and Automatic. Before narration, Saga checks the English player message for jumps of a week or more, multi-day sustained effort and explicit unresolved milestones. For example, “I rehearse for three weeks” or “I attempt to qualify for the final” can request a ruling. The check ignores double-quoted dialogue, parenthesized OOC notes and common plans or settled outcomes. It uses language patterns and may miss paraphrases or misread ambiguous narration. It does not track skill points or infer the passage of time from real-world dates. Local detection and pending requests share a single GM call and the usual limits.

Dismiss a pending request in settings or start the next player message with “Skip GM”. Unsent narrator and manual requests expire on reload. A request can send current Saga memories, relevant world state and up to six recent non-system messages (last 2,048 characters each) to the GM profile. It omits the prose preset. A GM call can cost credits. No classifier call is made.

The default limit counts three attempts per rolling ten player turns, including failures, across reloads. Manual and scheduled questions bypass the optional cooldown, but still count toward this limit. Due questions are combined and deferred if over budget. Other suppressed requests are dropped. A failed scheduled request is marked failed rather than repeatedly billed. The limit applies to this chat only.

### World state and rulings

Open **World state and rulings** to request a fresh decision, retire a ruling, set a fact or schedule a one-time condition. Choose a trigger and enter its value, then put the known consequence in the event field. Check **Request a paid ruling when due** only if a fresh decision is needed. Local events are injected without a GM request. Conditions are checked at player turns, not by a background timer.

- **After N** counts player turns from creation or activation.
- **Phrase** checks the latest pair of messages, including dialogue.
- **Fact** supports equality, inequality and numeric comparisons such as `attempts>=3`. Use Set fact with `attempts=3` to update it.
- **Story time** uses the latest recognized narrator header, either ISO date and time or a day and clock such as `Day 1 19:00`. The latter also reads Frankenstein headers with AM/PM clocks. Story time advances only when the transcript records it.

The GM can return NONE, a single event outcome, or encounter constraints for up to ten player turns. Plain text, missing durations and zero default to the current turn. Legacy unpinned zero-duration rulings expire at their source turn. New GM facts expire alongside the ruling. Use **Keep** on a ruling or fact to retain it across turns until retired or invalidated. Older facts without expiry remain available for review. GM-proposed paid conditions and all optional memory-extraction suggestions require activation. Extraction uses the existing request and may lag the live scene. Facts are shared context, so avoid recording secrets there.

Saga reuses the same turn's result on regeneration and suppresses matching active questions after normalization. Keywords and shared terms select other relevant constraints for system depth 0. Matching is local and can miss paraphrases. Use a manual request to reconsider an existing decision. Edits, swipes and deletions invalidate affected and later derived records. Review the recent decisions list for the reason a ruling was reused, deferred or requested.

## Install

1. Copy this folder to `SillyTavern/public/scripts/extensions/saga` (or `Loreweaver/public/scripts/extensions/saga`).
2. Reload the page and enable **Saga — Story Memory** in the extension settings.
3. Pick a summarizer connection profile. A separate profile is recommended but not required.

Requires SillyTavern client `1.12.12` or newer. No vector database, extra server, or local model is required.

## Three layers

| Layer | What it holds | Where it lives |
| --- | --- | --- |
| Recent tail | The last N turns, untouched | The normal chat |
| Chapters | Public, chronological story-so-far recaps | `chatMetadata.saga.arcs` |
| Memories | Typed events, facts, promises, threads, knowledge, and preferences | `chatMetadata.saga.cards` |

The recent tail is not rewritten or hidden. Extraction stops `recentTurns` messages before the chat end, so raw chat and generated memory do not compete.

## Interface

The overlay has five tabs: **Chapters**, **Memories**, **Review**, **Recall**, and **About**. Chapters are their own chronological view; Memories is the filterable card grid. The two are never stacked in the same scroll column.

Chapters render as a single-column timeline with a quiet rail and one node per chapter. Memories adds a kind-spotlight strip (coloured dot, label, and count for each kind present) that filters the grid with one click. On desktop the search/filter bar stays pinned below the tabs while the cards scroll; on phones it scrolls with the page so the reading area is not crowded.

Every memory kind has a tinted badge in `class="saga-card-badges"`. The colour is decorative reinforcement: the badge always names the kind, and every text/background pair measures at least 5.1:1 against the `#171a1f` panel.

| Kind | Badge | Kind | Badge |
| --- | --- | --- | --- |
| event | `#e88b7a` | world | `#75c7b0` |
| decision | `#e0b15e` | secret | `#d98bc4` |
| promise | `#d6b36a` | knowledge | `#8fb4e6` |
| relationship | `#e3a0bd` | emotion | `#f08ca6` |
| fact | `#7fc8d8` | scene | `#9cc98a` |
| preference | `#b5a4e8` | revelation | `#b79ce8` |
| item | `#e2a56f` | development | `#85c9ae` |
| thread | `#79b8e8` | detail | `#a9b6c8` |

State badges (Review, Private, Pinned, Stale, Scene-bound, Open) stay neutral or semantic so they never compete with the kind colour.

Every chapter carries **Edit**, **Archive**, and **Delete**; archived chapters move to an Archived panel behind the toolbar and offer **Unarchive**. Delete leaves a tombstone (title and message range kept, recap cleared) so the "already read" cursor never moves backwards. The Deleted panel lists every tombstone with a **Regenerate** button: it re-reads exactly that range, builds the recap from the memories that exist now, and restores the chapter in place under the same id and range. Regenerating never moves the scan cursors. If you skip it, the next rollup may fold the range into a later chapter, and the tombstone disappears then.

Every memory card carries **Edit** (with **Save**, **Archive**, **Unarchive**, and **Delete** inside the editor). Delete asks for confirmation and also removes the cross-chat copy when the card lives in the vault.

The kind strip ends with a **Kinds ⚙** button that opens the Memory kinds manager: one row per kind with an on/off toggle and a **Delete**. Turning a kind off is non-destructive — Saga stops extracting it, recalling it, injecting it, and asking you to review it, and the kind's chips are dimmed instead of hidden. **Delete** removes every memory of that kind in this chat (and their vault copies) and then turns the kind off, so it stays gone; at least one kind is always left on.

## Memory types

Saga uses a Smart-Memory-style split between durable long-term records and session-level detail.

### Long-term

| Type | Use | Default expiration |
| --- | --- | --- |
| `fact` | Established truth about a character, place, item, or setting | permanent |
| `relationship` | Current state and meaningful history of a bond | permanent |
| `preference` | What the user demonstrably enjoys: theme, tone, pacing | permanent |
| `event` | A significant event that must be recalled later | permanent |
| `decision` | A choice with consequences | permanent |
| `promise` | A vow, oath, debt, or commitment | permanent |
| `item` | An object whose ownership or state matters | permanent |
| `thread` | An unresolved goal, mystery, or plot thread | permanent |
| `world` | Stable setting lore | permanent |
| `secret` | Information hidden from named characters | permanent |
| `knowledge` | What a particular character knows or believes | permanent |

### Session and scene

| Type | Use | Default expiration |
| --- | --- | --- |
| `scene` | Current or recently completed scene detail | scene |
| `revelation` | Something discovered or revealed this session | session |
| `development` | How a relationship or situation changed | session |
| `detail` | A specific name, object, or place worth keeping for now | session |
| `emotion` | An emotional beat tied to the current scene | scene |

`scene` memories age out of retrieval after 32 messages unless pinned. `session` memories stay available for the current chat but are not eligible for cross-chat promotion. Only `permanent` memories can be promoted. This is a durability rule, not silent deletion: the record remains in the **Memories** tab.

## Importance

Importance is deliberately small and editorial:

| Value | Meaning |
| --- | --- |
| `1` | Fluff: local color, a small beat, a passing detail |
| `2` | Context: useful continuity, a normal event, a supporting fact |
| `3` | Core: identity, a binding promise, a major turn, a secret that changes scenes |

Extraction defaults to `2`. The user can raise or lower importance while editing, and `minImportance` in settings can keep low-value records out of the prompt.

## Lifecycle

1. **Proposed** — extraction creates a card from a bounded transcript window with exact message evidence.
2. **Reviewed** — low-confidence records, missing knowers, stale records, and high-impact records can wait in Review.
3. **Active** — eligible for retrieval and injection.
4. **Superseded** — replaced by a newer record; kept for history and provenance.
5. **Archived** — intentionally retired, never silently deleted by extraction. Reversible at any time.
6. **Deleted** — removed by the user. A chapter leaves a tombstone that can be regenerated on demand; a card is removed outright. Nothing is re-created automatically, but an unregenerated chapter range can be absorbed by the next rollup.

Editing a message, swiping, or deleting marks affected cards and chapters stale. Stale records are excluded from injection until they are edited, approved, or rebuilt. Deleting a message shifts later evidence indices rather than leaving broken links.

## Privacy and point of view

- Public cards can appear in any context.
- Private cards are visible only when the selected POV is in `knowers` and not in `secretsFrom`.
- `secret` and `knowledge` cards are forced private.
- Private cards without a named knower stay out of context and surface in Review.
- In group chats the POV defaults to the latest assistant speaker and the selector is limited to the current cast.

## Retrieval

No Qdrant or mandatory embeddings. Cards are scored deterministically using:

- lexical BM25-style term overlap,
- named entities, participants, and locations,
- recency, importance, pinning, open threads, and promises,
- access count and durability.

Near-duplicates are diversified. The final block has a hard token budget, stable ordering, and a Recall tab that shows the exact injected text and why each item was chosen. Chapters get a separate budget; oldest chapters are dropped first if space is short.

## Extraction

- One request per batch, default 12 unprocessed messages.
- Strict JSON, with one repair retry if the model wraps or malforms it.
- Zero to four cards per window; the model is told to return none when nothing durable happened.
- Evidence must point at an absolute message index and quote that message. A card with no exact quote is capped and sent to Review; one exact quote is enough to auto-approve mixed evidence.
- A separate chapter rollup runs every 12 processed messages using cards plus transcript excerpts.
- The selected connection profile is used for both calls; no local model is required.

## Settings and data

- Settings live in `extensionSettings.saga`.
- Chat state lives in `chatMetadata.saga`.
- Cross-chat cards live under `saga:v1:<scope>:<owner>` in `localStorage`.
- Export/import covers chats and the cross-chat vault; import validates and normalizes records.
- `Clear` removes only the current chat's Saga state.
- `disabledKinds` in settings holds the kinds turned off by the Memory kinds manager; it is a preference, so it persists across chats and is wiped only by resetting settings, never by `Clear`.
- Mobile-safe full-screen overlay; desktop uses a fixed panel.

## Development

```powershell
npm run test:saga
npx eslint "public/scripts/extensions/saga/**/*.js"
```

Key modules:

- `src/schema.js` — storage contract, memory types, expiration, privacy.
- `src/store.js` — chat metadata, dedupe, supersession, cross-chat vault.
- `src/prompt.js` — extraction and chapter prompts.
- `src/extract.js` — JSON validation, evidence rules, windows.
- `src/retrieval.js` — deterministic scoring and selection.
- `src/context.js` — POV resolution, budgets, injection block.
- `src/ui/overlay.js` — Chapters, Memories, Review, Recall, About, editor.
- `index.js` — event wiring, settings, transport, auto-run, import/export.

## Plan

Done:

- [x] Three-layer state and evidence-backed cards.
- [x] Typed memory model with long-term, session, and scene durability.
- [x] Three-level importance and expiration-aware retrieval.
- [x] POV/secret filtering for group chats.
- [x] Automatic extraction, chapter rollups, review queue, and manual editing.
- [x] Deterministic retrieval, hard token budget, and exact Recall preview.
- [x] Cross-chat promotion limited to permanent memories.
- [x] Edit/delete/stale handling.

Next:

- [ ] Storage compaction and a practical card cap for very long chats.
- [ ] Optional embedding hook behind the deterministic retrieval path.
- [ ] Scene grouping so a chapter can reference its scene cards.
- [ ] Bulk review tools and a rejected-record view.
- [ ] More end-to-end tests against long, branch-heavy group chats.
- [ ] Loreweaver-native memory integration after the extension stabilizes.

## Design rule

Saga does not silently rewrite the story. Generated memory is a proposal with provenance; the user can inspect, edit, pin, archive, promote, or reject it. Retrieval must always work without a vector database, and the exact injected context must always be visible.
