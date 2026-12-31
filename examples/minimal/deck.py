"""The smallest possible list, to try things out."""

import json

items = [
    {"id": "first", "title": "First entry", "count": 3, "url": "https://example.com/"},
    {"id": "second", "title": "Second entry", "color": "green"},
    {"id": "third", "title": "Third entry", "text": "63 %"},
]

print(json.dumps({"items": items}))
