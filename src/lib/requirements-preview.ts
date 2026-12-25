// Treat all agent output as text, including embedded HTML and links.
function inline(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

export function requirementsPreview(markdown: string, runId: string): string {
  const body: string[] = [];
  const contents: string[] = [];
  let list = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const item = /^[-*+]\s+(.+)/.exec(line);
    if (list && !item) body.push("</ul>");
    if (!list && item) body.push("<ul>");
    list = !!item;
    if (!line) continue;
    const heading = /^(#{1,6})\s+(.+)/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const label = inline(heading[2]);
      const id = `section-${body.length}`;
      if (level === 2) contents.push(`<a href="#${id}">${label}</a>`);
      body.push(`<h${level} id="${id}">${label}</h${level}>`);
    } else if (item) {
      body.push(`<li>${inline(item[1])}</li>`);
    } else {
      body.push(`<p>${inline(line)}</p>`);
    }
  }
  if (list) body.push("</ul>");
  return `<!doctype html>
<html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>เอกสาร BA | My Agent Office</title>
<style>
body{margin:0;background:#f5f6f8;color:#222b37;font:16px/1.85 "Segoe UI",Tahoma,sans-serif;overflow-wrap:anywhere}
main{max-width:1100px;margin:auto;display:flex;gap:36px;padding:32px 20px}
nav{position:sticky;top:24px;align-self:start;flex:0 0 225px;max-height:90vh;overflow:auto;font-size:14px}
a{display:block;color:#40536a;text-decoration:none;padding:5px 0}
a:hover{text-decoration:underline}
article{background:white;padding:32px 5%;border-radius:14px;min-width:0;flex:1}
small{color:#785137;font-size:13px}
h1,h2,h3{line-height:1.45}
h1{font-size:29px} h2{font-size:22px;border-bottom:1px solid #ddd;padding-bottom:8px;margin-top:2em}
h3{font-size:18px;color:#245975;margin-top:1.6em}
ul{padding-left:24px}li{margin:6px 0}
@media(max-width:780px){main{display:block;padding:10px}nav{position:static;margin:12px}article{padding:20px}}
</style>
<main>
${contents.length ? `<nav><strong>สารบัญ</strong>${contents.join("")}</nav>` : ""}
<article><small>BA · requirements.md · ${inline(runId)}</small>${body.join("\n")}</article>
</main></html>`;
}
