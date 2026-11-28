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

Open **Hero** and expand **Edit sheet**. Name, designation, tier, form, resources, aliases, titles, and notes
are editable. Resource values are clamped to their maximum. Saving writes state immediately.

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

### Panels

- **Hero**: current sheet, resources, abilities, conditions, notes, edit form.
- **Map**: pins with coordinates, region, status, and notes; add a place manually.
- **Threads**: open and resolved quests/threads; open or resolve manually.
- **Memory**: All / Ledger / Notes / Archived views, witness labels, manual record form, archive action.
- **Cast**: present and absent entities, search, add cast, merge two entries.
- **Journal**: adoption review, turn receipts, op chips, retry, export/import.
- **Settings**: campaign summary, end campaign, director profile, automation toggles, injection budget,
  op/memory caps, adoption, data tools, build/profile footer.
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
- Per-message receipts are stored in `message.extra.wayfarer`.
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
- No automatic undo of a completed turn. Use export/import and the Journal retry path.
- Adoption is raw-chat only; no RPG-Engine file import yet.

## Development

```powershell
npm run test:wayfarer
npx eslint public/scripts/extensions/wayfarer tests/wayfarer --quiet
```

The test suite uses `node:test` and `jsdom`; it does not need a browser or network. The review screenshots in
`docs/wayfarer/reviews/` were captured from the separate `Loreweaver-rpg` test checkout at 1440x900,
728x900, and 375x800, dark and simulated light.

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