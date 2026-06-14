# AIBridge v2 — AI Context Portability

A Chrome extension that extracts your conversation from any AI chat tool and transfers it to another — without copy-pasting, without losing context.

Works with **ChatGPT**, **Claude**, **Gemini**, and **Copilot**.

---

## The problem it solves

You're deep into a conversation with ChatGPT. You want to continue in Claude, or Gemini, or a different model. There's no built-in way to do this. You either:

- Manually copy the whole conversation (slow, messy)
- Start over and re-explain everything (loses all context)
- Give up and stay locked to one tool

AIBridge solves this by reading the conversation directly from the page, structuring it, and injecting it into the input box of whichever AI you switch to.

---

## Install

1. Download and unzip `aibridge-v2.zip`
2. Open Chrome and go to `chrome://extensions`
3. Enable **Developer Mode** (toggle in the top right)
4. Click **Load unpacked**
5. Select the `aibridge-v2/` folder
6. The AIBridge icon appears in your toolbar

---

## How to use

### Basic transfer

1. Open a conversation on any supported AI (ChatGPT, Claude, Gemini, Copilot)
2. Click the AIBridge icon
3. Click **Copy** — the extension reads the conversation
4. Open a new chat on a different AI tool
5. Click **Paste** — the context is injected into the input box
6. Send it to the new AI and continue

### Transfer modes

Choose a mode before clicking Paste:

| Mode | What it does | Best for |
|---|---|---|
| **Full** | Complete transcript, code blocks collapsed | Short-to-medium conversations |
| **Smart** | Recent messages in full, older ones summarized | Long conversations, saves ~60% tokens |
| **AI Brief** | Groq AI writes a structured briefing | Complex projects, code work |

### AI Brief mode

This mode sends your conversation to Groq's API (free) and gets back a structured briefing:

- **Goal** — what you were trying to achieve
- **Done so far** — completed work, specific files, decisions made
- **Still to do** — outstanding items and known issues
- **Key technical details** — file paths, variable names, library versions
- **Most recent exchange** — last messages verbatim

To use it, you need a free Groq API key:

