# Agent PRs: a Herdr mod

![Agent PRs](preview.png)

A **Pull Requests** list for the [Herdr](https://herdr.dev) desktop app. It shows every GitHub pull request your coding agents mention, grouped by agent. Each row shows the PR's state, number and title. Click a row to open the PR on GitHub.

- **Any agent.** It reads what the terminal shows, so it works with pi, Claude Code, Codex and any other agent.
- **Other machines.** Agents in spaces on remote machines (`hc machine`) work the same way.
- **New mentions arrive by push, not polling.** For each agent, `hc wait <t> --output github.com/` waits until the terminal prints a GitHub link. Then the mod reads the screen. A change in an agent's status also starts a read.
- **Full history.** For pi, Claude Code and Codex, the mod finds the transcript the agent is writing, by matching phrases from the screen. It loads the PRs that the agent mentioned before the mod was running. Only the agent's own messages count, so links printed by tools (`gh pr list`) are left out.
- **Titles and states come from `gh`.** Open PRs are green, drafts are grey, merged PRs are purple and closed PRs are red.

## Install

You need: Herdr (the desktop app, with `herdr-app` and `hc` on PATH), and the [`gh`](https://cli.github.com) CLI logged in on this computer.

```sh
git clone https://github.com/sviataslau/herdr-agent-prs
cp -R herdr-agent-prs/mods/agent-prs ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/agent-prs
```

To open it as a popup, open the command palette and choose **Agent PRs: pull requests agents mentioned**. This works in any layout.

To keep it in the sidebar, add a block under the agents list in a personal layout (`~/.config/herdr-app/layouts/<name>.json`):

```json
{ "id": "agent-prs", "type": "block", "size": { "weight": 0.6 }, "min": 80, "content": { "mod": "agent-prs" } }
```

Herdr's shipped layouts are read-only. To use one, copy it first: `herdr-app do layout.clone '{"name":"main","as":"my-main"}'`.

## For other mods

The data is in shared state, so another mod can show it, for example as rows under each agent in your own sidebar:

```js
shared("agent-prs") // { v: 2, terminals: { [address]: { prs: { [key]: { url, owner, repo, number, first, last } } } },
                    //   info: { [key]: { title, state, draft, missing, at } } }
```

Skip PRs whose `info[key].missing` is true. These are links GitHub doesn't know about, such as examples or made-up links.

If another mod shows the PRs, you can hide this mod's own list with `"view": "none"`. The mod still finds PRs and writes them to shared state, but draws nothing. It still needs a block somewhere in the layout: Herdr starts a mod only when its block is shown, so a block marked `"hidden": true` would never run. An empty strip works well, such as a bottom margin:

```json
{ "id": "work-bottom", "type": "row", "size": { "px": 8 },
  "children": [ { "id": "agent-prs", "type": "block", "content": { "mod": "agent-prs", "props": { "view": "none" } } } ] }
```

## Develop

```sh
npm test   # the screen parser and the transcript search, no Herdr needed
```

To show sample data instead of real terminals (for screenshots):

```sh
herdr-app do tab.new --name demo --mod agent-prs --props '{"demo":true}'
```

## Limits

- Only full `github.com/<owner>/<repo>/pull/<n>` links are detected. Short refs like `owner/repo#123` are not.
- History needs some text on the agent's screen to match its transcript. An empty screen gets history after the agent prints something, or when you press refresh.
- If one terminal ran several sessions in a row, only the current session's history is loaded.
