// Small, safe markdown → HTML for the report pages. Everything is escaped first,
// so stored text can never inject markup. Supports what the reports use:
// #/##/### headings, - and 1. lists, | tables |, > quotes, ---, **bold**,
// *italic*, `code`, [text](url) and bare http(s) links.

export function escapeHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function inline(raw: string): string {
  let s = escapeHtml(raw)
  const links: string[] = []
  const keep = (html: string) => {
    links.push(html)
    return `\u0000${links.length - 1}\u0000`
  }
  s = s.replace(/`([^`]+)`/g, (_m, c) => keep(`<code>${c}</code>`))
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, t, u) =>
    keep(`<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`),
  )
  s = s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, (u) =>
    keep(`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`),
  )
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  s = s.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
  return s.replace(/\u0000(\d+)\u0000/g, (_m, i) => links[Number(i)])
}

// Only same-site paths or https URLs may be used as media/links in an ad card.
const safeUrl = (u: string) => (/^(\/[\w\-./]+|https:\/\/[^\s"<>]+)$/.test(u || "") ? u : "")

function adCard(h: Record<string, string>, text: string): string {
  const media = safeUrl(h.media)
  const link = safeUrl(h.link)
  const page = h.page || "Trang"
  const mediaHtml = media
    ? `<div class="ad-media${h.video ? " ad-video" : ""}"><img src="${escapeHtml(media)}" alt="" loading="lazy"></div>`
    : ""
  return (
    `<div class="ad">` +
    (h.meta ? `<div class="ad-meta">${inline(h.meta)}</div>` : "") +
    `<div class="ad-head"><span class="ad-av">${escapeHtml(page.trim().charAt(0))}</span><div><b>${escapeHtml(page)}</b><small>Được tài trợ · 🌐</small></div></div>` +
    `<div class="ad-text">${text.split("\n").map(inline).join("<br>")}</div>` +
    mediaHtml +
    `<div class="ad-foot"><div><small>MESSENGER</small><b>${inline(h.headline || "")}</b></div><span class="ad-cta">${escapeHtml(h.cta || "Gửi tin nhắn")}</span></div>` +
    (link ? `<a class="ad-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Xem bản xem trước trên Facebook ↗</a>` : "") +
    `</div>`
  )
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim())
}

export function mdToHtml(md: string): string {
  const lines = String(md ?? "").replace(/\r\n/g, "\n").split("\n")
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const t = line.trim()
    if (!t) { i++; continue }

    // Facebook-style ad card:
    // :::ad
    // page: …  meta: …  media: /path.jpg|https://…  video: 1  headline: …  cta: …  link: https://…
    // ---
    // primary text (plain lines, kept as typed)
    // :::
    if (t === ":::ad") {
      const head: Record<string, string> = {}
      const text: string[] = []
      let inText = false
      i++
      while (i < lines.length && lines[i].trim() !== ":::") {
        const l = lines[i]
        if (!inText && l.trim() === "---") inText = true
        else if (inText) text.push(l)
        else {
          const m = l.trim().match(/^(\w+):\s*(.*)$/)
          if (m) head[m[1]] = m[2]
        }
        i++
      }
      i++
      out.push(adCard(head, text.join("\n").trim()))
      continue
    }

    const h = t.match(/^(#{1,4})\s+(.*)$/)
    if (h) {
      const level = Math.min(h[1].length + 2, 6)
      out.push(`<h${level}>${inline(h[2])}</h${level}>`)
      i++; continue
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) { out.push("<hr>"); i++; continue }

    if (t.startsWith("|")) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const r = splitRow(lines[i])
        if (!r.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(r)
        i++
      }
      const [head, ...body] = rows
      out.push(
        `<div class="tbl"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>` +
          body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("") +
          `</tbody></table></div>`,
      )
      continue
    }

    if (/^[-*]\s+/.test(t) || /^\d+[.)]\s+/.test(t)) {
      const ordered = /^\d+[.)]\s+/.test(t)
      const items: string[] = []
      while (i < lines.length) {
        const l = lines[i].trim()
        const m = ordered ? l.match(/^\d+[.)]\s+(.*)$/) : l.match(/^[-*]\s+(.*)$/)
        if (m) { items.push(m[1]); i++; continue }
        // Indented continuation / sub-bullet stays inside the previous item.
        if (l && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1] += "<br>" + l.replace(/^[-*]\s+/, "• ")
          i++; continue
        }
        break
      }
      const tag = ordered ? "ol" : "ul"
      out.push(`<${tag}>${items.map((it) => `<li>${it.includes("<br>") ? it.split("<br>").map(inline).join("<br>") : inline(it)}</li>`).join("")}</${tag}>`)
      continue
    }

    if (t.startsWith(">")) {
      const q: string[] = []
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        q.push(lines[i].trim().replace(/^>\s?/, ""))
        i++
      }
      out.push(`<blockquote>${q.map(inline).join("<br>")}</blockquote>`)
      continue
    }

    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\||[-*]\s|\d+[.)]\s|>|-{3,}$|:::)/.test(lines[i].trim())) {
      para.push(lines[i].trim())
      i++
    }
    out.push(`<p>${para.map(inline).join("<br>")}</p>`)
  }
  return out.join("\n")
}
