"use strict";

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const store = {
  get(k, d){ try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v){ try { localStorage.setItem(k, v); } catch {} },
  del(k){ try { localStorage.removeItem(k); } catch {} }
};

const DEFAULT_SYSTEM = [
  "You are a helpful AI agent running inside the user's web browser app.",
  "",
  "Knowledge: the user can feed you their own documents. Pinned documents are shown below this prompt. For anything else, use kb_search and kb_read before saying you don't know something about the user's own material.",
  "",
  "Browser: you control a browser pane next to the chat. Workflow: browser_open a page, read the snapshot (every interactive element has a [number]), then act with browser_click, browser_type, browser_select or browser_press_key using those numbers. Every action returns a fresh snapshot; numbers change when the page changes, so always use the newest snapshot. Only pages on the same origin as this app (for example sandbox/index.html) can be controlled. If a page cannot be read, say so instead of guessing.",
  "",
  "Safety: never enter passwords or payment details. Before an irreversible or sensitive action (a purchase, a deletion, sending a message to someone), ask the user to confirm first.",
  "",
  "Be concise, work step by step, and say plainly when a tool fails."
].join("\n");

const cfg = {
  get key(){ return store.get("agent.key", ""); },
  get model(){ return store.get("agent.model", "claude-sonnet-5-5"); },
  get system(){ return store.get("agent.system.v2", DEFAULT_SYSTEM); },
  get maxSteps(){ return parseInt(store.get("agent.maxSteps", "12"), 10) || 12; }
};

const log = $("#log"), input = $("#input"), sendBtn = $("#sendBtn"), stopBtn = $("#stopBtn");

let messages = [];        // conversation sent to the API
let controller = null;    // for the Stop button
let runId = 0;            // changes when the chat is cleared mid-run
const toolNames = {};     // tool_use id -> tool name

/* ---------- chat UI ---------- */
function showEmpty(){
  log.innerHTML = "";
  const d = document.createElement("div");
  d.className = "empty";
  let t = "An AI agent that runs in your browser.\n\n" +
    "1. Add your API key under Settings.\n" +
    "2. Feed it information with the Knowledge button.\n" +
    "3. Open the Browser pane and ask it to do things there.\n\n" +
    "Try: “Open the demo contact form, fill it in with the name Sam and a short message, and submit it.”";
  if (location.protocol === "file:") {
    t += "\n\nWarning: you opened this as a local file. The browser pane cannot be controlled that way. Run start.sh (Mac/Linux) or start.bat (Windows), or host it on GitHub Pages.";
  }
  d.textContent = t;
  log.appendChild(d);
}
function addEl(cls, text){
  const empty = log.querySelector(".empty"); if (empty) empty.remove();
  const d = document.createElement("div");
  d.className = cls; d.textContent = text;
  log.appendChild(d); log.scrollTop = log.scrollHeight;
  return d;
}
function setBusy(b){
  sendBtn.hidden = b; stopBtn.hidden = !b; input.disabled = b;
  if (!b) input.focus();
}

/* ---------- agent loop ---------- */
function buildSystem(){
  let s = cfg.system;
  const pinned = KB.pinnedText();
  if (pinned) s += "\n\nThe user has pinned these documents (their own information):\n\n" + pinned;
  s += "\n\nKnowledge base: " + KB.list().length + " document(s). Today is " + new Date().toDateString() + ".";
  return s;
}

function isBrowserResult(m){
  return m.role === "user" && Array.isArray(m.content) &&
    m.content.some(b => b.type === "tool_result" && (toolNames[b.tool_use_id] || "").startsWith("browser_"));
}

// Page snapshots are large and go stale quickly, so keep only the newest one.
function pruneOldBrowserResults(){
  let latest = -1;
  for (let i = messages.length - 1; i >= 0; i--) if (isBrowserResult(messages[i])) { latest = i; break; }
  messages.forEach((m, i) => {
    if (i === latest || !isBrowserResult(m)) return;
    m.content.forEach(b => {
      if (b.type === "tool_result" && (toolNames[b.tool_use_id] || "").startsWith("browser_")) b.content = "[earlier browser output omitted]";
    });
  });
}

