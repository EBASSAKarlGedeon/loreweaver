# Loreweaver FAQ

Field notes from real problems hit during use. Every entry follows the same
shape: **symptom → cause → fix**. If a problem was fixed by *procedure or
configuration* (not by a code change), it belongs here so it isn't
rediscovered the hard way.

---

## 1. After wiping/resetting the hub's `data/` folder, my data never re-syncs

**Symptom:** The hub's `data/<handle>/` is empty (or fresh defaults only), but
the client never pushes anything. Sync reports success. The hub's change log
(SQLite table `sync_changes`) starts at `seq: 1` with `device_id: "hub"`
entries (its own fresh bootstrap), and the client has only pushed files that
changed recently.

**Cause:** Each device keeps a base table in `data/_sync/loreweaver.sqlite`
(`sync_bases`, plus `sync_base_meta.last_hub_seq` as the watermark). It
records, per file, the hub revision (`hub_rev`) last synced. After the hub's
data and journal are wiped, those revisions point into a dead log. Unchanged
local files still compare "in sync" against the stale table, so the engine
sees nothing to push. The client's watermark also hops straight to the new
log's high-water mark, skipping the hub's bootstrap entries.

**Fix — reset the *client's* sync database (one full re-push):**
1. Stop Loreweaver on the client (check the node processes, not just ports:
   a running scheduler rewrites the database).
2. Move the client's database away: `data/_sync/loreweaver.sqlite` →
   `loreweaver.sqlite.bak` (also move `-wal`/`-shm` if present). The whole
   file is the reset switch; there is no supported partial reset.
3. Start Loreweaver and let one sync run. With an empty base table every
   local file counts as a local change and is pushed; the hub's identical
   defaults are adopted silently (equal hashes → base update, no conflict),
   `settings.json` goes through the per-key merge, and the worst case is a
   conflict copy — by design nothing is lost. The client generates a fresh
   local `deviceId`; the hub still maps the token in `config.yaml` to the
   device it registered, so nothing needs re-onboarding.
4. Verify on the hub, e.g. `ls data/default-user/characters/`.

**Do NOT:**
- Delete or edit the *hub's* database: it holds the device-token registry and
  the authoritative change log. Deleting it revokes every token and discards
  sync history. Back up `loreweaver.sqlite` (with `-wal`/`-shm`) before
  upgrades instead.
- Edit only some base rows. *All* entries carry stale `hub_rev` values; later
  edits to untouched files would push stale revisions, get a 409, and produce
  spurious conflict copies. Reset the whole database.
- Reset the database while the app is running.
- Treat the old `hub.json` / `state-<handle>.json` / `changes-<handle>.jsonl`
  files as live. They are imported once on first start after the upgrade
  (recorded in `sync_meta.legacy-sync-import`), then ignored; editing them
  changes nothing and restoring them over a newer database does nothing.

## 2. Chat list order is wrong — every synced chat shows the same "modified" time

**Symptom:** On a device that received chats via sync, the chat list (sorted
by last modified) is scrambled; everything looks like it was modified at
sync time.

**Cause:** Before commit `621f7c967` (2026-11-10), sync did not carry file
mtimes: pushes were stamped with the hub's "now" and pulls with the local
"now". SillyTavern sorts chat lists by file mtime, so received chats all
appeared equally recent.

**Fix:**
- Current code preserves mtimes end-to-end (push sends `mtimeMs`, hub stamps
  it, including on no-op puts; pulls apply `X-Mtime-Ms` locally). New and
  changed files are correct automatically.
- **Files already synced by an older build** keep their wrong timestamps
  until each file changes — repair them with the base-table reset from
  entry 1 (the full re-push re-stamps everything, no-op puts self-heal the
  timestamps of identical content).
- A device that only ever *pulled* (e.g. the phone) heals as its chats
  change; to fix it immediately, reset its base table too — files whose
  content already matches are adopted without a rewrite, so a full
  delete-and-re-pull of its synced data is the thorough option.

## 3. Third-party extensions are missing on another device after `git pull`

**Symptom:** Extensions installed via the extension installer (e.g.
`Extension-Summaryception`, `lorebook-forge`, `datacat-sillytavern-browser`,
`landing-page`, `SillyTavern-Lorebook-Studio`) exist on one device but not on
another that cloned the same repo.

**Cause:** They live in `public/scripts/extensions/third-party/`, which is
**gitignored** (upstream design: user-installed runtime code). No amount of
commit/push/pull will move them. Note the synced `extension_settings` in
`settings.json` may already reference them — settings without code.