1. Go to [console.groq.com](https://console.groq.com) and sign up
2. Create an API key
3. Click **⚙ Groq API settings** at the bottom of the AIBridge popup
4. Paste your key and click Save

---

## Supported platforms

| Platform | URL | Support level |
|---|---|---|
| ChatGPT | chatgpt.com | ✅ Full |
| Claude | claude.ai | ✅ Full |
| Gemini | gemini.google.com | ✅ Full |
| Copilot | copilot.microsoft.com | ✅ Full |

---

## Export options

Once you've copied a conversation, three export buttons appear:

- **Export .md** — downloads the full conversation as a Markdown file
- **Export JSON** — downloads structured context data (goal, decisions, code blocks, open questions)
- **Copy text** — copies the formatted prompt to your clipboard so you can paste it anywhere manually

---

## How extraction works

AI chat websites don't provide an API to read messages. The extension has to read the HTML directly. Since every AI tool structures their HTML differently — and changes it without warning — the extension uses **6 extraction layers** tried in order:

| Layer | Strategy | Stability |
|---|---|---|
| 1 | `data-message-author-role` attribute | ✅ Very stable |
| 2 | Custom HTML elements (`<cib-chat-turn>` etc.) | ✅ Very stable |
| 3 | Platform-specific class/testid selectors | 🟡 Can break on UI updates |
| 4 | Universal data attribute scan | ✅ Works on unknown AI sites |
| 5 | Semantic HTML (`<article>`, `<main>` children) | 🟡 Depends on the site |
| 6 | Heuristic text block alternation | ⚠️ Last resort, may be inaccurate |

The first layer that returns at least 2 messages is used. If Layer 6 fires, the UI shows a warning: *"⚠ Heuristic extraction — review before pasting"* — meaning the role assignments (who said what) might be wrong and you should check before sending.

---

## Project structure

```
aibridge-v2/
├── manifest.json          Chrome extension config
├── popup.html             Extension popup UI
├── icons/                 Extension icons
└── src/
    ├── content.js         Injected into AI chat pages — reads and writes the DOM
    ├── background.js      Service worker — routes messages, calls Groq API, manages storage
    ├── popup.js           Popup UI logic
    ├── engine/
    │   └── extractor.js   Module 1: Universal extraction engine (6-layer fallback)
    └── builder/
        └── context.js     Module 2: Structures raw messages into a ContextPacket
```

### Three-module architecture

**Module 1 — Extractor Engine** (`src/engine/extractor.js`)
Reads the current page and returns raw `messages[]`. Knows nothing about how messages will be used. Tries 6 strategies and returns the best result.

**Module 2 — Context Builder** (`src/builder/context.js`)
Takes raw messages and builds a `ContextPacket` — a structured object containing the goal, decisions made, code blocks, open questions, and full message history. Also builds the prompt strings for Full, Smart, and AI Brief modes.

**Module 3 — Export Layer** (`src/content.js` + `src/popup.js`)
Handles the output: injecting into input boxes, downloading files, copying to clipboard.

---

## The ContextPacket format

When you click Copy, the conversation is stored internally as a `ContextPacket`:

```json
{
  "version": 2,
  "schema": "aibridge-context",
  "meta": {
    "sourceAI": "ChatGPT",
    "sourceUrl": "https://chatgpt.com/...",
    "timestamp": 1718345600000,
    "messageCount": 14,
    "totalChars": 8420,
    "extractMethod": "data-attr"
  },
  "context": {
    "goal": "Build a Chrome extension that transfers AI context between tools",
    "decisions": ["Will use Manifest V3", "Decided to use Groq for summarization"],
    "code": [{ "lang": "javascript", "code": "..." }],
    "openQuestions": ["Should I add Firefox support?"]
  },
  "messages": [
    { "role": "user", "content": "..." },
    { "role": "assistant", "content": "..." }
  ]
}
```

This format is tool-agnostic — it doesn't depend on any specific AI's structure.

---

## Troubleshooting

**"No messages found"**
The page doesn't have an active conversation, or the AI updated their HTML and all 6 extraction layers failed. Try scrolling through the conversation first so the messages are rendered in the DOM, then try again.

**"Input box not found"**
You need to have a new chat open on the destination AI before clicking Paste. AIBridge injects into the chat input — if there's no input visible, it can't inject.

**"Page not ready"**
Refresh the AI chat page and try again. This happens when the content script hasn't loaded yet.

**"Groq rejected the API key"**
Check your key in Settings. Make sure you copied it fully from [console.groq.com](https://console.groq.com) — it starts with `gsk_`.

**"Groq rate limit reached"**
Groq's free tier has rate limits. Wait a minute and try again, or switch to a smaller model (Llama 3.1 8B) in Settings.

**Heuristic warning appears**
Layers 1–5 all failed. The extension fell back to guessing roles by alternating text blocks. Check the extracted messages look correct before pasting — user and assistant turns might be swapped.

---

## Privacy

- Your conversations never leave your browser except when using AI Brief mode, where the transcript is sent to Groq's API for summarization
- No analytics, no tracking, no external servers are contacted outside of Groq (and only when you explicitly click Paste in AI Brief mode)
- Your Groq API key is stored locally in `chrome.storage.local` — it never leaves your browser
- Context is stored in `chrome.storage.local` and cleared when you click the ✕ button

---

## Limitations

- Only works in Chrome (and Chromium-based browsers like Edge, Brave)
- AI chat UIs change their HTML without warning — if extraction breaks, the layered fallback handles most cases, but Layer 6 may produce inaccurate role assignments
- Very long conversations may be truncated in Full mode (14,000 character limit) — use Smart or AI Brief mode for those
- AI Brief mode requires a Groq API key and an internet connection

---

## License

MIT — do whatever you want with it.