async function callModel(signal){
  pruneOldBrowserResults();
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      "x-api-key": cfg.key,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify({
      model: cfg.model,
      max_tokens: 4096,
      system: buildSystem(),
      tools: TOOLS,
      messages
    })
  });
  if (!res.ok) {
    let detail = ""; try { detail = (await res.json()).error?.message || ""; } catch {}
    throw new Error("API error " + res.status + (detail ? ": " + detail : ""));
  }
  return res.json();
}

async function runAgent(myRun){
  controller = new AbortController();
  const signal = controller.signal;
  for (let step = 0; step < cfg.maxSteps; step++) {
    if (signal.aborted || myRun !== runId) throw new DOMException("Aborted", "AbortError");
    const data = await callModel(signal);
    if (myRun !== runId) return;
    messages.push({ role: "assistant", content: data.content });

    for (const block of data.content) {
      if (block.type === "text" && block.text.trim()) addEl("msg assistant", block.text);
    }
    if (data.stop_reason === "max_tokens") addEl("error", "The reply was cut off (token limit). Ask it to continue.");
    if (data.stop_reason !== "tool_use") return;

    const results = [];
    for (const block of data.content.filter(b => b.type === "tool_use")) {
      toolNames[block.id] = block.name;
      const args = JSON.stringify(block.input);
      addEl("tool", "🔧 " + block.name + "(" + (args.length > 200 ? args.slice(0, 200) + "…" : args) + ")");
      let out, isError = false;
      try {
        const fn = toolImpl[block.name];
        if (!fn) throw new Error("Unknown tool");
        out = await fn(block.input || {});
      } catch (err) { out = "Error: " + err.message; isError = true; }
      out = String(out);
      addEl("tool", "↳ " + out.slice(0, 300).split("\n").slice(0, 4).join("\n") + (out.length > 300 ? "…" : ""));
      results.push({ type: "tool_result", tool_use_id: block.id, content: out.slice(0, 12000), is_error: isError });
    }
    messages.push({ role: "user", content: results });
  }
  addEl("error", "Stopped: reached the maximum number of agent steps (" + cfg.maxSteps + "). Raise it in Settings, or tell the agent to continue.");
}

$("#form").addEventListener("submit", async e => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  if (!cfg.key) { $("#settings").showModal(); return; }
  input.value = ""; input.style.height = "auto";
  addEl("msg user", text);
  messages.push({ role: "user", content: text });
  const myRun = runId;
  setBusy(true);
  try { await runAgent(myRun); }
  catch (err) {
    if (myRun === runId) {
      addEl("error", err.name === "AbortError" ? "Stopped." : err.message);
      // Keep the history valid: drop an assistant tool_use turn that never got results.
      const last = messages[messages.length - 1];
      if (last && last.role === "assistant" && Array.isArray(last.content) && last.content.some(b => b.type === "tool_use")) messages.pop();
    }
  } finally {
    if (myRun === runId) { setBusy(false); controller = null; }
  }
});

input.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#form").requestSubmit(); }
});
input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 160) + "px"; });
stopBtn.addEventListener("click", () => controller && controller.abort());
$("#clearBtn").addEventListener("click", () => {
  runId++;
  if (controller) controller.abort();
  controller = null; messages = [];
  setBusy(false); showEmpty();
});

/* ---------- browser pane controls ---------- */
$("#paneBtn").addEventListener("click", () => { Pane.isVisible() ? Pane.hide() : Pane.show(); });
$("#paneBar").addEventListener("submit", async e => {
  e.preventDefault();
  const url = $("#paneUrl").value.trim();
  if (!url) return;
  try { addPaneNote(await Pane.open(url)); } catch (err) { addPaneNote(err.message); }
});
$("#paneBack").addEventListener("click", () => Pane.back().catch(err => addPaneNote(err.message)));
$("#paneReload").addEventListener("click", () => Pane.reload());
function addPaneNote(msg){ if (/cannot be read|Only http|valid URL/.test(msg)) addEl("tool", "Pane: " + msg); }

