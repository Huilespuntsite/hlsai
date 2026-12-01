# Browser Agent

An AI chatbot that works as an agent and runs entirely in your browser. No build step, no backend: plain HTML, CSS and JavaScript, so it can be hosted for free on GitHub Pages.

## What it can do

- **Chat and act**: an agent loop where the model calls tools, sees the results and keeps going until the task is done.
- **Control a browser pane**: it opens pages in a pane next to the chat, reads them, and clicks, types, picks dropdown options, presses keys, scrolls and goes back. Clicked elements flash so you can follow along.
- **Be fed information**: the **Knowledge** button lets you upload text files, paste text or import a web page. Short documents are pinned (always in the prompt); the agent searches and reads the rest on demand.
- **Everyday tools**: time, calculator, fetch a URL, a notebook.

## Run it

**On your computer:** double-click `start.bat` (Windows) or run `./start.sh` (Mac/Linux), then open http://localhost:8080. This needs Python 3. Opening `index.html` directly as a file works for chatting, but the browser blocks control of the pane.

**On GitHub Pages:** put the contents of this folder in a repository, then Settings → Pages → Deploy from a branch → `main` / root. Your agent will be at `https://<user>.github.io/<repo>/`.

Then click **Settings** and paste your Anthropic API key.

## How the browser pane works, and its limit

Browsers only let a script control a page inside an iframe when both are on the same origin. So the agent can fully control pages hosted with this app (the practice pages in `sandbox/`, and any page you add to this folder). Other websites refuse to be embedded or cannot be scripted from here. This is a browser security rule, not something the code can bypass. Controlling arbitrary websites would need a browser extension or a server-side browser; ask if you want that as a next step.

Try these in the chat:

- "Open the demo shop, add the mug to the cart three times and tell me the count."
- "Open the contact form, fill it in with the name Sam, topic Feedback, tick the newsletter and submit."
- "Open the to-do list and add three tasks, then mark the first one done."

## Feeding it information

Click **Knowledge**. Supported: text-based files (`.txt`, `.md`, `.csv`, `.json`, `.html`, code), pasted text, and web pages that allow cross-origin requests. PDFs and Word files are not supported; export them as text first. Documents are stored in this browser only (localStorage, roughly 5 MB total) and are sent to the API only when the agent reads them or when they are pinned.

## Add your own tools

Open `js/tools.js`, add a definition to `TOOLS` and a function with the same name in `toolImpl`. The agent picks it up automatically. Browser control lives in `js/browser-control.js`, the knowledge base in `js/knowledge.js`, the chat and agent loop in `js/app.js`.

## Security notes

- Never commit an API key. The app asks for it at runtime and keeps it in this browser's localStorage.
- Anyone using the same browser profile can read that key, so use a key with a spending limit and only on devices you trust.
- Anything in the knowledge base and anything on a page the agent reads is sent to the API, and page content can contain instructions aimed at the agent. Keep sensitive documents out, and watch what it does on pages you don't control.
- For a public app used by other people, put a small backend or proxy in front of the API instead of asking users for keys in the page.
