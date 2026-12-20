# MARS — Real Estate AI + Social Media Manager

A mobile-first web app (PWA) that works like "MARS", an AI assistant for a real estate creator/agent in India. It runs on your own Node.js server, installs on a phone from the browser, and keeps your data on your device.

## What it does

| Tab | What you get |
|---|---|
| 🧠 MARS | Chat assistant for real estate business, content and monetization. Voice input supported. |
| 🎙 Voice | Voice Center: speak commands to open tabs, make content, add leads/income, check market. |
| ✨ Studio | Generates Instagram/Facebook posts + captions, 10 viral hooks, Reel/Shorts scripts (scene by scene), YouTube video plans (titles, outline, description, tags), property listing promotions, hashtag sets, lead follow-up messages, comment/DM replies and 7-day content plans. Includes a **Planner** (Idea → Draft → Scheduled → Posted) with due-time reminders. |
| 📈 Trends | Live real estate news/trends (Google News RSS) by keyword and city. Tap a story to turn it into a post or video script. |
| 🌐 Live web in chat | MARS searches the internet (Wikipedia, Google News RSS, DuckDuckGo Instant Answer) for the user's question before answering, and cites source links. It answers general questions too, not only real estate. |
| ⚖️ Real estate legal expert | MARS answers India and global property law questions: RERA, title and due diligence, registration, stamp duty, land use conversion, tenancy, inheritance, disputes and recovery. It includes a dated Uttarakhand land law brief (Act 11 of 2025 / Section 154 / 250 sq m rule / farm land ban in 11 hill districts) and explains only lawful routes. It is general information, not a substitute for a local advocate. |
| 📊 Market | Study tool for stocks, indices and crypto (Yahoo Finance data): price, trend, RSI, 20/50 average, support/resistance, a buy/sell/wait study bias, reasons, and a risk calculator (capital × risk %). Not investment advice; the trade decision is the user's. |
| 🤝 Leads | Simple lead desk: name, phone, requirement, budget, source, notes, pipeline status. One tap generates a WhatsApp follow-up message and opens WhatsApp with the text. |
| 💰 Money | Monthly and all-time income log, monthly goal progress, and a monetization checklist. |
| ⚙ Settings | Your profile (city, niche, language, goal), AI key, data export/import backup. |

## What it does NOT do (important)

- **No gambling or Aviator prediction bot.** Crash games like Aviator use a random number generator, so each round is independent. No bot, AI or "signal" can predict the next round. Bots also break betting platform rules. The Market tab is only a technical study tool for stocks, indices and crypto, not a guaranteed tip service.

- **No automatic posting or auto-commenting on other people's posts.** Automating comments/likes or posting through unofficial bots breaks Instagram/YouTube rules and can get accounts banned. Instead, the app creates the content and opens your phone's native **Share** sheet (or WhatsApp) so posting takes one tap. Real auto-posting needs official APIs (Instagram Graph API / YouTube Data API) with your own app review and OAuth tokens — that is a separate integration and needs your accounts.
- **No guaranteed virality or income.** The app helps you stay consistent, capture leads and track money. Results depend on your content and market.
- **Video rendering** is not included: Studio gives full video scripts, shot lists, on-screen text and thumbnail text. You record/edit in your phone's editor (CapCut, InShot, YouTube Create, etc.).

## AI mode

## Voice Center

The **Voice** tab listens to your voice (browser speech recognition, Chrome/Edge/Android) and runs tasks: open tabs, generate posts / reels / ads / carousels, add leads and income step by step, read lead and income summaries, open market study, and speak the answer back. Commands work in Hinglish, Hindi and English. If the browser does not support speech recognition, the example buttons still run the same commands.

## Lead tracking, feedback and follow-ups

Every lead stores requirement, budget, source, notes, a **next follow-up date**, a **feedback history** and a **next step plan**. Add feedback after each client talk; tap **Next step plan** to get the best next step, a WhatsApp follow-up message, a call script and a 3-step timeline. When the follow-up date is due, the app shows a reminder (and a phone notification if allowed).

