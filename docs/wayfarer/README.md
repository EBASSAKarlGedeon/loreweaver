# Wayfarer

Wayfarer is a native Loreweaver/SillyTavern campaign layer. It keeps the chat, swipes, branches, groups,
personas, and extension stack exactly where they are, and adds a compact campaign state around them:
a hero sheet, a map, open threads, witnessed memories, a cast, and a director journal.

It is deliberately not a second chat client. There is no embedded roleplay view, no character-cell grid,
and no state block pasted into the prompt by the player. The chat stays the chat.

## At a glance

- Built-in extension: `public/scripts/extensions/wayfarer/`.
- Eight panels: Hero, Map, Threads, Memory, Cast, Journal, Settings, Start.
- HUD above the chat and a right-side dock on desktop; a fixed sheet with a scrim on mobile.
- Opt-in per chat. A chat with no campaign is left alone.
- State lives in `chatMetadata.wayfarer`; per-turn receipts live in `message.extra.wayfarer`.
- One director pass after a completed AI turn, with one strict JSON repair fallback.
- Trackers are campaign definitions: name, scope, start/max, visibility, HUD flag, lock, unlimited mode, and a
  per-op cap. HP is shared by the hero and cast; other template bars start hero-only. Any NPC can carry a
  private tracker added from its sheet.
- Each completed turn stores a full state snapshot in the message receipt, so editing, swiping, deleting, or
  rewinding a turn restores the exact ledger of the previous turn instead of guessing from transcript text.
- Prose stays fiction. Exact vitals remain in the private prompt and in the UI; a turn's tracker changes
  appear only as separate echo chips with signed deltas.
- Only free Connection Manager profiles are listed; the default is OpenRouter Nemotron free.
- JSON export/import for portable backups. No server endpoint, database, or telemetry.

## Requirements

- Loreweaver/SillyTavern client `1.12.12` or newer.
- Connection Manager enabled.
- A free chat-completion profile. The shipped default profile id is
  `432b3e02-09e4-4bf0-a93c-662c9f8d5f7c` (`nvidia/nemotron-3.5-lightning:free`).
- The profile must be usable from the client; Wayfarer never reads or stores API keys.

## Install and enable

Wayfarer ships as a built-in extension, so there is no separate download step in this checkout.

1. Start Loreweaver normally.
2. Open **Extensions** and make sure **Wayfarer** is enabled. Its manifest has
   `loading_order: 50`, `minimum_client_version: 1.12.12`, and no dependencies.
3. Open a chat. A slim dormant Wayfarer HUD appears above the message list; the chat itself is unchanged.
4. Click the Wayfarer HUD button, then the **Start** tab.
5. Confirm the campaign title, hero name, world name, sheet template, and the ritual-naming rule.
6. Choose **Start campaign**. The HUD becomes active and the dock opens on the Hero panel.

If no free profile is found, Settings shows the reason and the Start/Director controls refuse to run.

## First campaign

### Start

- **Tier ladder** is the default sheet: HP, MP, level, XP, stats, abilities, and conditions.
- **d20** uses the same entity model with d20-style resources and stats.
- **Freeform** keeps prose and resources without a fixed numeric sheet.
- **Monsters stay nameless until a ritual naming** enforces the naming gate for creatures.

### Edit the hero

Open **Hero** and expand **Edit sheet**. Name, designation, tier, form, level, XP, resources, stats,
conditions, aliases, titles, and notes are editable. **Add tracker** and **Add stat** create rows without leaving
the sheet. Resource values are clamped to their maximum; a locked or unlimited tracker keeps its own rules.
Saving writes state immediately.

Cast members use the same editor from **Cast**. An NPC can carry shared trackers (HP) plus trackers added only
to that character. **Level up** on the Hero panel raises level, resets XP, and grows the next-level threshold;
the director can also award XP through `hero.xp`.

### Run a turn

After a completed AI message Wayfarer waits 650 ms, then sends one bookkeeping request to the selected free
profile. The request receives a bounded state digest and recent transcript context. The response must contain
a `scene`, an `ops` array, and a short `summary`. Invalid JSON triggers exactly one repair request; a second
failure is reported without applying partial bookkeeping.

Each op must carry an evidence quote from the turn unless it is a manual or adoption action. Ops are
whitelisted, clamped, deduplicated, and capped at 14 per pass. Memory additions are capped at 5 per turn.
The result is written to the message receipt and the Journal.

The main-chat injection carries the exact sheet values and a priority narration contract: the model writes
fiction only, never stat names, numbers, checks, rolls, or status headers. Resource receipts compute a signed
delta from the previous value, so the echo under the message can show `HP 96/100 −4` without the prose ever
mentioning HP. The interface shows mechanics; the story does not.

### Trackers

**Settings -> Trackers** defines the campaign-wide list. Each definition has a stable key, display label,
scope (`hero`, `npc`, or `both`), starting value, maximum, and optional flags:

- **Visible**: show the bar on sheets. A hidden tracker can still be in the HUD if **Header** is on.
- **Header**: show the bar in the HUD above the chat.
- **Locked**: the director cannot change it; the manual sheet editor can.
- **Unlimited**: display the current value without a ceiling.
- **Cap**: maximum absolute delta the director may apply in one op; `0` means no cap.

