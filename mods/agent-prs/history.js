// History from before the mod saw a terminal: the agent's own transcript.
//
// pi, Claude Code and Codex keep JSONL transcripts in their home folders. Which file belongs to
// which terminal isn't recorded anywhere, so it is found by content: phrases from the terminal's
// screen are searched in transcripts written since the terminal started, and the file with the
// most hits wins. Only assistant messages are read for links, so PR lists printed by tools
// (`gh pr list`) don't count as mentions. Runs on the terminal's own machine with sh, find and grep.

import { keyOf, urlOf } from "./scan.js";

const SCRIPT = String.raw`
mins=$1; cwd=$2; shift 2
best=$(find "$HOME/.pi/agent/sessions" "$HOME/.claude/projects" "$HOME/.codex/sessions" -name '*.jsonl' -mmin "-$mins" 2>/dev/null |
  while IFS= read -r f; do
    n=$(grep -o -F "$@" "$f" 2>/dev/null | wc -l | tr -d ' ')
    [ "$n" -gt 1 ] || continue
    # A transcript started in the agent's own folder outranks any amount of shared text.
    [ -n "$cwd" ] && head -n 20 "$f" | grep -q -F "\"cwd\":\"$cwd\"" && n=$((n + 100000))
    printf '%s\t%s\n' "$n" "$f"
  done | sort -rn | head -1 | cut -f2-)
[ -n "$best" ] || exit 0
printf 'FILE\t%s\n' "$best"
grep -E '"role": ?"assistant"|"type": ?"assistant"' "$best" | grep -E 'github\.com/[^/"]+/[^/"]+/pull/[0-9]+' |
  while IFS= read -r l; do
    ts=$(printf '%s' "$l" | grep -oE '"timestamp": ?"[^"]+"' | head -1 | sed -E 's/.*"([^"]+)"$/\1/')
    printf '%s' "$l" | grep -oE 'github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[0-9]+' | sed "s|^|$ts	|"
  done
`;

// Plain runs of words from the screen: they appear verbatim in the transcript's JSON
// (no quotes or backslashes, which JSON would escape; no markdown, which the TUI renders away).
export function phrasesFrom(text, max = 10) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    // Letters, digits, spaces and a little punctuation only: the phrases travel as arguments to
    // another machine's shell, and quotes there are not safe.
    for (const m of line.matchAll(/[A-Za-z][A-Za-z0-9,; -]{29,}/g)) {
      const s = m[0].trim().slice(0, 60).trim();
      if (s.length >= 28 && s.split(/\s+/).length >= 5 && !out.includes(s)) out.push(s);
    }
  }
  // The bottom of the screen is the newest output; the very last rows are usually the input box.
  return out.slice(-max);
}

// [cmd, args] for exec: finds the transcript and prints "FILE\t<path>" then "<timestamp>\t<link>" lines.
export function historyCommand(phrases, minutes, cwd) {
  return ["sh", ["-c", SCRIPT, "sh", String(Math.max(2, Math.ceil(minutes) + 2)), cwd ?? "", ...phrases.flatMap(p => ["-e", p])]];
}

export function parseHistory(stdout) {
  let file = null;
  const found = new Map();
  for (const line of String(stdout ?? "").split("\n")) {
    if (line.startsWith("FILE\t")) { file = line.slice(5); continue; }
    const [ts, link] = line.split("\t");
    const m = /github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/.exec(link ?? "");
    if (!m) continue;
    const [, owner, repo, number] = m;
    const at = Date.parse(ts) || null;
    const key = keyOf(owner, repo, number);
    const old = found.get(key);
    found.set(key, { key, owner, repo, number: Number(number), url: urlOf(owner, repo, number), context: "",
      first: old?.first ?? at, at: at ?? old?.at ?? null });
  }
  return { file, prs: [...found.values()] };
}