**Fix — copy them across (git is not the vehicle):**
```bash
tar czf - -C public/scripts/extensions third-party \
  | ssh <host> "cd ~/loreweaver/public/scripts/extensions && rm -rf third-party && tar xzf -"
```
Alternatively install them via the extension installer on the other device.
When comparing trees between machines, remember: use `LC_ALL=C sort` for
file-list diffs (locales reorder names), and expect checksum differences
from git's CRLF (Windows) vs LF (Linux) checkout — that part is harmless.

## 4. "Regexes / macros / extension settings weren't synced"

**Symptom:** On another device, custom regexes or extension settings are
missing.

**Cause — know where each kind of data lives before assuming a sync bug:**
- Global regex scripts and most extension settings: `settings.json` →
  `extension_settings.*` (synced as a root file; check `extension_settings.regex`
  on both sides before reporting a bug).
- Character-scoped regex: stored *inside the character card* — syncs with the
  character.
- Third-party extension *code*: `public/scripts/extensions/third-party/` —
  gitignored, see entry 3.
- Server-side extension data: `data/<handle>/extensions/` — **denied by
  default**; needs `sync.syncExtensions: true` on hub AND client.
- `secrets.json`: never synced unless `sync.syncSecrets: true` on hub AND
  client (and only the exact root file; nested `secrets*` always denied).

## 5. The hub answers nothing on `127.0.0.1:8000`

**Symptom:** `curl http://127.0.0.1:8000/` on the hub returns connection
refused / `000`, though the server log says it is listening.

**Cause:** With `listen: true` in `config.yaml`, Loreweaver binds to the
machine's LAN/Tailscale address (e.g. `100.x.y.z:8000`), not loopback.

**Fix:** Probe the address from the log line
`Loreweaver is listening on IPv4: <ip>:8000`, or just reach it over
Tailscale as the clients do. A `403` on an unauthenticated curl is the
whitelist doing its job — the server is up.

## 6. Presets, persona, prompt list, or extension settings reset after a data-directory migration

**Symptom:** After copying/moving data between installs (git checkout →
packaged app, a re-setup, or a botched sync round), the generation preset
shows "Default", the prompt manager list shrinks (e.g. 68 prompts → 12),
context/response limits drop (80000/15000 → 4095/300), the persona is
unnamed with an empty description, and extension configs (`lorebook-forge`,
`summaryception`, `landing-page`, …) are empty — while chats, character
cards and preset *files* are all still present and correct.

**Cause:** All of the above live in exactly one file:
`data/<handle>/settings.json`. If that file comes from the wrong source (a
fresh scaffold, an older copy of the install, a data root swapped mid-way),
everything keyed in it is silently replaced — nothing else is damaged, so
the rest of the copy looks fine and the loss is only noticed in the UI.
Sync then faithfully propagates the bad file: `settings.json` syncs
per-key, and the `sync.settingsAuthoritativeDevice` device's values win.

**Fix:**
1. **Back up** the current file:
   `cp data/default-user/settings.json data/default-user/settings.json.pre-merge-backup`
2. Close the app — `settings.json` is rewritten on activity/shutdown.
3. Diff the old install's `settings.json` against the current one
   (the incident of 2026-11-10: original `C:\SillyTavern` vs live install).
   The keys that carry parameters:
   - `oai_settings` (preset selection, `prompts`, `prompt_order`, samplers,
     `openai_max_context`, `openai_max_tokens`)
   - `kai_settings`, `textgenerationwebui_settings`
   - `power_user.persona_description[s]`, `personas`, persona prefs
   - `extension_settings` (per-extension config; compare sizes — e.g.
     `lorebook-forge` 1.2 MB vs 375 bytes)
   - `world_info_settings`, `tags`, `username`, `user_avatar`
