"use strict";
/* Knowledge base: documents the user feeds to the agent.
   Stored in this browser's localStorage, never uploaded anywhere except as part
   of the prompts the agent sends to the Anthropic API when it reads them. */
const KB = (() => {
  const KEY = "agent.kb";
  const PIN_LIMIT = 20000;   // max characters of pinned documents placed in every prompt
  const MAX_DOC = 200000;    // max characters kept per document
  const AUTO_PIN = 3000;     // small documents are pinned automatically

  let docs = load();

  function load(){
    try { const v = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(v) ? v : []; }
    catch { return []; }
  }
  function save(){
    try { localStorage.setItem(KEY, JSON.stringify(docs)); }
    catch { throw new Error("Browser storage is full. Delete some documents and try again."); }
  }
  function uid(){ return Math.random().toString(36).slice(2, 10); }

  function list(){
    return docs.map(d => ({ id: d.id, title: d.title, chars: d.text.length, pinned: !!d.pinned }));
  }

  function add(title, text, pinned){
    title = String(title || "").trim() || "Untitled";
    text = String(text || "").replace(/\r\n/g, "\n").trim();
    if (!text) throw new Error("The document is empty.");
    let truncated = false;
    if (text.length > MAX_DOC) { text = text.slice(0, MAX_DOC); truncated = true; }
    const existing = docs.find(d => d.title.toLowerCase() === title.toLowerCase());
    const doc = {
      id: existing ? existing.id : uid(),
      title,
      text,
      pinned: pinned === undefined ? (existing ? existing.pinned : text.length <= AUTO_PIN) : !!pinned
    };
    const before = docs;
    docs = existing ? docs.map(d => d === existing ? doc : d) : docs.concat([doc]);
    try { save(); } catch (e) { docs = before; throw e; }
    return { id: doc.id, title, chars: text.length, truncated, replaced: !!existing, pinned: doc.pinned };
  }

  function remove(id){ docs = docs.filter(d => d.id !== id); save(); }
  function setPinned(id, pinned){ docs = docs.map(d => d.id === id ? { ...d, pinned: !!pinned } : d); save(); }

  function find(ref){
    const r = String(ref || "").trim().toLowerCase();
    if (!r) return undefined;
    return docs.find(d => d.id === r) ||
           docs.find(d => d.title.toLowerCase() === r) ||
           docs.find(d => d.title.toLowerCase().includes(r));
  }

  function read(ref, offset, length){
    const d = find(ref);
    if (!d) throw new Error("No document matches '" + ref + "'. Use kb_list to see the titles.");
    offset = Math.max(0, parseInt(offset, 10) || 0);
    length = Math.min(20000, Math.max(1, parseInt(length, 10) || 6000));
    const part = d.text.slice(offset, offset + length);
    const end = offset + part.length;
    return "Document '" + d.title + "', characters " + offset + "-" + end + " of " + d.text.length +
      (end < d.text.length ? " (continue with offset=" + end + ")" : "") + ":\n" + part;
  }

  function terms(q){
    return Array.from(new Set(String(q).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(t => t.length > 1)));
  }

  function search(query, limit){
    const ts = terms(query);
    if (!ts.length) throw new Error("Give at least one search word.");
    limit = Math.min(10, Math.max(1, parseInt(limit, 10) || 5));
    const phrase = String(query).toLowerCase().trim();
    const hits = [];
    for (const d of docs) {
      const lower = d.text.toLowerCase();
      const titleLower = d.title.toLowerCase();
      for (let start = 0; start < lower.length; start += 500) {
        const chunk = lower.slice(start, start + 700);
        let score = 0;
        for (const t of ts) {
          let i = 0, n = 0;
          while (n < 5 && (i = chunk.indexOf(t, i)) !== -1) { n++; i += t.length; }
          score += n;
        }
        if (score > 0) {
          for (const t of ts) if (titleLower.includes(t)) score += 0.5;
          if (phrase.length > 3 && chunk.includes(phrase)) score += 5;
          hits.push({ d, start, score });
        }
      }
    }
    hits.sort((a, b) => b.score - a.score);
    const picked = [];
    for (const h of hits) {
      if (picked.some(p => p.d === h.d && Math.abs(p.start - h.start) < 700)) continue;
      picked.push(h);
      if (picked.length >= limit) break;
    }
    if (!picked.length) return "No matches. Try other words, or use kb_list and kb_read.";
    return picked.map(h =>
      "[" + h.d.title + "] (id " + h.d.id + ", characters " + h.start + "-" + Math.min(h.d.text.length, h.start + 700) + ")\n" +
      h.d.text.slice(h.start, h.start + 700).trim()
    ).join("\n\n---\n\n");
  }

  function pinnedText(){
    let out = "", used = 0;
    for (const d of docs.filter(x => x.pinned)) {
      const block = "### " + d.title + "\n" + d.text + "\n\n";
      if (used + block.length > PIN_LIMIT) {
        const room = PIN_LIMIT - used;
        if (room > 200) out += block.slice(0, room) + "\n[truncated, use kb_read for the rest]\n\n";
        else out += "### " + d.title + " (not shown, pinned limit reached; use kb_read)\n\n";
        used = PIN_LIMIT;
        continue;
      }
      out += block; used += block.length;
    }
    return out.trim();
  }

  function stats(){
    const pinnedChars = docs.filter(d => d.pinned).reduce((n, d) => n + d.text.length, 0);
    return { count: docs.length, pinnedChars, pinLimit: PIN_LIMIT };
  }

  function htmlToText(html){
    const parsed = new DOMParser().parseFromString(html, "text/html");
    parsed.querySelectorAll("script,style,noscript,template").forEach(n => n.remove());
    parsed.body.querySelectorAll("p,div,li,h1,h2,h3,h4,h5,h6,tr,br,section,article").forEach(n => n.append("\n"));
    return (parsed.body.textContent || "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  }

  async function importFiles(files){
    const msgs = [];
    for (const f of Array.from(files)) {
      try {
        let text = await f.text();
        if (text.includes("\u0000")) throw new Error("looks like a binary file (PDF, Word and images are not supported; export it as text first)");
        if (/\.html?$/i.test(f.name)) text = htmlToText(text);
        const r = add(f.name, text);
        msgs.push("Added " + r.title + " (" + r.chars.toLocaleString() + " characters)" + (r.truncated ? ", truncated" : ""));
      } catch (e) { msgs.push("Skipped " + f.name + ": " + e.message); }
    }
    return msgs;
  }

  async function importUrl(url){
    let u;
    try { u = new URL(url); } catch { throw new Error("That is not a valid URL."); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("Only http(s) URLs are supported.");
    let res;
    try { res = await fetch(u.href); }
    catch { throw new Error("Could not fetch the page, most likely blocked by the site's CORS policy. Save the page as a file and upload it instead."); }
    if (!res.ok) throw new Error("The site answered HTTP " + res.status + ".");
    let text = await res.text();
    if (/html/i.test(res.headers.get("content-type") || "")) text = htmlToText(text);
    return add(u.hostname + u.pathname, text);
  }

  return { list, add, remove, setPinned, read, search, pinnedText, stats, htmlToText, importFiles, importUrl };
})();