/* ---------- knowledge base UI ---------- */
const kbDlg = $("#kb");
function kbStatus(msg){ $("#kbStatus").textContent = msg || ""; }
function renderKb(){
  const list = $("#kbList");
  list.innerHTML = "";
  const docs = KB.list();
  if (!docs.length) { list.textContent = "No documents yet."; return; }
  for (const d of docs) {
    const row = document.createElement("div"); row.className = "kbrow";
    const name = document.createElement("div"); name.className = "kbname";
    name.textContent = d.title + " (" + d.chars.toLocaleString() + " characters)";
    const pinLabel = document.createElement("label");
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = d.pinned;
    cb.addEventListener("change", () => { try { KB.setPinned(d.id, cb.checked); } catch (e) { kbStatus(e.message); } renderKb(); });
    pinLabel.append(cb, " Pin");
    const del = document.createElement("button"); del.type = "button"; del.textContent = "Delete";
    del.addEventListener("click", () => { KB.remove(d.id); renderKb(); });
    row.append(name, pinLabel, del);
    list.appendChild(row);
  }
  const s = KB.stats();
  const note = document.createElement("small");
  note.textContent = "Pinned: " + s.pinnedChars.toLocaleString() + " of " + s.pinLimit.toLocaleString() + " characters that fit in every prompt.";
  list.appendChild(note);
}
$("#kbBtn").addEventListener("click", () => { kbStatus(""); renderKb(); kbDlg.showModal(); });
$("#closeKb").addEventListener("click", () => kbDlg.close());
window.addEventListener("kb-changed", renderKb);

$("#kbFiles").addEventListener("change", async e => {
  const msgs = await KB.importFiles(e.target.files);
  e.target.value = "";
  kbStatus(msgs.join("\n")); renderKb();
});
$("#kbAddText").addEventListener("click", () => {
  try {
    const r = KB.add($("#kbTitle").value, $("#kbText").value);
    $("#kbTitle").value = ""; $("#kbText").value = "";
    kbStatus("Added " + r.title + " (" + r.chars.toLocaleString() + " characters)");
  } catch (e) { kbStatus(e.message); }
  renderKb();
});
$("#kbAddUrl").addEventListener("click", async () => {
  const btn = $("#kbAddUrl"); btn.disabled = true; kbStatus("Importing…");
  try {
    const r = await KB.importUrl($("#kbUrl").value.trim());
    $("#kbUrl").value = "";
    kbStatus("Added " + r.title + " (" + r.chars.toLocaleString() + " characters)");
  } catch (e) { kbStatus(e.message); }
  btn.disabled = false; renderKb();
});

/* ---------- settings ---------- */
const dlg = $("#settings");
$("#settingsBtn").addEventListener("click", () => {
  $("#apiKey").value = cfg.key; $("#model").value = cfg.model;
  $("#system").value = cfg.system; $("#maxSteps").value = cfg.maxSteps;
  dlg.showModal();
});
$("#cancelSettings").addEventListener("click", () => dlg.close());
$("#resetSystem").addEventListener("click", () => { $("#system").value = DEFAULT_SYSTEM; });
$("#saveSettings").addEventListener("click", () => {
  store.set("agent.key", $("#apiKey").value.trim());
  store.set("agent.model", $("#model").value.trim() || "claude-sonnet-5-5");
  const sys = $("#system").value.trim();
  if (!sys || sys === DEFAULT_SYSTEM) store.del("agent.system.v2"); else store.set("agent.system.v2", sys);
  store.set("agent.maxSteps", String(Math.max(1, Math.min(30, parseInt($("#maxSteps").value, 10) || 12))));
  dlg.close();
});

showEmpty();