4. Merge the lost keys from the old file into the current one, but KEEP
   the current install's genuine UI state: `accountStorage`,
   `active_character`, `background`, per-page counts. (Wholesale copying
   the old file throws away today's state instead.)
5. Write as UTF-8 **without BOM**, restart, and verify in the UI.
6. Because the authoritative device wins settings clashes, restore the
   file on the `settingsAuthoritativeDevice` — as of 2026-11-10 that is the
   packaged app (`windows-app`), not the PC repo checkout (`windows`).
   The fix then propagates to other devices on their next sync. If a
   non-authoritative device got clobbered instead, just let it pull.

Rule of thumb: before any data-directory migration, snapshot
`data/<handle>/settings.json` from the source install — it is the single
file where "everything works but my parameters are gone" comes from.

## 7. The landing page vanishes when the window gets narrow

**Symptom:** Shrink the app window (or use a narrow screen) below ~1000px
and the landing page disappears completely — only the SillyTavern
background photo and icon bar remain. DevTools shows
`#landing_page_root` still in the DOM but with **height 0**.

**Cause:** SillyTavern applies a CSS `transform` to `<html>` as part of
its narrow-screen layout (≤1000px `mobile-styles.css` behavior). A
transform on an ancestor changes what `position: fixed` measures itself
against: the landing's `inset: 0` no longer meant "fill the viewport",
but "fill the nearest transformed ancestor" — `<html>`, which is 0px
tall. Width still matched the window, height collapsed to 0, and the
landing's own `overflow: hidden` clipped everything inside.

**Fix (in the landing-page extension):** Never rely on `inset: 0` /
`top+bottom` for a fixed-position overlay that must survive ST's
responsive styles. Size it explicitly against the viewport:
`height: 100dvh` (with `100vh` fallback) + `width: 100dvw` in
`style.css`; when the ST bar is pinned, the extension sets
`height: calc(100dvh - <barHeight>)` in JS so the panel still ends
flush with the bottom. Keep this in mind for any future full-screen UI
layer: **a transform on any ancestor silently re-parents
fixed-position children** — always give them an explicit viewport size.

## 8. The per-extension "Update" button never appears in the packaged app

**Symptom:** In the extensions drawer/panel, the download-icon "Update
available" button next to an extension never shows (and "Update all"
fails with a server error) — while the same extension on the PC repo
install offers updates fine. Felt like "sync killed the update button".

**Cause:** The packaged app's bundled
`public/scripts/extensions/third-party/<name>/` folders had no `.git`
directories — electron-builder strips them when packing. The server's
version check (`/api/extensions/version`) treats a folder without `.git`
as "not a repo" and answers `isUpToDate: true`, so the button is never
un-hidden, and `/api/extensions/update` throws on the same check. Sync
itself was never the culprit — and note sync would not fix this anyway:
`.git` paths are on sync's hard deny list, so synced extension copies
never carry git metadata.

**Fix (done 2026-11-10):** All third-party extensions now live in
`data/default-user/extensions/` — the modern install location, which
`sync.syncExtensions` syncs and where each device's own install keeps a
real `.git`. The legacy `public/scripts/extensions/third-party/` copies
were deleted from the repo checkout and from
`dist/win-unpacked/resources/app/public/`. Extension settings survived
the move (they are keyed by name in `settings.json`, not by folder).
Consequences to remember:
- A device that receives an extension purely via sync (e.g. a fresh
  install or the Android/Termux client) gets **no `.git`**, so its
  update button will not appear — it pulls code via sync instead.
- Extension "working files" sync between devices while each device's
  `.git` stays local and independent. After a git-based update on one
  device, the other device may briefly show a phantom "Update available"
  whose pull is a no-op or needs a local `git checkout` — harmless.

## 9. The hub is behaving oddly — check whether it's running stale code

**Symptom:** The hub misbehaves in ways the client doesn't: e.g. it
clobbers `settings.json` keys during sync, gets stuck in a pull
skip-and-retry loop, or scans/pushes `.git` directories — while the
client (same codebase, newer) behaves fine.

**Cause:** The hub is a Loreweaver instance with its own checkout. When
client code changes, the hub keeps running whatever it had at its last
pull — including bugs that were fixed in the meantime. Example
(2026-11-10, three sync fixes the hub had missed): `621f7c967`
(mtime preservation end-to-end + a settings merge clobber fix),
`35eb1c109` (pull livelock fix), `4a0bdf4df` (never scan/push `.git`).
The settings-merge fix in particular only works correctly if both sides
run it — a stale hub can still clobber the fixed client's `settings.json`.

**Fix:** SSH to the hub, `git pull`, restart via systemd:
```bash
ssh gedeon@thinkpad-srv
cd ~/loreweaver          # or wherever the hub's checkout lives
git pull
npm install              # package.json often changes together with code
sudo systemctl restart loreweaver.service
```
The hub runs as a systemd unit `loreweaver.service` (created 2026-11-09,
runs as `User=gedeon`, `WorkingDirectory=/home/gedeon/loreweaver`,
`Restart=on-failure`, auto-starts at boot). Logs go to journald — read
them with `journalctl -u loreweaver.service` (the old `hub.log` nohup
habit is gone). It binds `100.94.69.81:8000` (Tailscale), not loopback.

