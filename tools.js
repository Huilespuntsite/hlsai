"use strict";
/* Everything the agent can do. To add a tool: add a definition to TOOLS and a
   function with the same name to toolImpl. */

const TOOLS = [
  {
    name: "get_current_time",
    description: "Get the current date and time in the user's browser, including time zone.",
    input_schema: { type: "object", properties: {} }
  },
  {
    name: "calculator",
    description: "Evaluate an arithmetic expression exactly. Supports + - * / % ^ ( ) and the functions sqrt, abs, round, floor, ceil, sin, cos, tan, log, ln, exp, min, max, and constants pi, e.",
    input_schema: {
      type: "object",
      properties: { expression: { type: "string", description: "For example '(12.5 * 4) / 3 + sqrt(16)'" } },
      required: ["expression"]
    }
  },
  {
    name: "fetch_url",
    description: "Fetch a web page or JSON from a URL and return its text (truncated). Only works for sites that allow cross-origin requests (CORS); many do not.",
    input_schema: {
      type: "object",
      properties: { url: { type: "string", description: "Full https:// URL" } },
      required: ["url"]
    }
  },
  {
    name: "save_note",
    description: "Save a short note to the user's notebook in this browser. Overwrites a note with the same title.",
    input_schema: {
      type: "object",
      properties: { title: { type: "string" }, content: { type: "string" } },
      required: ["title", "content"]
    }
  },
  {
    name: "list_notes",
    description: "List all notes saved in the notebook (title and content).",
    input_schema: { type: "object", properties: {} }
  },

  /* ----- knowledge base ----- */
  {
    name: "kb_list",
    description: "List the documents the user has added to the knowledge base (title, size, whether pinned).",
    input_schema: { type: "object", properties: {} }
  },
  {
    name: "kb_search",
    description: "Search the knowledge base for passages matching some words. Use this before saying you don't know something about the user's own material.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search words" },
        limit: { type: "integer", description: "Max passages to return (default 5, max 10)" }
      },
      required: ["query"]
    }
  },
  {
    name: "kb_read",
    description: "Read a knowledge base document by title or id. Long documents are returned in parts; use offset to continue.",
    input_schema: {
      type: "object",
      properties: {
        document: { type: "string", description: "Document title or id" },
        offset: { type: "integer", description: "Start character (default 0)" },
        length: { type: "integer", description: "Characters to return (default 6000, max 20000)" }
      },
      required: ["document"]
    }
  },
  {
    name: "kb_add",
    description: "Add or replace a document in the knowledge base, for example to remember something the user told you or a summary you wrote.",
    input_schema: {
      type: "object",
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        pinned: { type: "boolean", description: "Always include in the prompt (default: only for short documents)" }
      },
      required: ["title", "content"]
    }
  },

  /* ----- browser pane ----- */
  {
    name: "browser_open",
    description: "Open a page in the browser pane next to the chat and return a snapshot of it. Use a relative path like 'sandbox/index.html' for pages hosted with this app. Only pages on the same origin as this app can be read and controlled; other websites usually refuse to be embedded.",
    input_schema: {
      type: "object",
      properties: { url: { type: "string", description: "Relative path or full URL" } },
      required: ["url"]
    }
  },
  {
    name: "browser_snapshot",
    description: "Read the page currently in the browser pane: its interactive elements (each with a [number]) and its visible text. Call this to look at the page before clicking.",
    input_schema: {
      type: "object",
      properties: { text_chars: { type: "integer", description: "How much page text to include (default 3000, max 12000)" } }
    }
  },
  {
    name: "browser_click",
    description: "Click an element in the browser pane. Works for links, buttons, checkboxes, radio buttons and anything clickable. Returns a fresh snapshot.",
    input_schema: {
      type: "object",
      properties: { target: { type: "string", description: "The element number from the latest snapshot, or a CSS selector" } },
      required: ["target"]
    }
  },
  {
    name: "browser_type",
    description: "Type text into a text field, text area or editable element in the browser pane (replaces the current value). Set submit to press Enter afterwards. Returns a fresh snapshot.",
    input_schema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Element number from the latest snapshot, or a CSS selector" },
        text: { type: "string" },
        submit: { type: "boolean", description: "Press Enter after typing" }
      },
      required: ["target", "text"]
    }
  },
  {
    name: "browser_select",
    description: "Choose an option in a dropdown (select) element by its visible text or value. Returns a fresh snapshot.",
    input_schema: {
      type: "object",
      properties: {
        target: { type: "string", description: "Element number from the latest snapshot, or a CSS selector" },
        value: { type: "string", description: "Option text or value" }
      },
      required: ["target", "value"]
    }
  },
  {
    name: "browser_press_key",
    description: "Press a key (for example Enter, Escape, Tab, ArrowDown) on an element, or on the focused element if no target is given. Returns a fresh snapshot.",
    input_schema: {
      type: "object",
      properties: {
        key: { type: "string" },
        target: { type: "string", description: "Optional element number or CSS selector" }
      },
      required: ["key"]
    }
  },
  {
    name: "browser_scroll",
    description: "Scroll the page in the browser pane. Returns a fresh snapshot.",
    input_schema: {
      type: "object",
      properties: { direction: { type: "string", enum: ["up", "down", "top", "bottom"] } },
      required: ["direction"]
    }
  },
  {
    name: "browser_back",
    description: "Go back one page in the browser pane. Returns a fresh snapshot.",
    input_schema: { type: "object", properties: {} }
  },
  {
    name: "browser_wait",
    description: "Wait for a moment (up to 5 seconds), then return a fresh snapshot. Use when a page is still loading or updating.",
    input_schema: {
      type: "object",
      properties: { ms: { type: "integer", description: "Milliseconds to wait (default 1000, max 5000)" } }
    }
  }
];

