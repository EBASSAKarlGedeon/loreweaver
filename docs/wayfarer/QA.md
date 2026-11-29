# Wayfarer QA Checklist

Use only the designated `Loreweaver-rpg` checkout for destructive fixtures. Do not run these flows against
the live data in the main checkout, `Loreweaver-testing`, or `og_data`.

## Automated

```powershell
npm run test:wayfarer
npx eslint public/scripts/extensions/wayfarer tests/wayfarer --quiet
```

Expected: 187 tests pass, 0 fail; ESLint exits 0. The tests cover schema migration, entity naming and merges,
tracker definitions and opt-outs, op application and evidence gates, timeline snapshots and restore, director
parsing/validation/repair, prompt budgeting/thread pressure, local checks and death, facts and supersession,
chronicle, continuity, lorebook activation, Memory Atlas projection, adoption, generation event index
resolution, and UI escaping/panel/form presence.

## Browser setup

1. Start the test server with the test data root and browser launch disabled.
2. Open the client and select the Wayfarer test character/chat.
3. Open the browser console and keep it visible for the first pass.
4. In Settings, confirm exactly one free Nemotron profile is listed and no GLM/paid profile appears.
5. Confirm the extension footer reads `Wayfarer 0.1.0` and the schema version.

## Core flows

### Dormant chat

- Open a chat with no `chatMetadata.wayfarer`.
- Verify the slim HUD appears, no dock is open, and no message text changed.
- Verify the chat still sends normally and no director request is made.

### Start and edit

- Open Start, fill the title/hero/world/template, enable ritual naming, start.
- Verify the dock opens on Hero and the HUD shows the hero and scene.
- Edit a resource, save, reload the page, and verify the value persists.

### Completed turn

- Send a normal user message and let the assistant finish.
- Wait at least 650 ms after completion.
- Verify exactly one Journal turn appears with a summary and chips.
- Verify the message does not show a pasted state block.
- Verify the prose does not name or quantify HP, MP, stamina, levels, XP, coins, tiers, checks, rolls, or
  status headers. Cost must appear as physical consequence.
- Verify any tracker change appears only in the echo chip below the message, with a signed delta such as
  `HP 96/100 −4`.
- Check the Hero/Threads/Memory/Cast panels for the applied changes.
- If the response is malformed, verify one strict repair request is made; if it fails again, verify the old
  state is intact and the Journal shows an error.

### Evidence and caps

- A director op without a quote must be rejected.
- More than 14 ops must be capped.
- More than 5 memories in one turn must be capped; more than 2 durable facts must be capped.
- Resource values must never go below 0 or above their maximum.

### Trackers

- Add a tracker in Settings with scope `both`, max 6, header on; verify the hero and every cast card gain it.
- Turn Header off; verify it disappears from the HUD but stays on the sheet. Turn Visible off; verify it
  disappears from the sheet while the HUD still shows it when Header is on.
- Lock a tracker; verify the director cannot change it, but the sheet editor can.
- Set a cap of 2 and ask for a larger single change; verify the receipt is clamped to 2.
- Mark a tracker unlimited; verify the bar shows a bare current value and never clamps to a maximum.
- Add a tracker from one NPC's sheet only; verify no other sheet and no world definition gains it. Try the key
  of a hero-only definition; verify the form refuses it instead of creating a shadow tracker.
- Re-add a tracker that is already on the sheet; verify the current value is not reset.
- Narrow a `both` tracker to `hero`; confirm the warning, verify cast sheets lose it, reload, and verify the
  template migration does not put it back on the hero when scope is `npc`.
- Remove a world tracker; reload and verify normalization does not resurrect it. Re-save the definition and
  verify it returns to every applicable sheet.
- Give an NPC a name in the transcript, then apply a `cast.resource` change; verify the echo label names the
  NPC, not the hero.

### Timeline and rewind

- Complete two turns, then edit the first assistant message; verify the ledger returns to the snapshot before
  that turn, later receipts disappear, and the edited turn re-runs once.
- Swipe the second assistant message; verify the same restore-before-rerun behavior.
- Delete a bookkept assistant message; verify the ledger rewinds and no orphan echo remains.
- Journal -> Timeline -> Edit on the latest turn: change a tracker and stat, save, and verify the live sheet and
  HUD update after the editor closes.
- Restore an older turn; verify messages stay in the chat, later receipts are removed, and regenerating from
  there produces a new turn number without a duplicate ledger.
- Complete more than twelve turns; verify the Timeline starts with the latest twelve and **Show all** reveals
  the full history without reordering the turns.
- Edit an assistant message three turns back; verify the earlier ledger is restored, later receipts are
  trimmed, and the edited turn plus the later assistant turns are replayed in order.
- Edit with more than eight later assistant turns; verify the timeline is marked dirty and rebuilds once on the
  next turn rather than issuing a long burst of director calls.
