// The list of every site the chart checks. Everything shown is plain text.
const $ = (id) => document.getElementById(id);
const KIND = { finance: "Money", shopping: "Shopping", travel: "Travel", tech: "Tech and cloud", ai: "AI", security: "Security", privacy: "Privacy", news: "News", brand: "Big brand" };
let sites = [];
let kind = "all";

// Plain words for why a site couldn't be heard.
function why(reason) {
  const m = /^answered (\d+)$/.exec(reason || "");
  if (m) {
    const c = Number(m[1]);
    if (c === 403 || c === 401) return "it blocked our visit";
    if (c === 429) return "it said we'd visited too often";
    if (c >= 500) return "its server had an error";
    return `it answered ${c}`;
  }
  return { timeout: "it didn't answer in time", unreachable: "it didn't answer", "too-many-redirects": "it redirected in circles", "redirect-refused": "it redirected somewhere we don't follow" }[reason] || "no answer";
}

function td(text, cls) { const c = document.createElement("td"); c.textContent = text; if (cls) c.className = cls; return c; }

function render() {
  const q = $("find").value.trim().toLowerCase();
  const rows = sites
    .filter((s) => kind === "all" || s.category === kind)
    .filter((s) => !q || s.name.toLowerCase().includes(q) || s.domain.includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  const body = $("rows"); body.textContent = "";
  for (const s of rows) {
    const tr = document.createElement("tr");
    // Only the Top 40 shows a score here; this page is a list, not a ranking of the rest.
    const top = s.heard && s.rank <= 40;
    const chart = top ? `#${s.rank} in the Top 40` : s.heard ? "Checked, not in the Top 40" : s.checkedOn ? `Couldn't hear it: ${why(s.reason)}` : "Not checked yet";
    // Every site we could hear has a record: its name opens it on the dance floor.
    const name = td(s.heard ? "" : s.name);
    if (s.heard) { const a = document.createElement("a"); a.href = `./?site=${encodeURIComponent(s.domain)}`; a.textContent = s.name; a.title = `Hear ${s.domain}`; name.append(a); }
    tr.append(name, td(s.domain), td(s.country), td(KIND[s.category] || ""),
      td(chart, top || s.heard ? "" : s.checkedOn ? "away" : "wait"), td(top ? String(s.total) : "", "num"), td(s.checkedOn || ""));
    body.append(tr);
  }
  const heard = sites.filter((s) => s.heard).length;
  $("counts").textContent = `${sites.length} sites on the list, ${heard} heard so far. Showing ${rows.length}.`;
}

document.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => {
  kind = b.dataset.kind;
  document.querySelectorAll("[data-kind]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  render();
}));
$("find").addEventListener("input", render);

try {
  const res = await fetch("/api/chart");
  sites = (await res.json()).sites || [];
  render();
} catch {
  $("counts").textContent = "The list couldn't load. Try again in a minute.";
}