/* ---------- helpers ---------- */
function loadNotes(){ try { return JSON.parse(localStorage.getItem("agent.notes") || "{}"); } catch { return {}; } }

function safeMath(expr){
  let s = String(expr).toLowerCase().replace(/\^/g, "**").replace(/\bln\b/g, "log");
  const names = ["sqrt", "abs", "round", "floor", "ceil", "sin", "cos", "tan", "log", "exp", "min", "max", "pi", "e"];
  // Only digits, operators, parentheses, commas, dots, whitespace and whitelisted names may remain.
  const stripped = s.replace(new RegExp("\\b(" + names.join("|") + ")\\b", "g"), "");
  if (!/^[0-9+\-*/%().,\s]*$/.test(stripped)) throw new Error("Unsupported characters in expression");
  s = s.replace(/\b(sqrt|abs|round|floor|ceil|sin|cos|tan|log|exp|min|max)\b/g, "Math.$1")
       .replace(/\bpi\b/g, "Math.PI").replace(/\be\b/g, "Math.E");
  const result = Function('"use strict"; return (' + s + ")")();
  if (typeof result !== "number" || !isFinite(result)) throw new Error("Result is not a finite number");
  return result;
}

// After a browser action, hand the model a fresh look at the page.
async function withSnapshot(message, textChars){
  try { return message + "\n\n" + Pane.snapshot(textChars || 1800); }
  catch (e) { return message + "\n\n" + e.message; }
}

/* ---------- implementations ---------- */
const toolImpl = {
  async get_current_time(){
    const d = new Date();
    return d.toString() + " (ISO: " + d.toISOString() + ", zone: " + Intl.DateTimeFormat().resolvedOptions().timeZone + ")";
  },
  async calculator({ expression }){ return String(safeMath(expression)); },
  async fetch_url({ url }){
    let u;
    try { u = new URL(url); } catch { throw new Error("Invalid URL"); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("Only http(s) URLs are allowed");
    let res;
    try { res = await fetch(u.href); }
    catch { throw new Error("Request failed, most likely blocked by the site's CORS policy"); }
    let text = await res.text();
    if ((res.headers.get("content-type") || "").includes("html")) text = KB.htmlToText(text);
    return "HTTP " + res.status + "\n" + text.slice(0, 8000) + (text.length > 8000 ? "\n…[truncated]" : "");
  },
  async save_note({ title, content }){
    const notes = loadNotes(); notes[title] = content;
    try { localStorage.setItem("agent.notes", JSON.stringify(notes)); }
    catch { throw new Error("Browser storage is full"); }
    return "Saved note '" + title + "'.";
  },
  async list_notes(){
    const notes = loadNotes(); const keys = Object.keys(notes);
    return keys.length ? keys.map(k => "# " + k + "\n" + notes[k]).join("\n\n") : "No notes saved yet.";
  },

  async kb_list(){
    const docs = KB.list();
    if (!docs.length) return "The knowledge base is empty.";
    return docs.map(d => "- " + d.title + " (" + d.chars + " characters" + (d.pinned ? ", pinned" : "") + ", id " + d.id + ")").join("\n");
  },
  async kb_search({ query, limit }){ return KB.search(query, limit); },
  async kb_read({ document, offset, length }){ return KB.read(document, offset, length); },
  async kb_add({ title, content, pinned }){
    const r = KB.add(title, content, pinned);
    window.dispatchEvent(new Event("kb-changed"));
    return (r.replaced ? "Updated" : "Added") + " '" + r.title + "' (" + r.chars + " characters" + (r.pinned ? ", pinned" : "") + ").";
  },

  async browser_open({ url }){
    const note = await Pane.open(url);
    return withSnapshot(note, 3000);
  },
  async browser_snapshot({ text_chars }){
    Pane.show();
    return Pane.snapshot(text_chars);
  },
  async browser_click({ target }){
    await Pane.click(target);
    return withSnapshot("Clicked " + target + ".");
  },
  async browser_type({ target, text, submit }){
    await Pane.type(target, text, submit);
    return withSnapshot("Typed into " + target + (submit ? " and pressed Enter." : "."));
  },
  async browser_select({ target, value }){
    await Pane.select(target, value);
    return withSnapshot("Selected '" + value + "' in " + target + ".");
  },
  async browser_press_key({ key, target }){
    await Pane.press(key, target);
    return withSnapshot("Pressed " + key + ".");
  },
  async browser_scroll({ direction }){
    await Pane.scroll(direction);
    return withSnapshot("Scrolled " + direction + ".");
  },
  async browser_back(){
    await Pane.back();
    return withSnapshot("Went back.");
  },
  async browser_wait({ ms }){
    await Pane.wait(ms);
    return withSnapshot("Waited.");
  }
};