- In a chat with no snapshots, edit a message and verify the fallback rebuild path reports a dirty timeline
  instead of pretending to be exact.

### Facts, Chronicle and Atlas

- In Memory -> Durable facts, add a secret and name who knows it; verify the known-by line appears only for
  secrets and the World Index counts it as known for that character.
- Supersede a fact through the director or edit it manually; verify the old fact moves to Retired with a
  valid-to turn and the new fact keeps its source quote.
- Set a fact to `This scene`, advance more than eight turns, and verify it expires rather than leaking forward.
- Reach the Chronicler interval; verify a scene card appears with its turn range and that a chapter forms after
  six scenes. Verify the card carries no stat names or numbers.
- Open Memory -> Memory Atlas; filter scenes/facts/memories/threads, use a source jump, and verify secret facts
  stay hidden until **Reveal secrets** is on.
- Press **Review continuity**; verify findings show severity, a verified evidence quote and a suggestion, and
  that nothing in the prose or sheet changes.

### Lorebook

- With an always-on World Info entry active, complete a turn and verify the World tab lists it and the director
  digest includes it.
- With a keyword entry, complete a turn that does not mention its key; verify it is absent, then use the key in
  the next turn and verify it activates. Press **Refresh from World Info** and verify the list updates.
- Set Lore entries / turn to 0; verify no lore is fed. Restore it to 6.

### Checks and death

- Roll a check from the composer, send the action, and verify the assistant narrates the outcome without naming
  the die, DC or stat. Verify the check receipt shows the exact roll and the ability bonus applies only to its
  own stat.
- Spend a tracker on a check; verify the tracker decreases once and the life bar cannot be spent.
- Drive the life tracker to zero; verify the composer locks, the HUD/Journal show the ending, and no extra chat
  message appears. Rewind the lethal turn; verify death clears and the composer unlocks.

### Thread pressure

- Open a thread at turn 1 and advance to turn 8; verify the Threads row gets an `OVERDUE` pill.
- Verify the injection asks for that promise to intrude in fiction and never names a mechanic, tracker, or die.
- Resolve the thread; verify the pressure disappears on the next turn.

### Naming

- In a ritual world, let a monster earn a name and verify it stays a pending proposal until the ritual.
- Trigger a name collision and verify a merge proposal/confirmation appears; no silent overwrite.

### Adoption

- Open Journal -> Adopt this chat.
- Verify the preview lists counts and does not mutate the chat before Apply.
- Cancel and confirm state is unchanged; run again, Apply, and verify cast/threads/memory are populated.
- Confirm no evidence quote is demanded for adoption-sourced entries.

### Import/export

- Export JSON and inspect the `app`, `version`, and `state` fields.
- Change the title/HP through a probe import and verify the UI updates.
- Import the original export and verify title, hero, resources, cast, threads, pins, and Journal are restored.
- Import a malformed file and verify the old state remains.

### End campaign

- Settings -> End campaign, confirm.
- Verify the dock closes, echoes disappear, the HUD becomes dormant, and the chat still sends normally.
- Verify no director call runs on subsequent turns until a new campaign is started.

### Chat switch

- Start a director pass and switch chats before it returns.
- Verify the result is discarded with a warning and the new chat's state is untouched.

## Responsive and theme matrix

| Width | Mode | Check |
| --- | --- | --- |
| 1440x900 | dark | HUD above chat, dock pushes content, no scrim, all tabs |
| 1440x900 | light | readable text, form borders, map pins, chips |
| 728x900 | dark | fixed 400 px sheet below top bar, scrim, chat peek |
| 728x900 | light | sheet contrast and close target |
| 375x800 | dark | 345 px sheet, no horizontal scroll, 44 px tap targets |
| 375x800 | light | labels hidden, icons readable, form controls full width |

The 22 baseline and seven Wave 1 review files are in `docs/wayfarer/reviews/`; see `README.md` for the
inventory. The memory/lore/resolution panels need a fresh capture pass before they can claim full visual
coverage.

## Performance checks

- Injection estimate must be <= 700 tokens at the default budget; use the Settings value and the snapshot
  tests as the guard.
- Opening a panel should not trigger a director call.
- Echo attachment walks only rendered `.mes[mesid]` nodes, so a 500+ message chat does not do one selector
  miss per message on load.
- A completed turn makes one request; a malformed response makes one repair request. There is no polling
  loop beyond the 650 ms debounce.

## Known gaps

- The light screenshots simulate `body.light`; a stock light preset still needs a visual pass.
- Group-chat behavior is shared by design but is not in the automated suite.
- Adoption is limited to the last 30 turns and the raw transcript; RPG-Engine import is deferred.
- Rewind restores Wayfarer state, not chat prose; the user still regenerates or edits the message.
- Snapshot metadata grows with the chat. There is no pruning UI beyond deleting the message or restoring a
  turn, which trims later receipts.
- Token counts are character estimates, not provider tokenizer counts.