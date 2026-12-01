"use strict";
/* Browser pane: an iframe next to the chat that the agent can open pages in,
   read, click, type into, scroll and navigate.

   Browsers only let a page script into an iframe when both share an origin, so
   the pane can control pages served from the same site as this app (the demo
   pages in sandbox/ and anything else you put in this folder). Other websites
   refuse to be embedded or cannot be scripted from here. */
const Pane = (() => {
  const frame = document.getElementById("pane");
  const main = document.getElementById("main");
  const urlInput = document.getElementById("paneUrl");
  const DEFAULT_PAGE = "sandbox/index.html";

  main.classList.add("nopane");
  frame.addEventListener("load", () => {
    try { urlInput.value = frame.contentWindow.location.href; } catch {}
  });

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function reveal(){ main.classList.remove("nopane"); }
  function hide(){ main.classList.add("nopane"); }
  function isVisible(){ return !main.classList.contains("nopane"); }
  function show(){
    reveal();
    if (!frame.getAttribute("src")) { frame.src = DEFAULT_PAGE; urlInput.value = DEFAULT_PAGE; }
  }

  function doc(){
    let d = null;
    try { d = frame.contentDocument; } catch {}
    if (!d || !d.body || !frame.getAttribute("src")) {
      throw new Error("No readable page in the pane. Open a same-origin page with browser_open first (for example sandbox/index.html). Pages from other websites cannot be read or controlled.");
    }
    return d;
  }

  function load(url){
    return new Promise(resolve => {
      reveal();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true; clearTimeout(timer); frame.removeEventListener("load", finish); resolve();
      };
      const timer = setTimeout(finish, 8000);
      frame.addEventListener("load", finish);
      frame.src = url;
    });
  }

  // Wait until a click, key press or navigation has finished doing its work.
  function settle(){
    return new Promise(resolve => {
      let finished = false;
      const finish = () => { if (finished) return; finished = true; frame.removeEventListener("load", onLoad); resolve(); };
      const onLoad = () => setTimeout(finish, 150);
      frame.addEventListener("load", onLoad);
      setTimeout(() => {
        let loading = false;
        try { loading = frame.contentDocument.readyState !== "complete"; } catch {}
        if (!loading) finish();
      }, 400);
      setTimeout(finish, 6000);
    });
  }

  async function open(url){
    let u;
    try { u = new URL(url, location.href); } catch { throw new Error("That is not a valid URL."); }
    if (!/^(https?|file):$/.test(u.protocol)) throw new Error("Only http(s) pages can be opened.");
    urlInput.value = url;
    await load(u.href);
    await sleep(150);
    try { const d = doc(); return "Opened " + d.location.href; }
    catch { return "The page loaded but cannot be read or controlled: it is on another origin or does not allow embedding. Only same-origin pages work in the pane."; }
  }

  /* ----- reading the page ----- */
  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,' +
    '[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[onclick],[contenteditable=""],[contenteditable="true"]';

  function visible(el){
    const w = el.ownerDocument.defaultView;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const s = w.getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none";
  }

  function refOf(el){
    let r = el.getAttribute("data-agent-ref");
    if (!r) {
      const d = el.ownerDocument;
      d.__agentRefs = (d.__agentRefs || 0) + 1;
      r = String(d.__agentRefs);
      el.setAttribute("data-agent-ref", r);
    }
    return r;
  }

  function describe(el, ref){
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    let name = el.getAttribute("aria-label") || (el.labels && el.labels[0] ? el.labels[0].innerText : "") || "";
    if (!name && (tag === "button" || tag === "a" || tag === "summary" || el.getAttribute("role"))) name = el.innerText || "";
    if (!name && tag === "input" && /^(submit|button|reset)$/.test(type)) name = el.value;
    if (!name) name = el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("name") || el.id || "";
    name = name.replace(/\s+/g, " ").trim().slice(0, 80);

    let s = "[" + ref + "] " + tag + (type ? "[" + type + "]" : "") + (name ? ' "' + name + '"' : "");
    if (tag === "a") s += " -> " + (el.getAttribute("href") || "").slice(0, 80);
    if (tag === "input" && (type === "checkbox" || type === "radio")) s += el.checked ? " (checked)" : " (unchecked)";
    else if (tag === "select") {
      const opts = Array.from(el.options).slice(0, 12).map(o => o.text.trim());
      const cur = el.selectedOptions[0] ? el.selectedOptions[0].text.trim() : "";
      s += " value=" + JSON.stringify(cur) + " options=" + JSON.stringify(opts);
    } else if ((tag === "textarea" || (tag === "input" && type !== "password")) && el.value) {
      s += " value=" + JSON.stringify(el.value.slice(0, 60));
    }
    if (el.disabled) s += " (disabled)";
    return s;
  }

  function snapshot(textChars){
    const d = doc();
    const w = d.defaultView;
    textChars = Math.min(12000, Math.max(0, parseInt(textChars, 10) || 3000));
    const els = Array.from(d.querySelectorAll(INTERACTIVE)).filter(visible);
    const shown = els.slice(0, 100);
    let out = "URL: " + d.location.href + "\nTitle: " + d.title +
      "\nScroll: " + Math.round(w.scrollY) + " of " + Math.max(0, d.documentElement.scrollHeight - w.innerHeight) + " px\n\n";
    out += "Interactive elements (use the number in [] as target):\n";
    out += shown.length ? shown.map(el => describe(el, refOf(el))).join("\n") : "(none)";
    if (els.length > shown.length) out += "\n… " + (els.length - shown.length) + " more not shown";
    const text = (d.body.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
    out += "\n\nPage text:\n" + text.slice(0, textChars) + (text.length > textChars ? "\n…[truncated]" : "");
    return out;
  }

  /* ----- acting on the page ----- */
  function el(target){
    const d = doc();
    const t = String(target).trim();
    let e = null;
    if (/^\d+$/.test(t)) e = d.querySelector('[data-agent-ref="' + t + '"]');
    else { try { e = d.querySelector(t); } catch { throw new Error("Invalid selector: " + t); } }
    if (!e) throw new Error("No element found for '" + t + "'. The page may have changed; call browser_snapshot again.");
    return e;
  }

  function flash(e){
    const old = e.style.outline;
    e.style.outline = "3px solid #c96442";
    setTimeout(() => { e.style.outline = old; }, 700);
  }

  async function click(target){
    const e = el(target);
    if (e.disabled) throw new Error("That element is disabled.");
    e.scrollIntoView({ block: "center", inline: "center" });
    flash(e);
    const win = e.ownerDocument.defaultView;
    const link = e.closest("a[target]");
    if (link && link.target === "_blank") link.target = "_self"; // keep navigation inside the pane
    const opts = { bubbles: true, cancelable: true, view: win };
    if (e.focus) e.focus();
    e.dispatchEvent(new win.MouseEvent("mousedown", opts));
    e.dispatchEvent(new win.MouseEvent("mouseup", opts));
    e.click();
    await settle();
  }

  function setNativeValue(e, value){
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value");
    if (desc && desc.set) desc.set.call(e, value); else e.value = value;
  }

  async function type(target, text, submit){
    const e = el(target);
    const tag = e.tagName.toLowerCase();
    const win = e.ownerDocument.defaultView;
    e.scrollIntoView({ block: "center" });
    flash(e);
    if (e.focus) e.focus();
    if (e.isContentEditable) {
      e.textContent = text;
      e.dispatchEvent(new win.InputEvent("input", { bubbles: true }));
    } else if (tag === "input" || tag === "textarea") {
      setNativeValue(e, String(text));
      e.dispatchEvent(new win.Event("input", { bubbles: true }));
      e.dispatchEvent(new win.Event("change", { bubbles: true }));
    } else {
      throw new Error("That element is not a text field.");
    }
    if (submit) await press("Enter", target);
    else await sleep(100);
  }

  async function select(target, value){
    const e = el(target);
    if (e.tagName.toLowerCase() !== "select") throw new Error("That element is not a dropdown.");
    const v = String(value).trim().toLowerCase();
    const opt = Array.from(e.options).find(o => o.value.toLowerCase() === v || o.text.trim().toLowerCase() === v);
    if (!opt) throw new Error("No option '" + value + "'. Options: " + Array.from(e.options).map(o => o.text.trim()).join(", "));
    const win = e.ownerDocument.defaultView;
    e.scrollIntoView({ block: "center" });
    flash(e);
    e.value = opt.value;
    e.dispatchEvent(new win.Event("input", { bubbles: true }));
    e.dispatchEvent(new win.Event("change", { bubbles: true }));
    await sleep(100);
  }

  async function press(key, target){
    const d = doc();
    const e = target ? el(target) : (d.activeElement && d.activeElement !== d.body ? d.activeElement : d.body);
    const win = d.defaultView;
    const init = { key, bubbles: true, cancelable: true, view: win };
    if (key === "Enter") init.code = "Enter";
    const proceed = e.dispatchEvent(new win.KeyboardEvent("keydown", init));
    e.dispatchEvent(new win.KeyboardEvent("keypress", init));
    e.dispatchEvent(new win.KeyboardEvent("keyup", init));
    if (key === "Enter" && proceed) {
      // Synthetic key events do not trigger the browser's built-in behaviour, so do it here.
      const tag = e.tagName.toLowerCase();
      if (tag === "input" && e.form && !/^(button|submit|reset|checkbox|radio)$/.test(e.type)) {
        if (e.form.requestSubmit) e.form.requestSubmit();
        else {
          const btn = e.form.querySelector('[type=submit],button:not([type])');
          if (btn) btn.click(); else e.form.submit();
        }
      } else if (tag === "button" || tag === "a" || tag === "summary") e.click();
    }
    await settle();
  }

  async function scroll(direction){
    const d = doc();
    const w = d.defaultView;
    const page = Math.round(w.innerHeight * 0.8);
    if (direction === "top") w.scrollTo(0, 0);
    else if (direction === "bottom") w.scrollTo(0, d.documentElement.scrollHeight);
    else if (direction === "up") w.scrollBy(0, -page);
    else if (direction === "down") w.scrollBy(0, page);
    else throw new Error("direction must be up, down, top or bottom.");
    await sleep(150);
  }

  async function back(){
    doc();
    frame.contentWindow.history.back();
    await settle();
  }

  async function reload(){
    try { frame.contentWindow.location.reload(); }
    catch { if (frame.getAttribute("src")) frame.src = frame.getAttribute("src"); }
    await settle();
  }

  async function wait(ms){
    await sleep(Math.min(5000, Math.max(0, parseInt(ms, 10) || 1000)));
  }

  return { show, hide, isVisible, open, snapshot, click, type, select, press, scroll, back, reload, wait };
})();