**Automatic WhatsApp sending and automatic calls are not included.** A website cannot send WhatsApp messages or place calls by itself. It needs WhatsApp Business API (Meta) access or a paid calling service. For now MARS prepares the message and opens WhatsApp with one tap, and the Call button opens the dialer.

## Locality research

In **Trends → Locality Research**, enter a locality or project name. The server fetches a Wikipedia summary and live news, shows the source links, and makes a client-ready update. You can copy it, open WhatsApp with the text, share it, or save it to the Planner. Prices and approvals must be verified locally — the app never invents numbers.

## Creatives and posting

Studio has **Paid ad copy** and **Carousel (6 slides)** types. After generating, tap **🎨 Creative image** to render ready-to-post PNG images (1080×1350) on the device and download them. Caption can be copied or shared with the phone Share sheet.

**Auto-posting is not included.** Direct posting to Instagram, Facebook or YouTube needs each platform's API access (business account + access token). The app prepares the image and caption; you post from the phone app. Add API access later to enable direct posting.

The app works without any key in **Demo mode** (useful template answers). For real AI answers, add a key in **Settings → AI connection**:

- **OpenAI-compatible**: OpenAI, OpenRouter, Groq, Together, etc. Set Base URL (e.g. `https://api.openai.com/v1` or `https://openrouter.ai/api/v1`) and Model (e.g. `gpt-4o-mini`).
- **MegaSeek**: free OpenAI-compatible service (100M tokens/day, model `deepseek-v4.1-flash`). Provider `MegaSeek`, key from megaseek.dev/dashboard, leave Base URL and Model empty to use the defaults (`https://api.megaseek.dev/v1`).
- **Google Gemini**: provider `Gemini`, free key from Google AI Studio (aistudio.google.com/apikey). Leave Model empty to use the default `gemini-3.8-flash`.

The key is stored only in your browser (localStorage) and sent to your own server, which calls the provider. You can also put the key in server env variables instead (`LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_PROVIDER`) — see `.env.example`.

## Run locally

Requires Node.js 18 or newer. No npm packages needed.

```bash
node scripts/make-icons.js   # once, creates PWA icons
node server.js               # http://127.0.0.1:3210
```

Environment variables (optional): `PORT` (default 3210), `HOST` (default 127.0.0.1), `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`.

## Make it stay online 24/7 and use on phone

1. Deploy this folder to any host that runs Node.js (Render, Railway, Fly.io, a VPS, etc.).
   - Start command: `node server.js`
   - Set env `HOST=0.0.0.0` and `PORT` to the port your host gives you (if required).
   - HTTPS is required for PWA install and voice input. Most hosts give HTTPS automatically.
2. Open the public URL on your phone (Chrome on Android, Safari on iPhone).
3. Android: menu → **Install app / Add to Home screen**. iPhone: Share → **Add to Home Screen**.
4. The app then opens full-screen like a native app. Service worker caches the app shell so it opens offline; AI, trends and posting need internet.

Note: localStorage data is per browser/device. Use **Settings → Export data** to back up, and Import on another device.

## API routes (for reference)

- `GET /api/status` — server and AI key status
- `POST /api/chat` — `{messages, settings, profile}` → `{reply, mode, error, web}` (live web search runs when an AI key is set)
- `GET /api/search?q=...` — `{query, results, wiki, news, mode}` live web search results
- `POST /api/llm/generate` — `{type, input, settings, profile}` → `{result, mode}`
- `GET /api/trends?q=&city=` — live Google News RSS items
- `GET /api/market?symbol=&interval=15m|1h|1d` — market study data (price, RSI, averages, support/resistance, signal bias)

## Project layout

```
server.js                 zero-dependency Node HTTP server + AI/trends API
public/index.html         app shell
public/styles.css         dark mobile-first theme
public/app.js             app logic (chat, studio, planner, trends, leads, money, settings)
public/manifest.webmanifest, sw.js, icon.svg, icon-192.png, icon-512.png
scripts/make-icons.js     generates PNG icons
```
