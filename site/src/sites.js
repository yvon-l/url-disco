// The list of every site the chart checks. Everything shown is plain text.
const $ = (id) => document.getElementById(id);
const KIND = { company: "Big brand", ai: "AI", security: "Security" };
let sites = [];
let kind = "all";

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
    const chart = s.heard ? (s.rank <= 40 ? `#${s.rank}` : `Ranked ${s.rank}`) : s.checkedOn ? `Turned us away (${s.reason})` : "Not checked yet";
    tr.append(td(s.name), td(s.domain), td(s.country), td(KIND[s.category] || ""),
      td(chart, s.heard ? "" : s.checkedOn ? "away" : "wait"), td(s.total === null ? "" : String(s.total), "num"), td(s.checkedOn || ""));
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
