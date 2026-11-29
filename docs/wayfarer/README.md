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
- Durable facts, a derived scene/chapter Chronicle, and a Memory Atlas keep long campaigns coherent without
  replaying the whole transcript. Facts retain provenance, supersession and secret knowledge.
- Active World Info is read through Loreweaver's own loader and fed to the director as bounded setting lore;
  the World tab shows what activated this turn.
- Local d20/d100 checks resolve before the model writes, and the life tracker can end a campaign in a dedicated
  ending scene. Neither mechanic is ever narrated as a stat block.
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
profile. The request receives a bounded state digest, active lore, and recent transcript context. The response must contain
a `scene`, an `ops` array, and a short `summary`. Invalid JSON triggers exactly one repair request; a second
failure is reported without applying partial bookkeeping.

Each op must carry an evidence quote from the turn unless it is a manual or adoption action. Ops are
whitelisted, clamped, deduplicated, and capped at 14 per pass. Memory additions are capped at 5 per turn and durable facts at 2.
The result is written to the message receipt and the Journal.

The main-chat injection carries the exact sheet values and a priority narration contract: the model writes
fiction only, never stat names, numbers, checks, rolls, or status headers. Resource receipts compute a signed
delta from the previous value, so the echo under the message can show `HP 96/100 −4` without the prose ever
mentioning HP. The interface shows mechanics; the story does not.

### Checks and endings

The composer's **Check** control opens a local d20/d100 referee. Choose a stat, a DC band and an optional
tracker to spend; the roll happens before the message is sent. The pending outcome is injected for the next
assistant turn as fiction-facing direction, while the exact roll stays in the check receipt and echo. Active
abilities add their bonus only to their own stat.

If the life tracker reaches zero, Wayfarer enters game over: the composer locks, the HUD shows the ending, and
a dedicated Journal card holds the closing prose. No synthetic chat message is inserted. Rewinding the lethal
turn clears death and unlocks the composer.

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

### Memory layers

Wayfarer keeps four layers deliberately separate:

- **State** is authoritative: scene, sheets, trackers, threads and presence. Every other layer is derived.
- **Chronicle** is the story so far: prose scene cards every six turns, grouped into chapters. It never stores
  mechanics or replaces the sheet.
- **Fact Ledger** is durable truth: promises, secrets, place rules, bonds and ownership. Each fact needs an
  evidence quote, can supersede an older fact while keeping its provenance, and can name who knows a secret.
- **Memory** is what a character witnessed this turn. It is short-lived by nature; pinned and important notes
  feed first, and each note can belong to one character.

The **Memory Atlas** projects scenes, facts, memories, threads and cast onto one timeline with source jumps.
Secret facts stay behind a reveal button until the player chooses to see them.

**Continuity review** is manual and diagnostic. It checks the recent prose against canonical state and reports
findings with a verified quote and a suggestion; it never rewrites or applies anything by itself.

### Lore and World Info

Before each director pass Wayfarer reads the active World Info through Loreweaver's loader. Always-on entries
are kept; keyword, selective and chance entries are tested against the last few messages, the current scene and
any pending action. Entries are ordered by World Info priority and capped at six (configurable to eight) and
1,400 characters, so a large lorebook cannot crowd out the sheet. The **World** tab lists what is in play and
has a manual refresh.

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
- **Map**: pins with coordinates, region, status, and notes; add a place manually; active lore and refresh.
- **Threads**: open and resolved quests/threads; open or resolve manually.
- **Memory**: Memory Atlas, Chronicle, Fact Ledger, continuity review, All / Ledger / Notes / Archived views,
  witness and owner labels, pin/edit/archive/delete, manual record form.
- **Cast**: present and absent entities, search, add cast, merge two entries; each card has trackers, stats,
  level, conditions, avatar, and its own sheet editor.
- **Journal**: adoption review, Timeline snapshots with restore/edit, turn receipts, op chips, retry,
  export/import.
- **Settings**: campaign summary, world tracker definitions, end campaign, director/chronicler/continuity
  profiles, automation toggles, injection budget, op/memory/fact/lore caps, data tools, build/profile footer.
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
- One director call per completed turn; the only extra call is the strict repair attempt. The Chronicler runs
  every six turns on its own profile. Continuity review is manual.
- Checks are local and deterministic after the player rolls; the model never rolls or invents the outcome.
- Continuity is diagnostic: findings never auto-rewrite prose or state.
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
the final tracker, timeline and mobile layouts at 1440x1800 and 500x1800 in dark. They predate the memory,
lore and resolution surfaces; those panels are covered by markup tests but still need a fresh visual pass.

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