Gotchas from the first run of this procedure:
- A systemd unit `loreweaver.service` had existed since Nov 9 but was
  abandoned for a manual `nohup node server.js` — if you find a bare
  `node server.js` process instead of the unit, `pkill -x node` and
  `sudo systemctl start loreweaver.service`.
- `sudo -S` with a here-string writes the password into the file's
  stdin instead of sudo's — use `echo <pw> | sudo -S <cmd>` for each
  command, or write the unit to /tmp and `sudo cp` it over.
- `ss -tlnp | grep ':8000'` right after the start shows nothing — webpack
  compiles the frontend for ~18s before the listen line appears. Wait ~20s
  before checking.
- If `git pull` aborts on `package-lock.json`: the hub's local modification
  is just the lockfile's `name` field (an `npm install` artifact) —
  `git restore package-lock.json` and pull again.
Pulling is safe — the synced `data/` is separate from the code; nothing
is overwritten or lost.

**Rule of thumb:** whenever the client code changes, pull the hub too
and restart it. Cheap insurance against fixing a bug on one side only.

---

## Character Cells: internal states appeared in the WRONG chat

**Symptom:** You played one card's chat, switched to another chat while the
extension was still working, and a whole new "internal states" block (new NPC
cells, bond/trust/route values) showed up inside the *other* chat.

**Cause:** The bookkeeper runs 1.5 s after a reply and then awaits an LLM call
(seconds). Every step after the delay read the *live* chat/metadata at the
moment it ran, not at the moment the reply arrived — so a chat switch made the
whole pass execute against, and save into, the new chat.

**Fix (character-cells ≥ 6ef89be):** each background pass captures a chat token
(chat id + character id + state epoch) when it is dispatched and aborts if the
token no longer matches after any delay or await. Covers bookkeeper, origin
calls, the tick's referee call and backfill. Already-contaminated chats: use
CC TOOLS → *Reset internal states* in that chat.

## Character Cells: swipes/deletes inflate the turn counter and age plants

**Symptom:** Swiping 5 times advanced the turn by 5, aged Chekhov plants ×5,
ticked agendas ×5; deleted scenes left ghost events in the ledger.

**Cause:** Every generation ran a full tick and nothing rewound state on
swipe/delete.

**Fix:** a ring of 5 pre-tick state snapshots is stored in the chat metadata
(`character_cells_snaps`). Swipe/regenerate restores the snapshot taken before
that message; deleting the end of the chat restores the state from before the
removed turns. Deleting a message in the *middle* of the chat does not rewind,
and swiping between already-existing swipes does not either.

## Character Cells: first message of a new chat did nothing

**Symptom:** New chat, first reply has no dice / injected state; it only starts
working on turn 2.

**Cause:** State was only created after the first reply by the bookkeeper.

**Fix:** the first generation now creates the state (when Bookkeeper state
tracking is enabled).

## Character Cells: bookkeeper profile returns empty content (thinking model)

**Symptom:** Console: `cheapCall: profile returned empty content (reasoning:
N chars …)`; calls silently fall back to the active connection and double-bill.

**Cause:** Reasoning tokens are spent from the same `max_tokens` as the answer;
a small cap is eaten entirely by thinking (e.g. GLM flash, reasoning cannot be
turned off).

**Fix:** profile calls use *Profile max tokens* (Extensions → Character Cells,
default 32000). Raise it if the warning persists; or pick a non-thinking model.

## Character Cells: the narrator copies the World Sim text word for word

**Fix:** only the event category is injected now, with an instruction to invent
fresh specifics; the canned description is panel-only.

## RPG Engine: "Open Loreweaver bridge" / "Import from Loreweaver" buttons do nothing