Removing a definition removes its rows everywhere and records an opt-out so normalization does not recreate
it. Saving the definition again clears that opt-out. A tracker added to one NPC is local to that NPC and never
promotes itself into the world table.

### Timeline and rewind

Every completed director pass writes a full snapshot to the assistant message's `extra.wayfarer.snapshot`.
The Journal **Timeline** lists the latest twelve snapshots and expands to the full history on demand.
**Edit state** opens a per-turn tracker/stat editor; **Restore** rewinds the live ledger to that turn and removes
later receipts while leaving the messages in the chat. When a bookkept message is edited, swiped, or deleted,
Wayfarer restores the nearest earlier snapshot, trims later
receipts, and replays the affected turn plus up to seven later assistant turns. A longer tail marks the timeline
dirty and rebuilds from the transcript on the next turn. Chats created before snapshots existed use the same
bounded rebuild.

### Panels

- **Hero**: current sheet, resources, stats, XP, abilities, conditions, notes, edit form.
- **Map**: pins with coordinates, region, status, and notes; add a place manually.
- **Threads**: open and resolved quests/threads; open or resolve manually.
- **Memory**: All / Ledger / Notes / Archived views, witness labels, manual record form, archive action.
- **Cast**: present and absent entities, search, add cast, merge two entries; each card has trackers, stats,
  level, conditions, avatar, and its own sheet editor.
- **Journal**: adoption review, Timeline snapshots with restore/edit, turn receipts, op chips, retry,
  export/import.
- **Settings**: campaign summary, world tracker definitions, end campaign, director profile, automation toggles,
  injection budget, op/memory caps, adoption, data tools, build/profile footer.
- **Start**: create or replace a campaign.

### End a campaign

Settings -> **End campaign** asks for confirmation. The chat and its messages remain; Wayfarer stops watching,
closes the dock, and removes its message echoes. The state stays in metadata so it can be exported or
restarted later.

### Adoption

**Adopt this chat** reads the recent raw transcript (up to the last 30 turns) and builds a preview state.
Nothing is written until **Apply to this chat** is pressed in the Journal. Adoption requires `cast.meet`
entries for characters it can identify, uses adoption labels in the memory ledger, and does not require
evidence quotes because the source is already the transcript. RPG-Engine import is intentionally out of
scope for this version.

## Data and privacy

- Campaign state is stored in the chat's metadata (`chatMetadata.wayfarer`), so it travels with that chat
  and does not become global state.
- Per-message receipts and full turn snapshots are stored in `message.extra.wayfarer`; the snapshot is what
  makes rewind exact.
- Director call logs and prompts are not persisted by Wayfarer. The Journal keeps only the applied summary
  and chip labels.
- The selected Connection Manager profile receives the transcript excerpt and state digest. Choose a profile
  whose provider you trust.
- The extension has no server routes, no remote storage, and no analytics.

## Limits

- Injection is capped at 700 estimated tokens and is configurable down to 200. The cap is a character-based
  estimate (4 characters per token), not a provider-side tokenizer count.
- One director call per completed turn; the only extra call is the strict repair attempt.
- No pre-call referee. Safety and continuity are enforced by the prompt contract, schema validation,
  evidence gates, and the review UI.
- Rewind restores Wayfarer state and removes later receipts; it does not delete or rewrite chat messages.
  Regenerate or edit the chat from the restored turn.
- Snapshots live in message metadata, so deleting a message also removes that turn's snapshot. The previous
  snapshot remains the recovery point.
- Adoption is raw-chat only; no RPG-Engine file import yet.

## Development

```powershell
npm run test:wayfarer
npx eslint public/scripts/extensions/wayfarer tests/wayfarer --quiet
```

The test suite uses `node:test` and `jsdom`; it does not need a browser or network. The review screenshots in
`docs/wayfarer/reviews/` were captured from the separate `Loreweaver-rpg` test checkout. The 22 baseline
captures cover 1440x900, 728x900, and 375x800 in dark and simulated light; the seven `wave1-*` captures record
the final tracker, timeline and mobile layouts at 1440x1800 and 500x1800 in dark.

The RPG-Engine parity audit is in [`RPG-ENGINE-GAP.md`](RPG-ENGINE-GAP.md); [`feature-picker.html`](feature-picker.html)
is the same table as a selectable picker.

## Review screenshots

| Panel | Dark desktop |
| --- | --- |
| Hero | `reviews/desktop-hero.png` |
| Map | `reviews/desktop-map.png` |
| Threads | `reviews/desktop-threads.png` |
| Memory | `reviews/desktop-memory.png` |
| Cast | `reviews/desktop-cast.png` |
| Journal | `reviews/desktop-journal.png` |
| Settings | `reviews/desktop-settings.png` |
| Start | `reviews/desktop-start.png` |

Light desktop, tablet, and mobile captures are in the same directory. The light captures simulate the
`body.light` token set because the built-in Loreweaver presets in the test checkout are dark; they validate
Wayfarer's own light rules, not a stock light preset.