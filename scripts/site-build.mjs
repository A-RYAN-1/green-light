// Builds site/index.html from docs/demo.md so evidence links open on a public, non-GitHub page.
// Heading ids follow GitHub's rule (lowercase, spaces to dashes) so existing "#pr-mobl-58" anchors keep working.
import { readFileSync, writeFileSync } from "node:fs";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-");

const lines = readFileSync("docs/demo.md", "utf8").split(/\r?\n/);
const out = [];
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  const h = /^(#{1,3}) (.+)$/.exec(l);
  if (h) { out.push(`<h${h[1].length} id="${slug(h[2])}">${inline(h[2])}</h${h[1].length}>`); continue; }
  if (l.startsWith("|")) {
    const rows = [];
    while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
    i--;
    const cells = (r) => r.slice(1, -1).split("|").map((c) => c.trim());
    const [head, , ...body] = rows;
    out.push("<table><thead><tr>" + cells(head).map((c) => `<th>${inline(c)}</th>`).join("") + "</tr></thead><tbody>" +
      body.map((r) => "<tr>" + cells(r).map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>").join("") + "</tbody></table>");
    continue;
  }
  if (l.trim()) {
    const para = [l];
    while (i + 1 < lines.length && lines[i + 1].trim() && !/^(#|\|)/.test(lines[i + 1])) para.push(lines[++i]);
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
}
const css = `body{font:16px/1.55 system-ui,sans-serif;max-width:56rem;margin:2rem auto;padding:0 1rem;color:#1b1f23;background:#fff}
h2{margin-top:2rem}table{border-collapse:collapse;width:100%;font-size:.9rem;display:block;overflow-x:auto}
th,td{border:1px solid #d0d7de;padding:.35rem .6rem;text-align:left}code{background:#eef1f4;padding:0 .25rem;border-radius:3px}
:target{background:#fff8c5}@media(prefers-color-scheme:dark){body{background:#0f1419;color:#e6edf3}th,td{border-color:#30363d}code{background:#1c2229}:target{background:#3b3300}}`;
writeFileSync("site/index.html", `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Green Light demo evidence</title><style>${css}</style></head><body>${out.join("\n")}</body></html>\n`);
