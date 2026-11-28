# Wayfarer QA Checklist

Use only the designated `Loreweaver-rpg` checkout for destructive fixtures. Do not run these flows against
the live data in the main checkout, `Loreweaver-testing`, or `og_data`.

## Automated

```powershell
npm run test:wayfarer
npx eslint public/scripts/extensions/wayfarer tests/wayfarer --quiet
```

Expected: 86 tests pass, 0 fail; ESLint exits 0. The tests cover schema migration, entity naming and merges,
op application and evidence gates, director parsing/validation/repair, snapshot budgeting, adoption, generation
event index resolution, and UI escaping/panel presence.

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
- More than 5 memories in one turn must be capped.
- Resource values must never go below 0 or above their maximum.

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

The 22 review files are in `docs/wayfarer/reviews/`; see `README.md` for the inventory.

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
- There is no automatic undo for an applied turn; export/import is the rollback path.
- Token counts are character estimates, not provider tokenizer counts.