// Sample data for screenshots: `tab.new {mod: "agent-prs", props: {demo: true}}` shows these
// instead of real terminals, so a preview never leaks real repositories or agent names.

const min = 60000;
const pr = (repo, number, ago) => {
  const [owner, name] = repo.split("/");
  const at = Date.now() - ago;
  return { key: `${repo}#${number}`, owner, repo: name, number, url: `https://github.com/${repo}/pull/${number}`, contexts: [], first: at, last: at };
};

const PI = { key: "pi", name: "pi", icon: "icons/pi.svg", tint: true };
const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false };
const CODEX = { key: "codex", name: "Codex", icon: "icons/codex.svg", tint: false };

export function demo() {
  const groups = [
    { address: "devbox/t12", label: "checkout · payments retry", program: CLAUDE,
      prs: [pr("acme/storefront", 4821, 0.5 * min), pr("acme/storefront", 4817, 42 * min)] },
    { address: "t7", label: "web · search filters", program: PI,
      prs: [pr("acme/web", 2290, 3 * min), pr("acme/web", 2284, 2 * 60 * min), pr("acme/design-system", 311, 5 * 60 * min)] },
    { address: "devbox/t3", label: "api · rate limits", program: CODEX,
      prs: [pr("acme/api", 978, 26 * 60 * min), pr("acme/api", 961, 3 * 24 * 60 * min)] },
  ];
  const info = {
    "acme/storefront#4821": { title: "Retry declined card payments with backoff", state: "OPEN", draft: false },
    "acme/storefront#4817": { title: "Show saved cards first at checkout", state: "OPEN", draft: true },
    "acme/web#2290": { title: "Filter search results by price range", state: "OPEN", draft: false },
    "acme/web#2284": { title: "Keep filters in the URL", state: "MERGED", draft: false },
    "acme/design-system#311": { title: "Add a range slider component", state: "MERGED", draft: false },
    "acme/api#978": { title: "Per-client rate limits for the public API", state: "OPEN", draft: false },
    "acme/api#961": { title: "Drop the v1 search endpoint", state: "CLOSED", draft: false },
  };
  return {
    store: { info },
    groups: groups.map(g => ({ address: g.address, agent: { space_name: g.label, tab_name: "1", program: g.program }, prs: g.prs })),
  };
}
