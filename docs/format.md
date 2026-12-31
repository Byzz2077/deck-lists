# What a script has to do

A list is a folder in `Documents/Deck Scripts` with a file called `deck.py` in it. The plugin runs that file, and reads the list from what it prints.

```
Deck Scripts/
    forum/
        deck.py        the file that the plugin runs
        .venv/         the project's own Python, used if it is there
        icons/         optional pictures, named after the id of an entry
```

## The list

The script prints the list as JSON, in the **last line** of its output. Everything before that is ignored, so normal messages do no harm.

```python
import json

items = [
    {"id": "gpu", "title": "GPU thread", "count": 2, "url": "https://example.com/gpu"},
    {"id": "mods", "title": "Mods & maps", "count": 0, "error": "Captcha"},
]
print(json.dumps({"version": 1, "items": items}))
```

### Fields of an entry

Only `id` and `title` are needed.

| Field   | Meaning                                                                                                                                        |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`    | A short name that never changes. Buttons and pictures use it.                                                                                  |
| `title` | The text on the button. It can be changed at any time.                                                                                         |
| `count` | A whole number, such as new posts. It is shown in the dot, and added up in the total. 0 means nothing new, and greys the button out.           |
| `text`  | A few characters that are shown in the dot instead of the number, such as `63 %`                                                               |
| `color` | Colour of the dot: `red`, `yellow`, `green`, `grey` or a code such as `#7fe0b8`. Without a number or a text, the dot is shown without content. |
| `url`   | Opened when the button is pressed. It has to start with `http://` or `https://`.                                                               |
| `image` | A picture: a web address, or a file in the folder of the script                                                                                |
| `error` | A short reason why this entry could not be checked. It is shown as a warning.                                                                  |

### Fields of the list

| Field            | Meaning                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `items`          | The entries, in the order in which automatic buttons show them                                                           |
| `version`        | The version of this format, which is 1                                                                                   |
| `title`, `image` | Name and picture of the total. Without a title, the name of the folder is used.                                          |
| `notify_press`   | If true, the script is told when an entry is pressed                                                                     |
| `error`          | A short reason why nothing could be checked, such as `No internet`. If `items` is left out, the last known entries stay. |

Fields that the plugin does not know are ignored. If an id appears twice or a field has the wrong type, the list is refused, and the settings of the button say which entry is wrong.

## Being told about presses

If `notify_press` is true, pressing an entry runs the script again, with the id of the entry:

```
deck.py --pressed gpu
```

The script decides what that means, for example that everything in a thread has been read, and prints the list again. It should not check any websites then, so that the button changes right away.

## When something fails

- An entry with an `error` shows a warning. If a website asks whether you are human, or takes too long, that is the place to say so.
- If the script crashes, prints something else or takes longer than two minutes, all buttons of the list show a warning. The last known numbers stay. The settings of the button show what the script has written to the error output.
- The exit code does not matter as long as the list was printed.
