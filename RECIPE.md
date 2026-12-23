# Agent PRs

A sidebar list called PULL REQUESTS, under the agents list. It shows every GitHub pull request that a coding agent mentioned in its terminal, grouped by agent, with each PR's state, number and title. Clicking a row opens the PR on GitHub.

![Agent PRs](preview.png)

## What you see

- **Heading:** a 30 px row, 11 px medium `muted` text "PULL REQUESTS", the total count in `dim`, and a 26 px refresh button on the right. As a popup, a close button is also shown.
- **One group per terminal,** newest mention first. Each group starts with an agent row 26 px high: the program icon at 14 px, then "space · pane name or tab name" in 12 px medium `muted` text. A terminal on another machine shows the machine name in 10.5 px `dim` text.
- **PR rows,** newest mention first: a git-pull-request icon at 13 px, coloured by state (open `working`, draft `dim`, merged `ansi5`, closed `blocked`, unknown `dim`), then `#number` in 12 px `dim` text, the title in 12.5 px `foreground` text, truncated, and the time of the last mention ("now", "5m", "3h", "2d").
- **Empty list:** "Pull requests your agents mention show up here."
- **Narrower than 160 px:** only the PR icon and the count. A click opens the popup.
- **Props `{view: "none"}`:** draws nothing and still updates the shared state. Use it when another mod shows the PRs.
- **PRs GitHub can't find** (`gh` says it could not resolve them) are marked `missing` and hidden.

## How it behaves

- Click a PR row to open it in the system browser (`open`, `xdg-open` or `start`).
- Hover a PR row to replace the time with a × that removes the row. The tooltip shows `owner/repo#n · State`, the title and the link.
- Click an agent row to run `pane.focus` on that agent's pane, or `terminal.peek` if the terminal has no pane.
- The refresh button reads every agent's screen and searches the transcripts again, and asks GitHub for the state of every PR again.
- Agent status (working, blocked, done, idle) isn't shown here. A status change starts a screen read.

## Built from

- **Mod `agent-prs`:**
  - `main.js` is the view and the watchers.
  - `scan.js` finds PR links on a screen. It joins links that the terminal wrapped.
  - `history.js` finds the transcript and reads its PRs.
  - `demo.js` is sample data, shown with props `{demo: true}` in a 360×372 card, for screenshots.
  - `mod.json` sets `place: none`, a 400×520 popup overlay and a palette entry that runs `mod.open {name: "agent-prs"}`.
- **Watchers:** one per agent in `agents()`, running `exec("hc", ["wait", addr, "--output", "github.com/", "--timeout", "240", "--json"], {timeout: 270000})`. They start again in a loop. A module-level map makes sure each terminal has only one watcher, even with several copies of the mod open.
- **Screen read:** `hc read <addr> --json` gives the screen only for full-screen agents. Its `.text` goes through `findPullRequests(text, cols)`.
- **History:** this runs once per terminal, at most 3 at a time. It calls `exec("sh", ["-c", SCRIPT, …], {on: machine})` on the terminal's machine. The script:
  - looks at `*.jsonl` files in `~/.pi/agent/sessions`, `~/.claude/projects` and `~/.codex/sessions` that changed since the terminal started (`created_ms`);
  - counts phrases from the screen in each file with `grep -o -F`;
  - adds 100000 points when the file's first lines contain `"cwd":"<foreground cwd>"`;
  - then takes the PR links from lines that contain `"role":"assistant"` or `"type":"assistant"`, together with each line's `timestamp`.
- **PR info:** `gh pr view <url> --json title,state,isDraft` on this computer. Open PRs are checked again after 10 minutes, and errors are tried again after 5 minutes.
- **Storage:** everything is in `setShared("agent-prs", …)`, which Herdr saves. Terminals that are gone are pruned only once their machine's layout is `ready`.

## Watch out

- `hc read --lines N` doesn't return history for full-screen agents (`"how":"screen"`). That's why history comes from transcripts.
- Phrases go as arguments to another machine's shell. Allow only `[A-Za-z0-9,; -]`, because apostrophes broke the remote calls without any error.
- Text that appears on screen can be in several transcripts, such as todo lists or copied messages. The working-folder bonus is what tells them apart.
- `hc wait --output` is plain text, not a pattern. The help text says it's "for programs", but it works on agents too.
- Never keep a `cx`. Limit concurrent work by waiting inside each spawned task, not with a queue of closures.
- Use `if (checking()) return;` before starting watchers.

## Done when

- `herdr-app check mods/agent-prs` passes, and `npm test` passes.
- When this computer's agent prints a PR link, the PR shows in the list within a few seconds, with its title.
- A PR that an agent on a remote machine mentioned before the mod was installed shows under that agent, with a time in the past.
- Two agents in the same folder show their own PRs, not each other's.
- Clicking a row opens GitHub. Clicking an agent row focuses that agent.
