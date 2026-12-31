"""Shows whether the newest GitHub Actions runs of some repositories have worked.

Every workflow is one entry: green if its newest run has worked, red if it has failed, and yellow while it is running. Pressing
it opens the run. It needs nothing but Python itself.
"""

import json
import os
import urllib.error
import urllib.request

REPOSITORIES = [
    "OpenActionAPI/OpenDeck",
]

COLORS = {"success": "green", "failure": "red", "timed_out": "red", "startup_failure": "red"}


def newest_runs(repository: str) -> list[dict]:
    """The newest run of each workflow."""
    request = urllib.request.Request(
        f"https://api.github.com/repos/{repository}/actions/runs?per_page=50",
        headers={"Accept": "application/vnd.github+json", "User-Agent": "deck-lists-example"},
    )
    # Without a token, GitHub answers 60 requests per hour, and only about public repositories.
    if token := os.environ.get("GITHUB_TOKEN"):
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=20) as response:
        runs = json.load(response)["workflow_runs"]

    newest: dict[int, dict] = {}
    for run in runs:
        # A run that was cancelled or skipped says nothing about the code.
        if run["conclusion"] not in ("cancelled", "skipped"):
            newest.setdefault(run["workflow_id"], run)
    return list(newest.values())


def to_entry(repository: str, run: dict) -> dict:
    title = run["name"]
    if len(REPOSITORIES) > 1:
        title = f"{repository.split('/')[1]} {title}"
    return {
        "id": f"{repository.replace('/', '-')}-{run['workflow_id']}",
        "title": title,
        "color": COLORS.get(run["conclusion"], "grey") if run["status"] == "completed" else "yellow",
        "url": run["html_url"],
    }


def main() -> None:
    items = []
    for repository in REPOSITORIES:
        try:
            items += [to_entry(repository, run) for run in newest_runs(repository)]
        except urllib.error.HTTPError as error:
            reason = "Too many" if error.code in (403, 429) else f"Error {error.code}"
            items.append({"id": repository.replace("/", "-"), "title": repository.split("/")[1], "error": reason})
        except OSError:
            # Nothing can be checked, so the last known entries stay.
            print(json.dumps({"title": "Builds", "error": "No internet"}))
            return
    print(json.dumps({"title": "Builds", "items": items}))


if __name__ == "__main__":
    main()