**Symptom:** Clicking either button in the RPG Engine drawer does nothing visible — no overlay
appears (the game's "Open RPG Engine" still works).

**Cause:** The overlay CSS was scoped to the old element ids (`#rpge-bridge-root`) while the
generalized overlay code created new ids (`rpge-page-*`), so the overlays rendered unstyled and
invisible. Introduced by the imports commit `0e814e3`, fixed by class-scoping in `0993ab6`.

**Fix:** `git pull origin main` inside the installed extension
(`%LOCALAPPDATA%\SillyTavern\Data\data\default-user\extensions\rpg-engine`) and reload the app
window. If it ever happens again after an extension update: it is a root-wrapper styling
regression — run `node tools/shot-overlays.js` (in the port folder) which clicks both buttons and
screenshots the overlays; a working overlay shows a full-screen `LOREWEAVER BRIDGE` /
`LOREWEAVER IMPORTS` bar.

## Extensions manager shows "Extension \"RPG Engine\" failed to load: [object Event]"

**Symptom**: a red toast + a failed "RPG Engine" entry when the extensions manager opens
(console: `Activating extension rpg-engine` → `Could not activate ... Event`, and a 404 on
`/extensions.js`). The game itself works fine.

**Cause**: the rpg-engine dev clone lives inside the Loreweaver repo at
`public/scripts/extensions/rpg-engine`, so a packaged app built from the repo discovers it as
a *system* extension (alongside the real `third-party/rpg-engine` from the user dir). Its
wrapper's `../../../` import paths are written for the third-party depth and resolve to
`/extensions.js` (404) at the system depth, so the phantom fails to load. The real extension
loads right after with no error.

**Fix**: ignore the toast, or uncheck the phantom **RPG Engine** entry in the manager's
Built-in Extensions list (the real one is listed under its own installed entry). Not fixable
in code without moving the dev clone out of `public/scripts/extensions/` (tracked for a future
reorganization).


## Weaver's Vault: a JanitorAI card that *is* public reads as "closed" in the sandbox

**Symptom**: importing a well-known public JanitorAI card through the sandbox server (port
8001, Testing data) opens the closed-card sheet — "this character's definition is hidden" — and
offers *Recover definition* instead of *Import to library*. The same card imports normally from
the live server.

**Cause**: `showdefinition` is **account-dependent**. Measured 2026-11-26: the same
`GET /hampter/characters/d818757e-…` answers `showdefinition: true` for the signed-in session and
`false` for an anonymous one, so the server's `janitorCardState()` correctly sees a closed card.
The sandbox profile lives at `<dataRoot>/_vault-janitor-profile`, which for `--dataRoot
…/Loreweaver-testing/data` is a *different* profile dir from the live server's — a fresh one is
anonymous.

**Fix**: give the sandbox a signed-in session before importing. Copy the session out of the live
profile (Chrome ≥ 96 keeps cookies under `Default/Network/`):

```bash
SRC=data/_vault-janitor-profile; DST=../Loreweaver-testing/data/_vault-janitor-profile
mkdir -p "$DST/Default/Network"
cp -f "$SRC/Local State" "$DST/Local State"
cp -f "$SRC/Default/Network/Cookies" "$DST/Default/Network/Cookies"
cp -f "$SRC/Default/Preferences" "$DST/Default/Preferences"
rm -f "$DST/Default/Network/Cookies-journal"
```

Verify before trusting it (`readJanitorSession` in a probe, or `signedIn: true` with a name).
Delete the copied profile afterwards — it holds the account's session.

## Weaver's Vault: `POST /api/weavers-vault/janitor/...` answers 404 with no JSON

**Symptom**: the vault UI reports `JanitorAI answered 404` while the sandbox log shows no janitor
request at all, and no route ever runs.

**Cause**: the sandbox was started from the **`Loreweaver-testing` worktree**
(`cd ../Loreweaver-testing && node server.js …`). That worktree is a checkout of the `Testing`
branch, whose `src/` predates the newer routes, so Express answers with its HTML `Cannot POST …`
404; `r.json()` then fails and the client falls back to the bare status text.

**Fix**: run the sandbox from the **main checkout** and point `--dataRoot` at the Testing data —
that is the documented form, and it keeps the newest server code against the git-tracked test data:

```bash
SILLYTAVERN_SYNC_ENABLED=false nohup node server.js --port 8001 \
  --dataRoot "C:/Users/Gedeon/Documents/Coding/Loreweaver-testing/data"
```

## Weaver's Vault: the rebuild still calls the model I replaced (429 / 401 from a model I no longer use)

**Symptom**: the OpenRouter model dropdown is set to a working model (Nemotron), yet a vault
rebuild fails with `Too Many Requests` from `google/gemma-4-31b-it:free` — the model that was
rate-limited — and the server log shows that other model in the payload.

**Cause**: a **connection profile carries its own `model` field**, and
`ConnectionManagerRequestService.sendRequest` sends that field
(`public/scripts/extensions/shared.js:444`, `model: profile.model`), never the global
`chatCompletionSettings.openrouter_model` that the Chat Completion dropdown writes. Measured
2026-11-25: `oai_settings.openrouter_model = nvidia/nemotron-3.5-lightning:free` while profile
`Openrouter` (`432b3e02-…`) still held `google/gemma-4-31b-it:free`. The dropdown and the
profile are two different settings; the vault reads the profile.

**Fix**: change the model **inside the profile**: Extensions → Connection Manager → select the
profile → pick the model in its own Connection Profile panel (or use *Update to current model*)
→ save. Confirm it stuck: `extension_settings.connectionManager.profiles[<id>].model` in
`data/default-user/settings.json`. The vault then logs that model in its build payload.

**See also**: the same class of surprise explains an `Invalid API key` 401 — the sheet used to
pick the *first* profile in the list (PITFALLS #50), so the key that failed was the wrong
account's.

## Weaver's Vault: how do I choose which profile a rebuild spends on?

**Short answer**: Extensions → **Weaver's Vault** → *Rebuild connection profile*. The pick is
saved as `extension_settings["weavers-vault"].rebuild.profileId` and both rebuild flows (the
capture sheet and the scripted sheet) use it; the build confirmation repeats the profile name
and the model that will be billed.

**Why it moved there**: the sheets used to dial the profile saved in the scripted sheet, else
whatever Connection Manager had *active at that moment* — so a rebuild could silently land on an
account the user had switched to for chat hours earlier. The drawer makes the choice explicit;
leaving it on *Follow the active profile* restores the old behaviour.

**Nothing to misread**: the dropdown lists the profiles' own `model` field, so
`Cheaper — google/gemma-4-31b-it:free` is the profile that was rate-limited in the entry above,
visible before a single token is spent.

## Chat column is a flat slate panel in Firefox/Zen but glassy in Chrome

**Symptom**: with a theme whose *chat tint* is transparent (Azure: `chat_tint_color:
`rgba(23, 23, 23, 0)`), the message column renders as flat opaque grey `#585E6A` with no trace of the
background image, while Chrome on the same server, chat and theme shows the bedroom blurred through it.
Reloading never fixes it; resizing the OS window by a few pixels does, and the next reload brings it
back. Measured 2026-11-29, root-caused and fixed the same day.

**Cause**: `html { -webkit-transform: translateZ(0) }` in `public/style.css` (an upstream "fix for
chrome flickering on blurred divs"). A transform on the root element makes `html` the *backdrop root*
for `#chat { backdrop-filter: blur(11px) }`. When the page is loaded into a window that already has a
composited surface — every reload, and every session-restored tab — Gecko does not fold `#bg1` (the
`position: absolute; z-index: -1; background-attachment: fixed` background layer) into that sample, so
the filter blurs the blank white canvas. The colour is exactly that: the blur tint
`rgba(23, 30, 33, 0.61)` over white is `(113, 117, 119)`, and the message tint `rgba(0, 13, 57, 0.22)` on
top gives `(88, 94, 105)` — the observed `#585E6A` within 1/255 per channel. Chrome includes the layer
either way, which is why only Gecko looks wrong.

Two red herrings worth recording, because both were chased first: Zen's **compact mode** (it clips the
content pane, and while the transform was present it produced the same flat sample and even ignored a
window resize) and **browser extensions** (a blank profile with none installed reproduced it). Both are
harmless now; leave compact mode on if you like it.

**Fix**: the transform is gone from the `html` rule in `public/style.css` (`-webkit-backface-visibility`
and `-webkit-perspective` stay; they are inert without it, and the perspective was unitless, i.e. never
applied). Verified in real Zen 1.24.3b with a **blank profile and no extensions**: navigating into an
existing window and four consecutive reloads all paint the blurred background immediately. Chrome is not
affected either way (its backdrop includes the fixed layer with or without the transform), so the Chrome
look does not change.

**Check**: with the theme's chat tint transparent, `#chat` shows the blurred background image on a plain
reload. If it is flat `#585E6A` again, look for a `transform`/`filter`/`will-change` on `html` or on any
ancestor of `#chat` that would make that ancestor the backdrop root.

## World Info: `/storyRP=0` triggers nothing, but `/storyRP= 0` does

**Symptom**: a lorebook entry keyed `/storyRP= 0` fires when the command is typed with a space after the `=`, but `/storyRP=0` does nothing. Same with `/story=12` vs `/story= 12`. Separately, typing chapter 12 also pulls in chapter 1.

**Cause**: `WorldInfoBuffer.matchKeys()` (`public/scripts/world-info.js:337`) only lowercases (case-insensitive by default) and never normalises whitespace. A key containing a space is multi-token, and multi-token keys are matched with `haystack.includes(key)` — the space is literal, so the no-space form cannot match. The same substring rule makes numbered keys bleed by prefix: `/story= 1` is found inside `/story= 12`, so chapter 12 activates chapter 1 too (likewise `Chapter 1` in `Chapter 12`, `story RP 1` in `story RP 12`).

**Fix**: numeric keys in `The Outpost (NIKKE RPG)` were replaced with regex keys that accept both spellings and stop at a digit boundary: `/\/storyRP\s*=\s*0*12(?![0-9])/i` and `/story\s*RP\s*0*12(?![0-9])/i` (story chapters use `/\/story\s*=\s*0*12(?![0-9])/i` and `/chapter\s*0*12(?![0-9])/i`). `(?![0-9])` is the guard that stops 1 from matching 12. Plain title keys are untouched. A key is only treated as a regex when the whole string is `/pattern/flags` and `parseRegexFromString()` (`public/scripts/world-info.js:2821`) accepts it; then `matchKeys()` returns the regex result directly and the literal rules (case, whole-word, whitespace) are bypassed. Regex keys still need the page to reload the book — see the next entry.

**Check**: typing `/storyRP= 12` and `/storyRP=12` activates only the Hometown RP entry; `/storyRP= 1` no longer drags in 11/12.

## World Info edits do not fire in a tab that was already open

**Symptom**: a lorebook entry that was added or re-keyed by an API call, a file edit or a sync from another device does nothing in a chat tab that is already open — typing its keyword gets no entry, even after switching characters or re-picking the book in the World Info panel. A freshly loaded page works.

**Cause**: the loaded book lives in memory for the lifetime of the page. `loadWorldInfo()` (`public/scripts/world-info.js:2036`) returns `worldInfoCache.get(name)` whenever the name is cached and never re-fetches; the cache entry is dropped only by `deleteWorldInfo()` (line 4250) or by a page reload. The scanner reads those cached entries, so a book changed after the tab loaded it keeps its old contents — and an entry that did not exist yet (e.g. `Story RP: Fall`, uid 612) cannot activate at all, no matter what its keys are.

**Fix**: hard-reload the page after changing a lorebook outside that tab. The keys themselves are fine: in a fresh tab the same file logs `[WI] Entry 612 activated by primary key match /\/storyRP\s*=\s*0{1,2}(?![0-9])/i` for `(OOC: /storyRP=0)` and injects the Fall block at depth 10.

**Check**: in the freshly loaded tab, `(OOC: /storyRP=0)` returns a reply that starts with the entry's `System_Directive` sentence; in the stale tab the same message produces no entry at all, because that copy of the book never contained it.

## A lorebook entry fires, but the model ignores it — check Position

**Symptom**: the World Info log shows `Entry N activated by primary key match …` and the prompt builds, yet the reply never follows the entry. Directive-shaped text ("you must prepend…", a prologue's beats) is what fails; entries that merely describe a character look fine.

**Cause**: `position` picks the container, and the container decides whether the text is an instruction or background (`world-info.js:5093`). The Outpost book had all 614 entries on `@D ⚙️` depth 10 — that splices the text into the chat as a synthetic **message** ten turns back, not into the system prompt. In a short chat the index clamps to the top of the transcript, before the greeting, and an OpenAI-style backend treats a mid-transcript `system` message as context, not as a binding rule. Activation succeeds, so every log looks healthy.

**Fix**: entries that must steer the reply go on `↓Char` (position 1 → `{{wiAfter}}`, inside the story string) or `↑Char` (0 → `{{wiBefore}}`). Reserve `@D` for flavour that should appear near a particular turn; `depth` and `role` are only read for `@D`.

**Check**: `checkWorldInfo` returns the text in `worldInfoAfter` (position 1) instead of `WIDepthEntries`, and the reply opens with the entry's `System_Directive` sentence.

## Refreshing `Loreweaver-data.zip` with `ZipFile.Open(..., 'Update')` killed the archive

**Symptom**: after a script refreshed two entries in the 1.1 GB canonical archive with `ZipArchive` in Update mode, every reader reported the archive as empty (`Entries.Count = 0`) even though the file was still 1,148,142,333 bytes.

**Cause**: `System.IO.Compression.ZipFile::Open($zip,'Update')` rewrites the whole archive in place and only writes the End Of Central Directory record on `Dispose()`. The rewrite here ended without that record — the file was a complete set of local headers followed by a complete central directory missing its final 22 bytes. Nothing was deleted, but with no EOCD every reader sees zero entries.

**Fix**: the data region was intact, so the archive was rebuilt instead of re-created: scan the local file headers (`PK\x03\x04`) from offset 0, collect name/flags/method/time/date/crc/csize/usize/local-offset for each, then append a fresh central directory (`PK\x01\x02` per entry) and a 22-byte EOCD. The two changed entries were re-emitted after the cut point and their new offsets and CRCs written into the central directory. Verified by reopening with `ZipFile::OpenRead` (11,251 entries) and comparing the SHA-256 of both refreshed files against disk.

**Rule**: never use Update mode on the 1.1 GB canonical archive. Do wholesale rewrites the way the repair does — copy the untouched prefix, append the changed entries as new local records, then write the central directory and EOCD last — and keep the previous file until `OpenRead` confirms the entry count.

**Check**: `$z=[System.IO.Compression.ZipFile]::OpenRead('C:/Users/Gedeon/Documents/Coding/Loreweaver-data.zip'); $z.Entries.Count` returns 11,251, and `GetEntry('data/default-user/worlds/ReVardanis.json').Length` equals the size on disk.

### Truncated the canonical archive by cutting at a LOCAL record instead of its central-directory entry

**Symptom**: after a `settings.json` refresh the archive reported 10,751 entries instead of 11,251, and 9,982 files that exist on disk — chats, backups, `ReVardanis.json` — were gone from it.

**Cause**: the append-and-rewrite recipe cuts the old file at "the offset of the first changed entry". The local records are not in central-directory order, so the offset of `data/default-user/settings.json` is not the offset of the tail that has to be preserved. Everything physically after that record was discarded with the prefix.

**Fix**: rebuild from live disk (9,982 files) plus the archive-only survivors (`extras/`, 1,524 files) and verify each record by inflating it and comparing SHA-256 — 11,506 entries, 1,169,287,215 bytes. Archive-only files dropped with the bad cut are unrecoverable by name.

**Rule**: never cut a zip at a guessed record. Rebuild the whole archive from source files; only treat a cut as safe when the entry being replaced is the LAST local record. Verify the entry count, and compare every record's payload against its source, BEFORE swapping the file in — not in the same command.

**Check**: `OpenRead(...).Entries.Count` equals the number of source files, and per-record SHA-256 of inflated payloads matches disk.

## Gemma 4 thinking shows no reasoning block with the FF5 preset

**Symptom**: NanoGPT `google/gemma-4-31b-it:thinking` with "Request model reasoning" enabled returns no reasoning block; the saved message has `extra.reasoning: ""` even though the request log shows `include_reasoning: true`.

**Cause**: two prompts in the active preset "Freaky Frankenstein 5.4 Prose-Only" suppress Gemma 4's native reasoning channel. (1) The user-role prompt entry "⚡️BOLT Chain of Thought 🧠" (identifier `634ecfec-1862-4ce0-821e-e31057acadfa`) tells the model to reason "briefly inside think tags"; with it enabled the model spends only 2 reasoning tokens. (2) Even after BOLT is disabled, the main prompt's `Reasoning: Never draft prose in think tags. Bullet points only. Output immediately.` makes reasoning intermittent — some runs return 0 reasoning, some 900–2600 chars. Rewording it to `Reasoning: bullet points only, then output the response.` yielded reasoning 5/5 runs.

**Fix**: disable "⚡️BOLT Chain of Thought 🧠" in the preset's prompt manager (its own note says it can be turned off to use the model's natural reasoning), change the main prompt wording as above, save the preset, and generate a new reply. The `include_reasoning` forwarding in `src/endpoints/backends/chat-completions.js` is still required; without it NanoGPT never sees the toggle. With Reasoning Effort = Auto, the backend now sends `reasoning: { enabled: true }` instead of an empty `reasoning: {}`.

**Check**: the new reply shows the collapsible reasoning block and `extra.reasoning` is non-empty; NanoGPT `usage.reasoning_tokens` is ~250 rather than 2.
