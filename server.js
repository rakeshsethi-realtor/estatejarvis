'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3210;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 400 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function fetchWithTimeout(url, options = {}, ms = 45000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ----------------------------- AI provider layer ----------------------------- */

function resolveSettings(settings = {}) {
  return {
    provider: String(settings.provider || process.env.LLM_PROVIDER || 'openai').toLowerCase(),
    apiKey: settings.apiKey || process.env.LLM_API_KEY || '',
    baseUrl: (settings.baseUrl || process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: settings.model || process.env.LLM_MODEL || ''
  };
}

function hasAiKey(settings) {
  return Boolean(resolveSettings(settings).apiKey);
}

async function callLLM(system, messages, settings) {
  const cfg = resolveSettings(settings);
  if (!cfg.apiKey) return null;

  if (cfg.provider === 'gemini') {
    const model = cfg.model || process.env.LLM_MODEL || 'gemini-3.8-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(m.content || '') }]
      })),
      generationConfig: { temperature: 0.85, maxOutputTokens: 2048 }
    };
    const r = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (data && data.error && data.error.message) || `Gemini error (${r.status})`;
      throw new Error(msg);
    }
    const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
    return parts.map((p) => p.text || '').join('').trim() || null;
  }

  const model = cfg.model || process.env.LLM_MODEL || 'gpt-4o-mini';
  const r = await fetchWithTimeout(`${cfg.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.85,
      messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: String(m.content || '') }))]
    })
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (data && data.error && (data.error.message || data.error)) || `AI provider error (${r.status})`;
    throw new Error(String(msg));
  }
  const text = (((data.choices || [])[0] || {}).message || {}).content || '';
  return String(text).trim() || null;
}

function stripFences(text) {
  return String(text)
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
}

function extractJson(text) {
  if (!text) return null;
  const cleaned = stripFences(text);
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch (e2) {
        return null;
      }
    }
    return null;
  }
}

/* ----------------------------- Prompts ----------------------------- */

function profileLine(profile = {}) {
  const p = profile || {};
  const bits = [];
  if (p.name) bits.push(`Name: ${p.name}`);
  if (p.brand) bits.push(`Brand/channel: ${p.brand}`);
  if (p.city) bits.push(`City: ${p.city}`);
  if (p.niche) bits.push(`Niche: ${p.niche}`);
  if (p.language) bits.push(`Preferred language: ${p.language}`);
  if (p.platforms) bits.push(`Platforms: ${p.platforms}`);
  if (p.goal) bits.push(`Monthly income goal: INR ${p.goal}`);
  return bits.length ? bits.join(' | ') : 'Real estate creator/agent in India.';
}

const JARVIS_RULES = `You are "EstateJarvis", a sharp, practical AI co-founder for a real-estate creator/agent in India.
You act as: real estate business assistant + social media manager + monetization coach.
You help with: leads and follow-ups, property marketing, Instagram/Facebook/YouTube growth, viral hooks, captions, reel and video scripts, YouTube titles, listing copy, trend-based content ideas, and monetization (commissions, YouTube Partner Program, affiliate, sponsored posts, paid property promotions, digital products, consultations).
Rules:
- Reply in the user's preferred language (Hinglish means Hindi written in Latin script mixed with English).
- Be specific, practical and action-oriented. Use short paragraphs and bullets.
- Never invent market statistics, prices or legal facts. If a number needs checking, say "verify locally".
- Never promise virality, views or guaranteed income.
- Never suggest spam, fake engagement, buying followers, or automated commenting on other people's posts. Instead suggest useful comments and replies.`;

const SCHEMA_HINT = 'Reply with ONLY valid JSON (no markdown fences, no commentary) matching the schema exactly. All string values must be plain text.';

function generateSystem(profile) {
  return `${JARVIS_RULES}\nUser profile: ${profileLine(profile)}\nYou are generating social media / real estate content. ${SCHEMA_HINT}`;
}

function generatePrompt(type, input) {
  const topic = (input.topic || '').trim() || 'real estate in India';
  const details = (input.details || '').trim() || 'not provided';
  const platform = input.platform || 'Instagram';
  const language = input.language || 'Hinglish';
  const base = `Topic: ${topic}\nDetails: ${details}\nPlatform: ${platform}\nLanguage: ${language}`;

  switch (type) {
    case 'hooks':
      return `Write 10 scroll-stopping viral hooks (first 3 seconds / first line) for a ${platform} post or short video on this topic. Mix curiosity, fear of loss, numbers, local angle and direct address. Each hook must be under 15 words and natural for ${language}.\n${base}\nSchema: {"hooks": string[10], "bestHook": string, "tip": string}`;
    case 'reel':
      return `Create a 30-45 second short-form video (Reel/Shorts) plan for ${platform}. Structure: strong 3-second hook, 3-5 value beats, clear CTA. Give shot-by-shot scenes with timings, voiceover line and on-screen text, plus caption, hashtags, CTA, music mood and thumbnail text.\n${base}\nSchema: {"title": string, "hook": string, "scenes": [{"time": string, "voiceover": string, "onScreen": string}], "caption": string, "hashtags": string[], "cta": string, "musicIdea": string, "thumbnailText": string}`;
    case 'youtube':
      return `Create a full YouTube video plan for ${platform} (could be long-form or a Shorts batch). Give 5 clickable title options, opening hook, outline with sections and timings, description, tags, thumbnail text and CTA. Optimize for watch time and search, not clickbait lies.\n${base}\nSchema: {"titles": string[5], "hook": string, "outline": [{"section": string, "minutes": string, "points": string[]}], "description": string, "tags": string[], "thumbnailText": string, "cta": string}`;
    case 'listing':
      return `Write a property listing promotion for ${platform}. Make it honest, specific and attractive to buyers/renters. No fake claims.\n${base}\nSchema: {"title": string, "description": string, "highlights": string[6], "priceLine": string, "cta": string}`;
    case 'hashtags':
      return `Give an optimized hashtag set for a ${platform} post on this topic. Mix niche, city/local, and broad reach tags. Keep total between 15 and 25.\n${base}\nSchema: {"niche": string[], "city": string[], "broad": string[], "mix": string[]}`;
    case 'followup':
      return `Write a WhatsApp follow-up message for a real estate lead. Friendly, short, low-pressure, ends with one simple question. Also give a shorter version and a 3-line phone call script.\n${base}\nSchema: {"message": string, "shortMessage": string, "callScript": string}`;
    case 'reply':
      return `Write 3 replies to a comment or DM on this topic: one friendly, one professional, one that politely captures the lead (asks them to DM or share requirement). Keep each under 40 words.\n${base}\nSchema: {"replies": string[3]}`;
    case 'ideas':
      return `Create a 7-day content plan for ${platform} on this niche/topic. Mix Reels/Shorts, carousel/post, YouTube video, story poll and a lead-capture post. Each day needs format, hook and topic.\n${base}\nSchema: {"days": [{"day": string, "format": string, "hook": string, "topic": string}]}`;
    case 'post':
    default:
      return `Write a high-converting ${platform} post on this topic. Lead with a scroll-stopping first line, give value, include a clear CTA (DM / comment / link), and add 15-20 relevant hashtags. Use line breaks and emojis naturally for ${language}.\n${base}\nSchema: {"caption": string, "hashtags": string[], "cta": string, "bestTime": string, "whyItWorks": string}`;
  }
}

/* ----------------------------- Demo (no API key) fallbacks ----------------------------- */

const CITY_HINTS = ['India'];

function demoGenerate(type, input = {}) {
  const topic = (input.topic || '').trim() || 'real estate';
  const details = (input.details || '').trim();
  const extra = details ? ` ${details}.` : '';
  const platform = input.platform || 'Instagram';
  const hashtags = [
    '#RealEstate', '#RealEstateIndia', '#PropertyInvestment', '#HomeBuying', '#DreamHome',
    '#RealEstateInvesting', '#PropertyForSale', '#NewHome', '#RealEstateTips', '#HomeLoan',
    '#PropertyMarket', '#InvestInProperty', '#RealEstateAgent', '#HomeSweetHome', '#PropertyHunt',
    '#Reels', '#Trending', '#ViralReels'
  ];

  switch (type) {
    case 'hooks':
      return {
        hooks: [
          `Stop! ${topic} kharidne se pehle ye 3 baatein sun lo.`,
          `${topic} mein 90% log ye galti karte hain.`,
          `Maine ${topic} par 30 din research kiya — result shocking hai.`,
          `${topic} ke liye ₹0 extra kaise bachaye?`,
          `Ye ${topic} ka sach koi nahi batata.`,
          `${topic} — 3 red flags jo aap miss kar rahe ho.`,
          `Agar aap ${topic} soch rahe ho, to ye video aapke liye hai.`,
          `${topic} ka best time kya hai? Data kuch aur kehta hai.`,
          `Ek galti aur ${topic} mein lakhon ka nuksan.`,
          `Mujhse pucha gaya: "${topic} aaj lena chahiye ya wait karein?"`
        ],
        bestHook: `Stop! ${topic} kharidne se pehle ye 3 baatein sun lo.`,
        tip: 'Hook ko 3 second se chhota rakho. Number + fear of loss + local language sabse achha kaam karta hai. (Template mode — Settings mein AI key dalo to ye topic-specific hooks likhega.)'
      };
    case 'reel':
      return {
        title: `${topic} — 3 mistakes buyers make`,
        hook: `Stop! ${topic} kharidne se pehle ye 3 baatein sun lo.`,
        scenes: [
          { time: '0-3s', voiceover: `Stop! ${topic} kharidne se pehle ye 3 baatein sun lo.`, onScreen: '3 MISTAKES ❌' },
          { time: '3-10s', voiceover: `Mistake 1: sirf price dekhna, location aur future value ignore karna.${extra}`, onScreen: 'Mistake 1: Only price' },
          { time: '10-20s', voiceover: 'Mistake 2: paperwork aur title verification skip karna. Hamesha documents check karo.', onScreen: 'Mistake 2: Paperwork' },
          { time: '20-30s', voiceover: 'Mistake 3: hidden charges aur maintenance cost na poochna.', onScreen: 'Mistake 3: Hidden charges' },
          { time: '30-40s', voiceover: 'Sahi info ke saath smart decision lo. DM karo "GUIDE" — main free checklist bhejta hoon.', onScreen: 'DM "GUIDE" 📩' }
        ],
        caption: `❌ ${topic} kharidne se pehle ye 3 galtiyan mat karna!\n\n${details || 'Sahi info = smart decision.'}\n\n📩 DM "GUIDE" aur main aapko free buyer checklist bhejta hoon.`,
        hashtags,
        cta: 'DM "GUIDE" for the free buyer checklist.',
        musicIdea: 'Trending upbeat desi hip-hop instrumental, low volume under voiceover.',
        thumbnailText: '3 BIG MISTAKES'
      };
    case 'youtube':
      return {
        titles: [
          `${topic} — Complete Guide (2026)`,
          `${topic} Kharidne Se Pehle Ye 7 Baatein Jaan Lo`,
          `Budget Mein ${topic}: Best Options (2026)`,
          `${topic} Trap: Kya Aap Bhi Ye Galti Kar Rahe Ho?`,
          `Maine ${topic} Par Research Ki — Ye Nikla Result`
        ],
        hook: `Agar aap ${topic} soch rahe ho, to video ke end tak ruko — last wala point sabse important hai.`,
        outline: [
          { section: 'Intro + hook', minutes: '0:00-0:40', points: ['Aaj ka promise', 'Kis ke liye ye video hai'] },
          { section: 'Market basics', minutes: '0:40-4:00', points: ['Location kaise compare karein', 'Budget ka sach', 'Verify latest prices locally'] },
          { section: 'Step-by-step process', minutes: '4:00-9:00', points: ['Shortlist', 'Site visit checklist', 'Loan aur paperwork', 'Negotiation'] },
          { section: 'Mistakes to avoid', minutes: '9:00-12:00', points: ['Hidden charges', 'Title check', 'Builder reputation'] },
          { section: 'CTA + next step', minutes: '12:00-13:00', points: ['Comment "GUIDE"', 'Subscribe for part 2', 'Free checklist link'] }
        ],
        description: `${topic} — complete guide. Is video mein hum step-by-step samjhte hain ki smart buyers kaise decide karte hain.\n\n⏱ Timestamps:\n0:00 Intro\n0:40 Market basics\n4:00 Step-by-step\n9:00 Mistakes\n12:00 Next steps\n\n📩 Free checklist: comment "GUIDE".\nDisclaimer: Ye video sirf education ke liye hai. Prices aur rules verify karein.`,
        tags: ['real estate', 'property', 'home buying', topic, 'real estate india', 'property investment'],
        thumbnailText: `${topic}\n7 MUST-KNOW`,
        cta: 'Comment "GUIDE" for the free checklist and subscribe for part 2.'
      };
    case 'listing':
      return {
        title: `${topic} — Ready to Move`,
        description: `🏡 ${topic}\n\n${details || 'Prime location, great connectivity and full support from site visit to possession.'}\n\nYe property un buyers ke liye perfect hai jo bina confusion ke sahi ghar dhoondhna chahte hain. Site visit aapke time par arrange kar sakte hain.\n\n📩 DM "VISIT" — main details aur photos bhejta hoon.`,
        highlights: ['Prime location', 'Good connectivity', 'Ready to move', 'Clear title (verify documents)', 'Easy home loan support', 'Flexible site visit'],
        priceLine: 'Price: details par DM karein (latest price confirm karein).',
        cta: 'DM "VISIT" for photos and a site visit.'
      };
    case 'hashtags':
      return {
        niche: ['#RealEstateIndia', '#PropertyInvestment', '#HomeBuying', '#RealEstateTips', '#PropertyForSale', '#DreamHome'],
        city: ['#IndiaRealEstate', '#CityProperty', '#LocalProperty'],
        broad: ['#Reels', '#Trending', '#Viral', '#Explore'],
        mix: hashtags
      };
    case 'followup':
      return {
        message: `Hi 👋\n\nMain ${topic} ke liye aapki enquiry follow up kar raha hoon.${extra}\n\nKya aap is weekend free hain? Main 2-3 best options bhej sakta hoon jo aapke budget mein fit ho.\n\nAap sirf "YES" reply karein — baaki main sambhal lunga. 🙌`,
        shortMessage: `Hi 👋 ${topic} ke liye kuch achhe options aaye hain. Bhej doon?`,
        callScript: '1. Naam leke warm greet karein.\n2. Requirement confirm karein: location, budget, size.\n3. Ek clear next step maangein: "Main aapko 2 options WhatsApp par bhejta hoon, dekh kar batayein."'
      };
    case 'reply':
      return {
        replies: [
          `Thank you so much! 🙏 Is topic par aur videos aane wale hain — follow kar lo.`,
          `Great question. Best option aapke budget aur location par depend karta hai. Aap apni requirement DM karein, main guide kar dunga.`,
          `Details DM mein bhej raha hoon. Aap apna budget aur preferred area bata dein taaki main best 3 options shortlist kar sakoon. 📩`
        ]
      };
    case 'ideas':
      return {
        days: [
          { day: 'Day 1', format: 'Reel/Short', hook: `Stop! ${topic} se pehle ye 3 baatein sun lo.`, topic: `${topic} — 3 mistakes` },
          { day: 'Day 2', format: 'Carousel/Post', hook: `5 cheezein jo smart buyers hamesha check karte hain`, topic: 'Buyer checklist' },
          { day: 'Day 3', format: 'YouTube video', hook: `${topic} — complete guide`, topic: `${topic} complete guide` },
          { day: 'Day 4', format: 'Story poll', hook: `Aap kya chunenge? Option A ya B?`, topic: 'Audience poll on location vs budget' },
          { day: 'Day 5', format: 'Reel/Short', hook: `Ye galti lakhon ka nuksan kar sakti hai`, topic: 'Hidden charges explained' },
          { day: 'Day 6', format: 'Post + CTA', hook: `Property tour: ${topic}, full walkthrough`, topic: 'Property tour / listing post' },
          { day: 'Day 7', format: 'Lead capture', hook: `Free buyer checklist — comment "GUIDE"`, topic: 'Lead magnet post' }
        ]
      };
    case 'post':
    default:
      return {
        caption: `🏡 ${topic} — jo aap soch rahe hain, wahi mil raha hai!\n\n${details || 'Prime location, best price aur complete guidance — sab ek jagah.'}\n\n✅ Verified options\n✅ Zero confusion, full support\n✅ Site visit aapke time par\n\nDM karein "HOME" aur main aapko best 3 options bhejta hoon. 📩`,
        hashtags,
        cta: 'DM "HOME" for 3 verified options.',
        bestTime: '7–9 PM IST (weekdays)',
        whyItWorks: 'Clear benefit + simple next step (DM) + local trust. (Template mode — AI key daalne par topic-specific caption milega.)'
      };
  }
}

function demoChat(messages, profile) {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  const text = String((last && last.content) || '').toLowerCase();
  const city = profile && profile.city ? profile.city : 'apne city';
  if (/monet|\bpaisa\b|income|kamai|earn/.test(text)) {
    return `Monetization ko 3 steps mein start karo:\n\n1) Pehle 8 hafte: hafte mein 5 Reels/Shorts + 1 YouTube video. Focus: ek hi niche (${profile && profile.niche ? profile.niche : 'real estate'}) aur ek hi city (${city}).\n2) Lead capture: bio mein WhatsApp link, har video mein ek CTA ("DM GUIDE"). Har lead ko Lead Desk mein daalo aur follow-up karo.\n3) Income streams layering: property commission (pehla income), phir paid property promotion, affiliate (home loan / interiors), sponsored posts, aur YouTube Partner Program jab eligibility ho (1,000 subs + 4,000 watch hours ya 10M Shorts views in 90 days).\n\nMoney tab mein apna monthly goal aur income log karo.\n\n(Demo mode: ye quick guidance hai. Settings mein AI key dalo to main aapke numbers aur plan par detailed jawab dunga.)`;
  }
  if (/hook|reel|post|caption|video|script|idea|plan|trend/.test(text)) {
    return `Main isme help kar sakta hoon. Studio tab kholo aur type chuno (Post, Hooks, Reel/Short, YouTube, Listing…), topic likho, phir Generate dabao — main hooks, caption, hashtags aur scene-by-scene script bana dunga.\n\nAap abhi chat mein bhi pooch sakte ho, jaise: "2BHK Noida ke liye reel script banao".\n\n(Demo mode: abhi template answers mil rahe hain. Settings → AI connection mein apni API key dalo to full AI answers milenge.)`;
  }
  if (/lead|follow|whatsapp|client|customer/.test(text)) {
    return `Lead ke liye simple system:\n\n1) Har enquiry ko Leads tab mein add karo (naam, phone, requirement, budget, source).\n2) Lead card par "Follow-up msg" dabao — Jarvis WhatsApp message likh dega.\n3) 24 ghante mein pehla follow-up, phir 3 din baad ek gentle reminder.\n4) Status update karo: New → Contacted → Site visit → Negotiation → Closed.\n\n(Demo mode: Settings mein AI key dalo to personalised follow-ups milenge.)`;
  }
  return `Main EstateJarvis hoon — aapka real estate assistant aur social media manager. Main ye kar sakta hoon:\n\n• ✨ Content Studio: posts, viral hooks, Reels/Shorts scripts, YouTube plans, listing copy, hashtags\n• 📈 Trend Radar: live news se content ideas\n• 🗂 Planner: Idea → Draft → Scheduled → Posted, reminder ke saath\n• 🤝 Lead Desk: leads + WhatsApp follow-up messages\n• 💰 Money: income log, goal tracking, monetization checklist\n\nAbhi demo mode chal raha hai (template answers). Settings → AI connection mein API key dalo (OpenAI-compatible ya Gemini) to full AI answers milenge.\n\nYa batao: aaj kis kaam se shuru karein?`;
}

/* ----------------------------- API handlers ----------------------------- */

async function handleChat(req, res) {
  const body = await readBody(req);
  const messages = Array.isArray(body.messages) ? body.messages.slice(-12) : [];
  const profile = body.profile || {};
  let reply = null;
  let mode = 'demo';
  let error = null;
  try {
    reply = await callLLM(`${JARVIS_RULES}\nUser profile: ${profileLine(profile)}`, messages, body.settings);
    if (reply) mode = 'ai';
  } catch (err) {
    error = err.message || 'AI call failed';
    console.error('Chat AI error:', error);
  }
  if (!reply) reply = demoChat(messages, profile);
  sendJson(res, 200, { reply, mode, error });
}

async function handleGenerate(req, res) {
  const body = await readBody(req);
  const type = String(body.type || 'post');
  const input = body.input || {};
  const profile = body.profile || {};
  let result = null;
  let mode = 'demo';
  let error = null;
  try {
    const text = await callLLM(generateSystem(profile), [{ role: 'user', content: generatePrompt(type, input) }], body.settings);
    if (text) {
      const parsed = extractJson(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        result = parsed;
        mode = 'ai';
      } else if (text) {
        result = { result: stripFences(text) };
        mode = 'ai';
      }
    }
  } catch (err) {
    error = err.message || 'AI call failed';
    console.error('Generate AI error:', error);
  }
  if (!result) result = demoGenerate(type, input);
  sendJson(res, 200, { result, mode, error });
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function parseRss(xml, limit = 12) {
  const out = [];
  const chunks = String(xml).split(/<item[\s>]/i).slice(1);
  for (const chunk of chunks) {
    if (out.length >= limit) break;
    const pick = (tag) => {
      const m = chunk.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
      return m ? decodeEntities(m[1]) : '';
    };
    const title = pick('title');
    if (!title) continue;
    out.push({
      title,
      link: pick('link'),
      source: pick('source') || 'Google News',
      date: pick('pubDate')
    });
  }
  return out;
}

async function handleTrends(req, res, url) {
  const q = (url.searchParams.get('q') || 'real estate India').trim();
  const city = (url.searchParams.get('city') || '').trim();
  const query = city ? `${q} ${city}` : q;
  let items = [];
  try {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-IN&gl=IN&ceid=IN:en`;
    const r = await fetchWithTimeout(rssUrl, { headers: { 'User-Agent': 'Mozilla/5.0 EstateJarvis' } }, 9000);
    if (r.ok) {
      const xml = await r.text();
      items = parseRss(xml, 12);
    }
  } catch (e) {
    console.error('Trends fetch error:', e.message);
  }
  sendJson(res, 200, {
    query,
    items,
    mode: items.length ? 'live' : 'offline',
    fetchedAt: new Date().toISOString()
  });
}

/* ----------------------------- HTTP server ----------------------------- */

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // SPA fallback for extension-less routes
      if (!path.extname(rel)) {
        const indexPath = path.join(PUBLIC_DIR, 'index.html');
        fs.readFile(indexPath, (e2, data) => {
          if (e2) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(data);
        });
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const noCache = ['.html', '.js', '.css', '.webmanifest'].includes(ext);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': noCache ? 'no-cache' : 'public, max-age=3600'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    if (pathname === '/api/status' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        ai: Boolean(process.env.LLM_API_KEY),
        provider: process.env.LLM_PROVIDER || 'openai',
        time: new Date().toISOString()
      });
    }
    if (pathname === '/api/chat' && req.method === 'POST') return await handleChat(req, res);
    if (pathname === '/api/llm/generate' && req.method === 'POST') return await handleGenerate(req, res);
    if (pathname === '/api/trends' && req.method === 'GET') return await handleTrends(req, res, url);

    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Unknown API route' });

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method not allowed');
      return;
    }
    serveStatic(req, res, pathname);
  } catch (err) {
    console.error('Request error:', err.message);
    if (!res.headersSent) sendJson(res, 400, { error: err.message || 'Bad request' });
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`EstateJarvis running at http://${HOST}:${PORT}`);
  });
}

module.exports = { server, parseRss, extractJson, demoGenerate, demoChat };
