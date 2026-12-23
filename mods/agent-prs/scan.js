// Pure text helpers: find GitHub pull request links in a terminal screen and say how they were mentioned.
// No herdr imports, so `node scan.test.mjs` can exercise it outside the app.

const PR = /https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/g;
// A line that ends inside a GitHub link, so the link may go on in the next row.
const OPEN_LINK = /https?:\/\/(?:www\.)?g[A-Za-z0-9_./:#?=&%-]*$/;
// Box drawing, bullets and other TUI chrome around a mention.
// Any GitHub link with its tail (/files, #discussion...), removed from the context text.
const ANY_LINK = /https?:\/\/(?:www\.)?github\.com\/\S*/g;
const CHROME = /[\u2500-\u257F\u2580-\u259F│┃║•·●○◆◇▸▹►▶›»✓✔✗✘⎿⏺]/g;

export const keyOf = (owner, repo, number) => `${owner}/${repo}#${number}`.toLowerCase();
export const urlOf = (owner, repo, number) => `https://github.com/${owner}/${repo}/pull/${number}`;

// Rows that a narrow terminal wrapped in the middle of a link are joined back,
// whether the program wrapped them itself (row is full) or the link simply runs on.
function joinWrappedLinks(lines, cols) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    while (i + 1 < lines.length) {
      const trimmed = line.replace(/\s+$/, "");
      const full = cols > 0 && line.length >= cols - 2;
      const tail = OPEN_LINK.exec(trimmed);
      const next = lines[i + 1].replace(/^\s+/, "");
      // Only continue a link, and only into a row that starts with link characters.
      // A complete link continues only when its row was full (the number may go on).
      if (!tail || !/^[A-Za-z0-9_./#?=&%-]/.test(next)) break;
      if (/\/pull\/\d+$/.test(tail[0]) && !full) break;
      line = trimmed + next;
      i++;
    }
    out.push(line);
  }
  return out;
}

// Nerd Font and Powerline glyphs (private use area) are icons, not words.
const ICONS = /[\uE000-\uF8FF]|[\u{F0000}-\u{FFFFD}]/gu;
// JSON a tool printed: keep the values, drop the punctuation.
const JSON_BITS = /"[A-Za-z_]+"\s*:\s*"?|[{}\[\]]+|"/g;
const tidy = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(ICONS, " ").replace(JSON_BITS, " ")
  .replace(CHROME, " ").replace(/\s*,\s*(?=,|$)/g, "").replace(/\s+/g, " ").trim();
const meaningful = s => s.replace(/[^\p{L}\p{N}]/gu, "").length;

// What was said about the link: its own row without the link, and the row before
// when that alone says too little ("PR:" or a bare link under a heading).
function contextAt(lines, i) {
  const own = tidy(lines[i].replace(ANY_LINK, " "))
    .replace(/^[-*+>#\d.)\s]+/, "").replace(/[\s:([<-]+$/, "").replace(/\(\s*\)|\[\s*\]|<\s*>/g, "").trim();
  const parts = own ? [own] : [];
  for (let j = i - 1; j >= Math.max(0, i - 3) && meaningful(parts.join(" ")) < 16; j--) {
    const prev = tidy(lines[j].replace(ANY_LINK, "")).replace(/^[-*+>#\s]+/, "");
    if (!prev) continue;
    parts.unshift(prev);
  }
  const text = parts.join(" — ").replace(/\s+/g, " ").trim();
  return text.length > 240 ? text.slice(0, 239) + "…" : text;
}

// Every distinct PR link on the screen, with how it was mentioned the last time it appears.
export function findPullRequests(text, cols = 0) {
  const lines = joinWrappedLinks(String(text ?? "").split("\n"), cols);
  const found = new Map();
  lines.forEach((line, i) => {
    for (const m of line.matchAll(PR)) {
      const [raw, owner, repo, number] = m;
      const key = keyOf(owner, repo, number);
      const context = contextAt(lines, i);
      found.set(key, { key, owner, repo, number: Number(number), url: urlOf(owner, repo, number), context });
    }
  });
  return [...found.values()];
}
