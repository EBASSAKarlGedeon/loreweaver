# Lucy · Court of Althoria

Open **STOP TRYING TO FUCK MY GUARD!!! | Lucy** in a fresh solo chat. Use the default throne room greeting to choose a visitor. The three alternate greetings begin in the Royal Gardens, Town Square or Royal Library.

Try this as your first message.

> MODE=CHAOS ARRIVAL=MAID  
> “I’m listening, Lucy.”

With the included companion, `/chaos ARRIVAL=MAID` works too. The **Althoria** bar above the chat box lists the current location, mode and guests. Expand it to fill in commands. Review the draft and press Send yourself.

## Visitors

| Opening command | Visitor | Official business |
|---|---|---|
| `ARRIVAL=MAID` | Palace Maid | Afternoon tea |
| `ARRIVAL=LIBRARIAN` | Court Librarian | A requested book |
| `ARRIVAL=ROYAL_DOCTOR` | Royal Doctor | A checkup |
| `ARRIVAL=FORTUNE_TELLER` | Fortune Teller | A reading |
| `ARRIVAL=SAINTESS` | Oracle Saintess | A prophecy |
| `ARRIVAL=FOREIGN_PRINCESS` | Foreign Princess | Diplomacy |
| `ARRIVAL=WITCH` | Witch | A private delivery |
| `ARRIVAL=VAMPIRE_DUCHESS` | Vampire Duchess | Estate business |
| `ARRIVAL=MERCHANT` | Royal Jeweler | A new collection |
| `ARRIVAL=QUEEN` | Queen Marielle | Checking on Lulu |
| `ARRIVAL=SUCCUBUS` | Succubus | A petition, second visitor only |
| `ARRIVAL=CULTIST` | Cultist | A revelation, second visitor only |

A second-only choice reserves that visitor. Another guest arrives first. Continue for one more turn with that guest and Lucy still in the throne room. Single mode blocks the second arrival until the mode changes.

Use `ARRIVAL=NONE` for a quiet first turn. Without a choice, the companion selects a first guest. Later eligible turns have a one-in-three chance of a new arrival. Guests already introduced at court do not roll again. A fresh chat changes the draw. A retry keeps the same choice.

## Commands

| Command | Effect |
|---|---|
| `MODE=NORMAL` · `/normal` | Up to two visitors at a time |
| `MODE=SINGLE` · `/single` | One court visitor total |
| `MODE=CHAOS` · `/chaos` | No simultaneous cap |
| `MENU` | Pause for location choices |
| `PLAY COURT` | Tea in the throne room if the maid is eligible |
| `PLAY GARDENS` | The doctor’s appointment |
| `PLAY SQUARE` | The jeweler’s sales pitch |
| `PLAY LIBRARY` | The librarian’s romance novel |
| `LOCATION=AWAY` | Pause court arrivals for a private scene |
| `LOCATION=COURT` | Return to court |
| `LUCY=HERE` · `LUCY=AWAY` | Correct Lucy’s presence |
| `LEAVE=MAID` · `LEAVE=ALL` | Remove a guest by ID or clear the audience |

Send MENU or PLAY on its own. Use LOCATION=GARDENS, LOCATION=SQUARE or LOCATION=LIBRARY to travel without requesting an encounter. Changing location clears the previous audience. The companion replays the chat on each turn. It reads optional scene comments from the narrator. If the model misses a departure or a move, use the controls to correct the scene. The actual prose still depends on your model.

## Using the kit elsewhere

1. Import the PNG. It contains the book. The JSON character file is an alternative for clients that take JSON and lacks the portrait.
2. Link **STOP TRYING TO FUCK MY GUARD!!! ｜ Lucy** once. If it is missing, use Import Card Lore or import the separate World Info JSON. Avoid enabling the same book globally as well.
3. For local scene control, copy the included **lucy-court** folder into your Loreweaver user extensions folder and reload. The four files belong together. Only the marked solo card activates the controls. The companion makes no network requests. Without it, use MODE= commands and let the model interpret the book.

The kit is a local adaptation of the card by footsOrFeets. See [Sources](Sources.md) for recovered and reconstructed material. The original interactive preview and its audio are not included.
