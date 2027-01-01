# Deck Lists

A plugin for [OpenDeck](https://github.com/OpenActionAPI/OpenDeck) that shows lists from your own scripts on buttons.

A small Python script finds something out, such as which forum threads have new posts, whether your servers are up or whether a build has failed. It prints the result as a list, and the plugin puts it on your deck: names, numbers, pictures, colours and links. The plugin knows nothing about forums or servers, so any script works.

- **Buttons fill themselves.** An automatic button shows the next entry of the list, also across several pages, in the order that they have in OpenDeck. New entries appear by themselves.
- **One run for all buttons.** The plugin runs the script once and shares the result, on a timer or only by hand. It does so on every page, not only while the buttons are visible.
- **Problems are never hidden.** A failed check shows a warning with a reason, and the last known number stays.
- **Everything can be changed.** Titles, pictures, and the size, colour and position of the dot, for all buttons or for a single one.

## Getting started

1. Download `com.byzz2077.deck-lists.streamDeckPlugin` from the [releases](https://github.com/Byzz2077/deck-lists/releases), and install it in OpenDeck with "Install from file". It needs [Node.js](https://nodejs.org) 20 or newer, and Python for the scripts.
2. Create the folder `Deck Scripts` in your documents, and copy one of the [examples](examples) into it, such as `examples/minimal`.
3. Drag "Show" onto a key, choose the list, and press the key.

A new list only runs by hand until you choose a time in the settings of one of its buttons.

> [!WARNING]
> The plugin runs the scripts in that folder with your permissions. Only put scripts there that you trust.

## Writing a script

[What a script has to do](docs/format.md) describes the format. This is all it takes:

```python
import json

print(json.dumps({"items": [{"id": "hello", "title": "Hello", "count": 1}]}))
```

## Buttons

| Button          | Shows                                                             | When pressed                                             |
| --------------- | ----------------------------------------------------------------- | -------------------------------------------------------- |
| Show, automatic | The next entry that no other button shows by name                 | Opens the link, and tells the script if it wants to know |
| Show, one entry | Always the same entry                                             | The same                                                 |
| Show, total     | All numbers added up, or the worst colour if there are no numbers | Opens a page that you choose, or updates the list        |
| Update          | Whether the script is running                                     | Runs the script of one list, or of all                   |

You can change pictures in the settings of the plugin or with OpenDeck's own editor. The dot is drawn on top of both, but only by versions of OpenDeck that support overlays. Others show pictures from their own editor without it.

## Development

```
npm install
npm test          # after npm run build
npm run check
npm run build -- --package
```

The plugin is in `src/plugin`, its settings page in `src/settings`, and what both share in `src/shared`.

## License

[GPL-3.0-or-later](LICENSE)
