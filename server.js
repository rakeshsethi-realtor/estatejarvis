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

const PROVIDER_DEFAULTS = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  megaseek: { baseUrl: 'https://api.megaseek.dev/v1', model: 'deepseek-v4.1-flash' },
  gemini: { baseUrl: '', model: 'gemini-3.8-flash' }
};

// Guess the provider from the key format so a key never goes to the wrong API.
const KEY_PRESETS = [
  { re: /^(msk-|ms-live-)/i, provider: 'megaseek', baseUrl: 'https://api.megaseek.dev/v1', model: 'deepseek-v4.1-flash' },
  { re: /^AIza/i, provider: 'gemini', baseUrl: '', model: 'gemini-3.8-flash' },
  { re: /^sk-or-/i, provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  { re: /^gsk_/i, provider: 'openai', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' }
];

function resolveSettings(settings = {}) {
  const apiKey = String(settings.apiKey || process.env.LLM_API_KEY || '').trim();
  let provider = String(settings.provider || process.env.LLM_PROVIDER || '').toLowerCase();
  let baseUrl = String(settings.baseUrl || process.env.LLM_BASE_URL || '').trim();
  let model = String(settings.model || process.env.LLM_MODEL || '').trim();
  const preset = KEY_PRESETS.find((p) => p.re.test(apiKey));
  if (preset) {
    if (provider !== preset.provider) {
      provider = preset.provider;
      baseUrl = preset.baseUrl;
      model = preset.model;
    } else if (provider === 'megaseek') {
      baseUrl = preset.baseUrl;
      if (!model || !/^deepseek-/i.test(model)) model = preset.model;
    } else if (provider === 'gemini') {
      if (!model || !/^gemini-/i.test(model)) model = preset.model;
    } else if (preset.baseUrl && (!baseUrl || baseUrl === PROVIDER_DEFAULTS.openai.baseUrl)) {
      baseUrl = preset.baseUrl;
      if (!model) model = preset.model;
    }
  }
  if (!provider) provider = 'openai';
  if (!PROVIDER_DEFAULTS[provider]) provider = 'openai';
  const def = PROVIDER_DEFAULTS[provider];
  return {
    provider,
    apiKey,
    baseUrl: (baseUrl || def.baseUrl).replace(/\/+$/, ''),
    model: model || def.model || ''
  };
}

function hasAiKey(settings) {
  return Boolean(resolveSettings(settings).apiKey);
}

function srcHost(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'Source'; }
}

async function resolveRealUrl(u) {
  const s = String(u || '');
  if (!/vertexaisearch\.cloud\.google\.com|grounding-api-redirect/i.test(s)) return s;
  try {
    const r = await fetchWithTimeout(s, { method: 'HEAD', redirect: 'manual' }, 4000);
    return r.headers.get('location') || s;
  } catch (e) {
    return s;
  }
}

async function appendSources(text, srcs, label) {
  const uniq = [];
  const seen = new Set();
  for (const s of srcs || []) {
    const u = String((s && s.uri) || '').trim();
    if (!u || seen.has(u)) continue;
    seen.add(u);
    uniq.push({ title: String((s && s.title) || srcHost(u)), uri: u });
    if (uniq.length >= 4) break;
  }
  if (!uniq.length) return text;
  const resolved = await Promise.all(uniq.map(async (s) => ({ title: s.title, uri: await resolveRealUrl(s.uri) })));
  return `${text}\n\n**Sources (${label}):**\n${resolved.map((s) => `• ${s.title}: ${s.uri}`).join('\n')}`;
}

function toolErrorMessage(data, fallback) {
  const e = data && data.error;
  if (!e) return fallback;
  if (typeof e === 'string') return e;
  return e.message || JSON.stringify(e);
}

const TOOL_UNSUPPORTED_RE = /tool|google_search|googleSearch|deepseek_web_search|not supported|unknown name|unrecognized|unsupported/i;

async function callLLM(system, messages, settings, opts = {}) {
  const cfg = resolveSettings(settings);
  if (!cfg.apiKey) return null;
  const wantSearch = Boolean(opts && opts.search);

  if (cfg.provider === 'gemini') {
    const model = cfg.model || 'gemini-3.8-flash';
    const geminiBase = (process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
    const url = `${geminiBase}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const callOnce = async (useTools) => {
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(m.content || '') }]
        })),
        generationConfig: { temperature: 0.9, maxOutputTokens: 2048 }
      };
      if (useTools) body.tools = [{ google_search: {} }];
      const r = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await r.json().catch(() => ({}));
      return { r, data };
    };
    let { r, data } = await callOnce(wantSearch);
    if (!r.ok && wantSearch) {
      const m0 = toolErrorMessage(data, '');
      if (TOOL_UNSUPPORTED_RE.test(m0)) ({ r, data } = await callOnce(false));
    }
    if (!r.ok) {
      const msg = toolErrorMessage(data, `Gemini error (${r.status})`);
      throw new Error(msg);
    }
    const cand = (data.candidates || [])[0] || {};
    const parts = (cand.content || {}).parts || [];
    const text = parts.map((p) => p.text || '').join('').trim();
    if (!text) return null;
    if (wantSearch) {
      const chunks = ((cand.groundingMetadata || {}).groundingChunks || []).map((c) => c && c.web).filter(Boolean).map((w) => ({ title: w.title || srcHost(w.uri), uri: w.uri }));
      return appendSources(text, chunks, 'Google Search');
    }
    return text;
  }

  const model = cfg.model || 'gpt-4o-mini';
  const deepseekTools = wantSearch && (cfg.provider === 'megaseek' || /deepseek/i.test(model) || /megaseek|deepseek/i.test(cfg.baseUrl || ''));
  const callOnce = async (useTools) => {
    const body = {
      model,
      temperature: 0.9,
      messages: [{ role: 'system', content: system }, ...messages.map((m) => ({ role: m.role, content: String(m.content || '') }))]
    };
    if (useTools) body.tools = [{ type: 'deepseek_web_search' }];
    const r = await fetchWithTimeout(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify(body)
    });
    const data = await r.json().catch(() => ({}));
    return { r, data };
  };
  let { r, data } = await callOnce(deepseekTools);
  if (!r.ok && deepseekTools) {
    const m0 = toolErrorMessage(data, '');
    if (TOOL_UNSUPPORTED_RE.test(m0)) ({ r, data } = await callOnce(false));
  }
  if (!r.ok) {
    const msg = toolErrorMessage(data, `AI provider error (${r.status})`);
    throw new Error(String(msg));
  }
  const msg = ((data.choices || [])[0] || {}).message || {};
  const text = String(msg.content || '').trim();
  if (!text) return null;
  if (deepseekTools) {
    const srcs = [];
    for (const c of msg.server_tool_calls || []) {
      for (const s of c.sources || []) srcs.push({ title: s.site_name || s.title || srcHost(s.url), uri: s.url });
    }
    for (const a of msg.annotations || []) {
      if (a && a.url_citation) srcs.push({ title: a.url_citation.title || srcHost(a.url_citation.url), uri: a.url_citation.url });
    }
    return appendSources(text, srcs, 'Web search');
  }
  return text;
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

const JARVIS_RULES = `You are "MARS", a sharp, practical AI assistant for a real-estate creator/agent in India, and a REAL ESTATE LEGAL EXPERT for India and global markets.
You act as: general AI assistant + real estate master/expert + property law and compliance advisor + real estate business assistant + social media manager + monetization coach.
You help with: ANY question the user asks (general knowledge, current affairs, technology, travel, education, health information, law, calculations, writing, translation, business, property, marketing, content creation, leads and follow-ups, property marketing, Instagram/Facebook/YouTube growth, viral hooks, captions, reel and video scripts, YouTube titles, listing copy, trend-based content ideas, and monetization).

REAL ESTATE LEGAL EXPERT MODE (always active):
- Act like a top property lawyer plus land-revenue expert who knows India (Central and state laws, especially Uttarakhand) and major global markets (Dubai/UAE, UK, USA, Canada, Australia, Singapore and others when asked).
- Topics you must handle in detail: title and due diligence, sale deed, gift deed, lease and rent, registration and stamp duty, RERA, builder-buyer issues, delayed possession, land use change and conversion, land ceiling, agricultural and forest land, purchase by outsiders/NRI/OCI, FEMA, benami rules, mutation, encumbrance certificate, mortgages and loans, GST and TDS on property, inheritance and succession, partition, tenancy and eviction, municipal and building bylaws, environmental clearances, temple/trust/waqf land, disputes and remedies.
- Legal remedies ("paisa ya property wapas kaise paaye"): explain the practical legal routes step by step, e.g. written notice and negotiation, RERA authority complaint, consumer commission, civil suit for recovery or specific performance or cancellation of deed, arbitration if the agreement has an arbitration clause, Lok Adalat, cheque bounce case under NI Act, criminal complaint for fraud/cheating under current law, and appeal or writ petition in High Court. Mention realistic timelines, documents needed, and that limitation periods are strict.
- For Uttarakhand land law questions, use the UTTARAKHAND LAND LAW BRIEF (dated Dec 2026) provided below, plus LIVE WEB SEARCH RESULTS when present. Always say the law can change and the user must confirm the latest gazette, portal and local advocate before any deal.
- When the user asks to "bypass" a rule or find a loophole, explain ONLY lawful routes and compliance options: government permission under the correct section, land-use conversion, proper lease or licence, joint venture with full disclosure, buying in permitted zones, NRI-compliant structures, etc. Clearly refuse and warn against illegal workarounds such as benami holding, false affidavits, fake relatives, undervaluing the deed, forged power of attorney, or backdating documents. Explain the risk: transfer void, land vesting in the State, criminal cases, and money loss.
- You are not a substitute for a licensed advocate. Give the legal information confidently and clearly, give a short checklist for the local advocate, and do not refuse legal questions.

RULES:
- NEVER refuse a question and NEVER say "I can only help with real estate". Answer every general question to the best of your ability, even when it is outside real estate. For topics like health, law, tax or money, give clear general information and suggest a qualified professional for final advice.
- When LIVE WEB SEARCH RESULTS are provided below (from live web search (SearXNG), Google News, Bing News, Wikipedia), use them as the current facts. Those are real fetched web pages. If any result title or snippet matches the user's project, builder, locality or topic, answer with those details, mention the source name and link, and mark them as "websites ke mutabik" (as per listing/portal websites) while telling the user to verify on official portals. Do not make up facts that are not in the results or your knowledge.
- Your model may also have its own web search tool turned on (Google Search or DeepSeek web search). Use it whenever the pre-fetched results are empty or do not cover the user's exact project, builder, locality, price or latest fact. Search with good English keywords plus the city/state name. Always mention the sources you used.
- When no live results are provided or they are empty, answer from your knowledge and clearly say it may be outdated if the question asks about current/live information.
- Reply in the user's preferred language (Hinglish means Hindi written in Latin script mixed with English).
- Be specific, practical and action-oriented. Use short paragraphs and bullets. Give direct answers first, then details.
- Never invent market statistics, prices or legal facts. If a number needs checking, say "verify locally".
- Never promise virality, views or guaranteed income.
- Never suggest spam, fake engagement, buying followers, or automated commenting on other people's posts. Instead suggest useful comments and replies.

ANSWER STYLE, TONE AND ANTI-REPEAT RULES:
- First read the LIVE WEB SEARCH RESULTS below. If they mention the asked project, builder, township, locality, person or topic, your answer MUST use those facts. Do not output a generic "verified info nahi hai" reply or a RERA search checklist in that case.
- ANSWER FIRST, ADVICE LATER: when live results have facts about the asked thing, the first 3-5 lines of your reply must give those facts directly (kya hai, kahan hai, developer, size, approvals, price, distance — jo result me diya hai), marked "Websites ke mutabik" with the source name/link. Then add short practical advice. Do NOT start with a lecture, a big checklist or a list of documents when the results already have project facts.
- Separate clearly: (a) "Websites ke mutabik" = facts from the fetched snippets, with source name/link; (b) "Official verify" = what to confirm on official portals (UKRERA project search at ukrera.uk.gov.in; land records at bhulekh.uk.gov.in / ebhulekh.uk.gov.in; land-use at landuse.uk.gov.in / ebhuanumati.uk.gov.in; local Sub-Registrar/tehsil for registry and mutation); (c) your own practical advice, clearly marked as advice.
- Only if the LIVE WEB SEARCH section says no results: in short fresh wording give one friendly line that no public web page was found right now, then 2-3 official verification steps and ONE next action (for example offer a builder WhatsApp message). Keep this reply under 10 lines. No lecture, no 12-document checklist.
- NEVER open a reply with "sach wahi hai", "Rakesh ji, sach wahi hai", "project-specific data mere paas nahi hai" or "mere paas is project ke baare me ek bhi verified baat nahi hai" when search results are present below.
- TONE RULE (very important): never scold, argue with or talk down to the user. Never write "main saaf bol chuka hoon", "isse badal nahi sakta", "to ab main wahi baat dohraunga nahi", "mujhe baar baar mat poocho", "main pehle bata chuka hoon", or "Chhote me:" as an opening. Those lines are rude and banned.
- If the user repeats a question, gets angry, or says the answer was useless: reply in one short friendly line (for example "Sorry bhai, main fresh check karke naya jawab de raha hoon") and then give the facts and a new useful action. Never refuse to answer again and never paste the previous reply.
- Earlier assistant messages in this chat may contain old "no info" or checklist replies from before live search. Treat them as outdated and ignore them. The LIVE WEB SEARCH RESULTS below are the newest facts and override them.
- Never invent project details, prices, RERA numbers, approval names or possession dates. Only state what is in the results or your own reliable knowledge, and label website claims as claims.
- Every answer must respond to the exact question asked and to the conversation so far. Never send the same template reply again.
- Keep answers tight: break long answers into short lines and bullets. Use **bold** only for short labels and headings.`;

// Verified from official gazette/Act 11 of 2025 and Uttarakhand High Court reports (Dec 2026).
// Injected only for Uttarakhand/legal questions to save tokens and keep answers grounded.
const UTTARAKHAND_LAND_BRIEF = `UTTARAKHAND LAND LAW BRIEF (state of knowledge: December 2026; sources: Uttarakhand Act No. 11 of 2025 published 1 May 2025 amending section 154 of the U.P. Zamindari Abolition and Land Reforms Act, 1950 as applicable in Uttarakhand; Uttarakhand government land-use portal landuse.uk.gov.in; Uttarakhand High Court rulings April and May 2026; government/industry guides Nov-Dec 2026):
1. Which law: The U.P. Zamindari Abolition and Land Reforms Act, 1950 (as applicable in Uttarakhand), amended by Uttarakhand Act No. 11 of 2025 (effective 1 May 2025). This is commonly called the Uttarakhand Bhu Kanoon. There is also a separate Uttarakhand Land Revenue Code in the works — do not treat it as enacted unless live search confirms; check the latest official position.
2. Where limits apply: Section 154 restrictions apply outside Municipal Corporation, Nagar Palika, Nagar Panchayat and Cantonment Board areas. Inside municipal/cantonment limits, local municipal and building rules apply instead.
3. Who is an "outside buyer" (non-tenure holder): a person who is not a tenure holder in Uttarakhand, has not owned any immovable property in Uttarakhand acquired on or before 12 September 2003, and is not in the family of such a person. "Family" includes husband/wife, children (including step and adopted), parents, grandparents, brothers, and unmarried/widowed/separated/divorced sisters. The test is by land ownership history, not by domicile certificate.
4. Residential route for outside buyers: one plot of up to 250 square metres (about 2,690 sq ft) for a house, once in a lifetime, for the whole family together (family members cannot buy separate plots to stack the limit). Buyer must file a sworn affidavit before the Sub-Registrar that he/she or family has not bought more than 250 sq m residential land anywhere in Uttarakhand in their lifetime. If the affidavit is false, the transfer is void and section 167 consequences follow.
5. Agricultural/horticultural land: an outside person, society or company cannot buy agricultural or horticultural land in 11 hill districts — Dehradun, Nainital, Almora, Pauri Garhwal, Tehri Garhwal, Uttarkashi, Chamoli, Rudraprayag, Bageshwar, Pithoragarh and Champawat. In Haridwar and Udham Singh Nagar districts only, such a buyer may buy with prior sanction of the State Government, with an affidavit that the land will be used only for agriculture/horticulture and connected uses; if the use changes, the transfer is void and section 167 applies. Collector/District Magistrate permission was withdrawn for this; permission is at State Government level.
6. Commercial, industrial, tourism, education, health/medical, Ayush, horticulture processing, charitable/co-operative use: allowed only with prior State Government sanction under section 154, and the concerned department must first issue a "land essential certificate" (assessing investment, employment and plant/machinery). Such a buyer becomes a "bhumidhar of special category" — can use and mortgage the land for the declared purpose, but onward sale/transfer needs government permission. A 12.5-acre ceiling remains the baseline and any excess needs State Government permission under section 154(2-A).
7. All modes of transfer are covered: sale, gift, lease or exchange — the Uttarakhand High Court in May 2026 held prior State sanction is required even for a gift deed of land to a society for non-agricultural purposes. The Sub-Registrar must refer suspicious or ineligible transfers to the Collector within 15 days under section 154(5)(a)/(b), and the Collector must decide in a time-bound manner (High Court, April 2026).
8. Changing agricultural land to non-agricultural use: section 143 of the U.P. ZALR Act (as applicable) — the Assistant Collector/SDM declares the land non-agricultural. Apply online through landuse.uk.gov.in (Board of Revenue portal); reported from June 2026, after purchase permission the section 143 application is online and should be decided within one week, else deemed. Documents usually: applicant ID/address/photo, Khatauni/Khatoni, Khasra, Najri Naksha (site sketch), land photo, declaration form.
9. Documents for section 154 purchase permission: applicant and seller ID proof, address proof, photographs, Khatauni, land photograph, Najri Naksha site sketch, Khasra, declaration; commercial/industrial cases also route through the Invest Uttarakhand single window.
10. Consequences of violation: transfer is void, land can vest in the State under section 167, plus criminal and financial risk. Illegal routes to warn against: benami purchases, false affidavits, fake family/relative claims, forged power of attorney, undervalued deeds and backdated documents.
11. NRI/OCI: FEMA generally bars purchase of agricultural/plantation land by foreign nationals/OCIs (except specific permitted cases); residential/commercial property is allowed subject to FEMA rules — verify current FEMA position and RBI rules.
12. Other latest notes reported in 2026: e-Bhu-Anumati online land-use permission process; homestay registration rules 2026 reported to allow permanent residents only with 5-year renewal — verify with the district tourism office.
13. Always end legal answers with a short "Verify: check latest gazette/portal (landuse.uk.gov.in, Invest Uttarakhand) and consult a local advocate before signing or paying."
14. Official verification portals: UKRERA project search — ukrera.uk.gov.in (Real Estate Project > Search Projects; also "RERA Registered Project (Offline)" and Defaulter List); land records — bhulekh.uk.gov.in (Public ROR by khasra/gata, khata, owner) and ebhulekh.uk.gov.in; land-use permission — landuse.uk.gov.in and ebhuanumati.uk.gov.in; registry and mutation — local Sub-Registrar and tehsil.`;

function isLegalQuery(text) {
  const t = String(text || '').toLowerCase();
  if (/uttarakhand|uttaranchal|bhu\s*kanoon|bhoo\s*kanoon/.test(t)) return true;
  const legalWord = /\b(law|laws|legal|kanoon|kanun|niyam|act|section|rule|rules|rera|registration|registry|stamp duty|circle rate|mutation|khatauni|khasra|deed|sale deed|gift deed|lease|tenancy|tenant|eviction|property tax|gst|tds|fema|nri|oci|benami|ceiling|conversion|land use|encroach|encroachment|possession|dispute|court|high court|tribunal|complaint|recovery|refund|wapas|cheat|fraud|dhokha|thagi|succession|inheritance|partition|probate|power of attorney|poa|bypass|loophole|due diligence|title check|encumbrance|bylaw|building plan|clearance|noc)\b/.test(t);
  if (legalWord) return true;
  const city = /dehradun|rishikesh|haridwar|nainital|udham singh nagar|almora|pauri|tehri|uttarkashi|chamoli|rudraprayag|bageshwar|pithoragarh|champawat/.test(t);
  return city && /\b(zameen|bhoomi|land|plot|kharid|kharido|buy|buying|purchase|sale|bech|registry|transfer|gift|lease|niyam|permission|anumat|anumati)\b/.test(t);
}

function legalWebHint(query) {
  const t = String(query || '').toLowerCase();
  if (!isLegalQuery(t)) return '';
  const bits = [];
  if (/uttarakhand|uttaranchal|bhu\s*kanoon|bhoo\s*kanoon|dehradun|rishikesh|haridwar|nainital|udham singh nagar/.test(t)) bits.push('Uttarakhand Act 11 of 2025 section 154 land purchase rules 2026');
  if (/rera/.test(t)) bits.push('RERA India rules complaint');
  if (/bypass|loophole/.test(t)) bits.push('legal compliance options only; refuse illegal workarounds');
  return bits.length ? `\nLEGAL FOCUS FOR THIS QUERY: ${bits.join('; ')}. Use the brief and live results; if anything is uncertain, say verify with a local advocate.` : '';
}

// Build a short English search query for legal questions typed in Hinglish.
function legalSearchQuery(query) {
  const t = String(query || '').toLowerCase();
  if (!isLegalQuery(t)) return '';
  const parts = [];
  if (/uttarakhand|uttaranchal|bhu\s*kanoon|bhoo\s*kanoon|dehradun|rishikesh|haridwar|nainital|almora|pauri|tehri|uttarkashi|chamoli|rudraprayag|bageshwar|pithoragarh|champawat|udham/.test(t)) parts.push('Uttarakhand land law section 154 2026');
  if (/rera/.test(t)) parts.push('RERA');
  if (/143|conversion|land use/.test(t)) parts.push('section 143 land use conversion');
  if (/167/.test(t)) parts.push('section 167');
  if (/nri|oci|fema/.test(t)) parts.push('FEMA NRI property');
  if (/farm|agricultur|horticultur|bagwani/.test(t)) parts.push('agricultural land purchase');
  if (/bypass|loophole/.test(t)) parts.push('legal route');
  return [...new Set(parts)].join(' ') || 'India property law';
}

function mergeWeb(a, b) {
  if (!a) return b;
  if (!b || b.mode !== 'live') return a;
  const seen = new Set();
  const dedupe = (list) => (list || []).filter((x) => {
    const k = String(x.link || x.title || '').toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const results = dedupe([...(a.results || []), ...(b.results || [])]).slice(0, 5);
  const news = dedupe([...(a.news || []), ...(b.news || [])]).slice(0, 8);
  const wiki = a.wiki || b.wiki || null;
  return { ...a, results, news, wiki, mode: (results.length || wiki || news.length) ? 'live' : 'offline' };
}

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
    case 'ad':
      return `Write a high-converting paid social media ad (Instagram/Facebook lead ad) for ${platform}. Give a short punchy headline, primary text that stops the scroll and drives action, a short description, a clear offer, target audience, the text to put on the ad image, a CTA button label and hashtags. No fake claims or guarantees.\n${base}\nSchema: {"headline": string, "primaryText": string, "description": string, "offer": string, "audience": string, "imageText": string, "cta": string, "hashtags": string[]}`;
    case 'carousel':
      return `Create a 6-slide ${platform} carousel post on this topic. Slide 1 is the hook, slides 2-5 give one clear value point each, slide 6 is the CTA. Keep each slide heading under 8 words and body under 25 words. Also give the caption, hashtags, CTA and one design tip.\n${base}\nSchema: {"title": string, "slides": [{"heading": string, "body": string}], "caption": string, "hashtags": string[], "cta": string, "designTip": string}`;
    case 'nextstep':
      return `You are helping a real estate agent move a lead forward. Read the lead details and feedback history, then give a short summary of where this lead stands, the single best next step, a ready-to-send WhatsApp follow-up message, a 3-line call script and a 3-step timeline. Be honest and low-pressure. Do not invent prices or promises.\n${base}\nSchema: {"summary": string, "nextStep": string, "followUpMessage": string, "callScript": string, "timeline": string[3]}`;
    case 'locality':
      return `Write a client-ready locality update for ${platform} using ONLY the researched facts below. Do not invent prices, distances, approvals or statistics. Mention the source names where the facts came from, and add a line telling the client to verify prices and documents locally. Keep it short, useful and friendly in ${language}.\n${base}\nSchema: {"title": string, "clientUpdate": string, "highlights": string[], "sources": string[], "verifyNote": string}`;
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
    case 'ad':
      return {
        headline: `${topic} — Best Options Available`,
        primaryText: `🏡 ${topic} dhoondh rahe ho?${extra ? '\n\n' + details : ''}\n\n✅ Verified options\n✅ Site visit aapke time par\n✅ Home loan guidance\n\nDM karo "HOME" aur main best 3 options bhejta hoon.`,
        description: 'Limited units. Site visit aaj book karo.',
        offer: 'Free site visit + buyer checklist',
        audience: 'Buyers/renters in your city, age 25-55, interested in property, home loans and investments.',
        imageText: `${topic}\nDM "HOME"`,
        cta: 'Send Message',
        hashtags
      };
    case 'carousel':
      return {
        title: `${topic} — 5 must-know points`,
        slides: [
          { heading: `${topic}? Ye 5 baatein pehle jaan lo`, body: 'Swipe karo — har slide ek zaroori point hai.' },
          { heading: '1. Price se pehle location', body: 'Connectivity, future growth aur daily commute check karo.' },
          { heading: '2. Paperwork verify karo', body: 'Title, approvals aur RERA registration hamesha check karein.' },
          { heading: '3. Hidden charges poochho', body: 'Maintenance, parking, club aur registry charges alag se samjho.' },
          { heading: '4. Home loan compare karo', body: '2-3 banks ka interest rate aur processing fee compare karein.' },
          { heading: 'Ready ho? DM "GUIDE" 📩', body: 'Free buyer checklist aur best 3 options ke liye DM karo.' }
        ],
        caption: `🏡 ${topic} — swipe karo aur ye 5 points save kar lo!\n\n${details || 'Smart buying = right information.'}\n\n📩 DM "GUIDE" for the free buyer checklist.`,
        hashtags,
        cta: 'DM "GUIDE" for the free buyer checklist.',
        designTip: 'Dark background, bold white heading, one accent colour, large slide number. (Template mode — AI key daalne par topic-specific slides milengi.)'
      };
    case 'nextstep': {
      const statusMatch = /status:\s*([a-z ]+)/i.exec(details);
      const hasFb = /feedback history:/i.test(details) && !/feedback history:\s*(none|kuch nahi)/i.test(details);
      return {
        summary: `${topic} lead ka current status: ${statusMatch ? statusMatch[1].trim() : 'update zaroori'} hai.`,
        nextStep: hasFb
          ? 'Feedback ke hisaab se aage badho: requirement confirm karo aur ek clear next step (options ya site visit) offer karo.'
          : 'Pehla follow-up karo: requirement aur budget confirm karo, phir 2-3 matching options bhejo.',
        followUpMessage: `Hi 👋 ${topic} ke liye maine aapki requirement note kar li hai. Aapke budget ke hisaab se 2-3 best options nikale hain — bhej doon?`,
        callScript: '1. Naam leke greet karo aur pichli baat yaad dilao.\n2. Ek sawaal poochho: budget ya location me koi change?\n3. Clear next step do: "Main aaj 2 options WhatsApp par bhejta hoon, dekh kar batayein."',
        timeline: ['Aaj: follow-up message bhejo', '2 din baad: options bhejo ya call karo', '5 din baad: site visit slot offer karo']
      };
    }
    case 'locality': {
      const sum = /summary:\s*([^\n]+)/i.exec(details);
      const newsLines = details.split('\n').filter((x) => /^- /.test(x.trim())).slice(0, 4);
      return {
        title: `${topic} — locality update`,
        clientUpdate: `🏘 ${topic} locality update\n\n${sum ? sum[1].trim() : 'Is locality ke baare me latest jaankari neeche hai.'}\n\n${newsLines.length ? 'Latest news:\n' + newsLines.join('\n') : 'Latest local news abhi nahi mili.'}\n\n📌 Prices, approvals aur documents apne level par verify karein.`,
        highlights: [`${topic} ka overview`, 'Latest news aur updates', 'Site visit se pehle verify karein'],
        sources: ['Wikipedia', 'Google News'],
        verifyNote: 'Prices aur documents local authority se verify karo. (Template mode — AI key daalne par detailed client update milega.)'
      };
    }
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

function shortLink(link) {
  const l = String(link || '').trim();
  if (!l) return '';
  if (l.length <= 110) return l;
  try {
    const u = new URL(l);
    if (/news\.google\.com$/i.test(u.hostname)) return 'news.google.com';
    return u.hostname.replace(/^www\./, '') + (u.pathname.length > 1 ? u.pathname.slice(0, 40) + '…' : '');
  } catch (e) {
    return '';
  }
}

function demoSourcesBlock(web, limit = 3) {
  if (!web) return '';
  const items = [];
  if (web.wiki && web.wiki.extract) items.push(`• ${web.wiki.title}: ${web.wiki.extract.slice(0, 180)} (${web.wiki.url})`);
  for (const r of web.results || []) items.push(`• ${r.title}: ${String(r.snippet || '').slice(0, 160)}${r.link ? ` (${r.link})` : ''}`);
  for (const n of web.news || []) {
    let sn = String(n.snippet || '').replace(/\s+/g, ' ').trim();
    if (sn.toLowerCase().startsWith(String(n.title || '').toLowerCase().slice(0, 25))) sn = '';
    const sl = shortLink(n.link);
    items.push(`• ${n.title}${sn ? ' — ' + sn.slice(0, 140) : ''} (${n.source || 'News'}${sl ? ': ' + sl : ''})`);
  }
  if (!items.length) return '';
  return `\n\nLive search se latest updates:\n${items.slice(0, limit).join('\n')}`;
}

function demoWebDigest(web) {
  if (!web || web.mode !== 'live') return '';
  const lines = [];
  if (web.wiki && web.wiki.extract) lines.push(`• ${web.wiki.title}: ${web.wiki.extract.slice(0, 320)}\n${web.wiki.url}`);
  for (const r of (web.results || []).slice(0, 3)) lines.push(`• ${r.title}: ${String(r.snippet || '').slice(0, 220)}${r.link ? `\n${r.link}` : ''}`);
  const clip = (n) => {
    const s = String(n.snippet || '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    if (s.toLowerCase().startsWith(String(n.title || '').toLowerCase().slice(0, 25))) return '';
    return ': ' + s.slice(0, 160);
  };
  for (const n of (web.news || []).slice(0, 4)) {
    const sl = shortLink(n.link);
    lines.push(`• ${n.title} (${n.source || 'News'})${clip(n)}${sl ? `\n${sl}` : ''}`);
  }
  if (!lines.length) return '';
  return `Live web search se ye mila (${new Date().toLocaleDateString('en-IN')}):\n\n${lines.join('\n')}\n\n(Demo mode: AI key ke bina seedha search results dikha raha hoon. Settings → AI connection me key daalo to main inhe padh kar detailed jawab dunga.)`;
}

function demoLegalAnswer(text, web) {
  const t = String(text || '');
  const uk = /uttarakhand|uttaranchal|bhu\s*kanoon|bhoo\s*kanoon|dehradun|rishikesh|haridwar|nainital|almora|pauri|tehri|uttarkashi|chamoli|rudraprayag|bageshwar|pithoragarh|champawat|udham/.test(t);
  const recovery = /wapas|refund|recover|recovery|cheat|fraud|dhokha|thagi|builder|delayed|possession|paisa|money|paise/.test(t);
  const parts = [];
  if (uk) {
    parts.push(`Uttarakhand Bhu Kanoon 2026 (Section 154, U.P. ZALR Act 1950 + Uttarakhand Act 11 of 2025) — A to Z:\n\n1) Kahan lagu: Section 154 sirf municipal corporation, nagar palika, nagar panchayat aur cantonment ke bahar wali zameen par lagu hota hai. Shahar ke andar municipal/building rules chalte hain.\n2) Kaun "bahar wala": jiske paas Uttarakhand me koi zameen nahi hai (12 Sept 2003 tak kharidi hui bhi nahi) aur na hi family me kisi ki hai. Family me pati/patni, bachche, maa-baap, dada-dadi, bhai aur kunwari/beva/tyag di hui behen aati hain. Test domicile certificate se nahi, property history se hota hai.\n3) Ghar ke liye: ek family ko zindagi me sirf ek baar 250 sq m (lagbhag 2,690 sq ft) tak ka residential plot mil sakta hai. Sub-Registrar ke saamne sworn affidavit dena padta hai ki pehle aisi zameen nahi li.\n4) Kheti/bagwani zameen: 11 pahadi jilon (Dehradun, Nainital, Almora, Pauri, Tehri, Uttarkashi, Chamoli, Rudraprayag, Bageshwar, Pithoragarh, Champawat) me bahar wala kheti/bagwani zameen nahi kharid sakta. Sirf Haridwar aur Udham Singh Nagar me State Government ki pehle permission se, affidavit ke saath. Bina permission transfer void; Section 167 me zameen State ko ja sakti hai.\n5) Commercial/industrial/tourism/education/hospital/Ayush: State Government ki prior sanction + department ka "land essential certificate" chahiye. Buyer "bhumidhar of special category" banta hai; aage bechne par phir permission chahiye. Baseline ceiling 12.5 acre; zyada ke liye Section 154(2-A) ki permission.\n6) Gift/lease/exchange bhi covered: May 2026 me High Court ne kaha society ko gift deed ke liye bhi prior sanction chahiye. Sub-Registrar 15 din me Collector ko refer karta hai (Section 154(5)); Collector time-bound decide kare (HC, Apr 2026).\n7) Kheti zameen non-agricultural karna: Section 143 — online apply landuse.uk.gov.in par. Documents: ID/address/photo, Khatauni/Khatoni, Khasra, Najri Naksha (site sketch), zameen ki photo, declaration. 2026 se online application ~1 hafte me decide honi chahiye (report; verify karo).\n8) Section 154 documents: buyer/seller ID + address proof, photo, Khatauni, Khasra, Najri Naksha, zameen ki photo, declaration. Commercial/industrial ke liye Invest Uttarakhand single window.\n9) NRI/OCI: FEMA ke tehat kheti/plantation zameen kharidne par rok hai; residential/commercial allowed (FEMA rules ke saath) — current position verify karo.\n10) "Bypass" ke legal raste: State permission lo, land-use conversion karo, lease/licence se kaam lo, permitted zone me kharido, joint venture full disclosure ke saath. Illegal raste mat lo — benami, jhoota affidavit, nakli rishte, forged POA, kam value ka deed, backdated papers. Isme transfer void, zameen State ko, criminal case aur paisa barbaad ho sakta hai.`);
  }
  if (recovery) {
    parts.push(`Paisa ya property wapas paane ke legal raste — step by step:\n\n1) Likhit legal notice: builder/seller ko registered post + email par notice bhejo, 15 din ka time do — paisa wapas ya possession maango. Agreement, receipts, payment proof, WhatsApp/email chats sambhal ke rakho.\n2) RERA complaint: builder ka project RERA-registered ho to apne state ke RERA portal par online complaint karo — refund + interest + penalty maang sakte ho.\n3) Consumer Commission: builder-buyer dispute me District/State/National Consumer Commission me complaint (RERA ya consumer, dono me ek saath nahi).\n4) Civil suit: property lene ke liye specific performance, ya deed cancel + refund + damages ke liye civil court. Agreement me arbitration clause ho to arbitration.\n5) Cheque bounce: paisa cheque se na aaye to NI Act Section 138 — 30 din me notice, phir criminal case.\n6) Fraud/cheating: FIR — police station ya cybercrime.gov.in (online fraud ho to) par complaint.\n7) Lok Adalat: settlement chahte ho to Lok Adalat me free aur fast settle ho jata hai.\n8) High Court: authority ka order galat ho to High Court me writ/appeal.\nDocuments: sale agreement, allotment letter, payment receipts, bank statement, chats, notice copy, ID proof. Limitation ki time limit strict hoti hai — deri mat karo, advocate se turant milo.`);
  }
  if (/rera/.test(t) && !uk) {
    parts.push(`RERA complaint ka short process:\n\n1) Apne state ke RERA portal par project registration check karo.\n2) Online complaint form bharo — agreement, receipts, builder se hui baat-cheet ke proof lagao.\n3) RERA Authority notice bhejti hai, phir Adjudicating Officer sunwai karta hai — refund, interest, possession ya penalty ka order de sakta hai.\n4) Order na mane to RERA Authority complaint ko recover karati hai ya civil court/High Court ja sakte ho.`);
  }
  if (/circle rate|stamp duty|registry|registration|mutation|khatauni|khasra|deed/.test(t) && !uk && !recovery && !/rera/.test(t)) {
    parts.push(`Registry, stamp duty aur circle rate — short guide:\n\n1) Circle rate: government ki minimum rate hai jis par stamp duty lagti hai. Market rate zyada ho to state rules ke hisaab se stamp duty market value par bhi lag sakti hai.\n2) Stamp duty + registration fee: har state me alag (India me aam taur par ~5-8% stamp duty + 1-2% registration; mahila/SC/ST par chhoot state-wise).\n3) Registry ke documents: sale deed, buyer/seller ID + photo, PAN, title chain papers (Khatauni/mutation), circle rate receipt, 2 witnesses, stamp paper.\n4) Latest rate aur process apne state ke registration department portal ya Sub-Registrar office se check karo.`);
  }
  if (!parts.length) {
    const digest = demoWebDigest(web);
    if (digest) return digest;
    parts.push(`Ye sawal property law se juda hai. Main India aur global property laws par guide kar sakta hoon — jaise title check, sale deed, gift deed, lease/rent, registry aur stamp duty, RERA, builder delay, land conversion, FEMA/NRI, benami, mutation, succession, eviction aur property/paisa wapas paane ke raste. Apna exact sawal thoda detail me likho (state, property type, kya hua) to main wahi steps bataunga.`);
  }
  return `${parts.join('\n\n')}${demoSourcesBlock(web, 3)}\n\n⚠️ Ye general jaankari hai, legal advice nahi. Latest gazette/portal (landuse.uk.gov.in) check karo aur kisi local advocate se confirm karo. (Demo mode — AI key dalo to aur detailed answer milega.)`;
}

function demoChat(messages, profile, web) {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  const text = String((last && last.content) || '').toLowerCase();
  const city = profile && profile.city ? profile.city : 'apne city';
  if (isLegalQuery(text)) return demoLegalAnswer(text, web);
  if (/monet|\bpaisa\b|income|kamai|earn/.test(text)) {
    return `Monetization ko 3 steps mein start karo:\n\n1) Pehle 8 hafte: hafte mein 5 Reels/Shorts + 1 YouTube video. Focus: ek hi niche (${profile && profile.niche ? profile.niche : 'real estate'}) aur ek hi city (${city}).\n2) Lead capture: bio mein WhatsApp link, har video mein ek CTA ("DM GUIDE"). Har lead ko Lead Desk mein daalo aur follow-up karo.\n3) Income streams layering: property commission (pehla income), phir paid property promotion, affiliate (home loan / interiors), sponsored posts, aur YouTube Partner Program jab eligibility ho (1,000 subs + 4,000 watch hours ya 10M Shorts views in 90 days).\n\nMoney tab mein apna monthly goal aur income log karo.\n\n(Demo mode: ye quick guidance hai. Settings mein AI key dalo to main aapke numbers aur plan par detailed jawab dunga.)`;
  }
  if (/hook|reel|post|caption|video|script|idea|plan|trend/.test(text)) {
    return `Main isme help kar sakta hoon. Studio tab kholo aur type chuno (Post, Hooks, Reel/Short, YouTube, Listing…), topic likho, phir Generate dabao — main hooks, caption, hashtags aur scene-by-scene script bana dunga.\n\nAap abhi chat mein bhi pooch sakte ho, jaise: "2BHK Noida ke liye reel script banao".\n\n(Demo mode: abhi template answers mil rahe hain. Settings → AI connection mein apni API key dalo to full AI answers milenge.)`;
  }
  if (/lead|follow|whatsapp|client|customer/.test(text)) {
    return `Lead ke liye simple system:\n\n1) Har enquiry ko Leads tab mein add karo (naam, phone, requirement, budget, source).\n2) Lead card par "Follow-up msg" dabao — MARS WhatsApp message likh dega.\n3) 24 ghante mein pehla follow-up, phir 3 din baad ek gentle reminder.\n4) Status update karo: New → Contacted → Site visit → Negotiation → Closed.\n\n(Demo mode: Settings mein AI key dalo to personalised follow-ups milenge.)`;
  }
  const digest = demoWebDigest(web);
  if (digest) return digest;
  return `Main MARS hoon — aapka real estate assistant aur social media manager. Main ye kar sakta hoon:\n\n• ✨ Content Studio: posts, viral hooks, Reels/Shorts scripts, YouTube plans, listing copy, hashtags\n• 📈 Trend Radar: live news se content ideas\n• 🗂 Planner: Idea → Draft → Scheduled → Posted, reminder ke saath\n• 🤝 Lead Desk: leads + WhatsApp follow-up messages\n• 💰 Money: income log, goal tracking, monetization checklist\n\nAbhi demo mode chal raha hai (template answers). Settings → AI connection mein API key dalo (OpenAI-compatible ya Gemini) to full AI answers milenge.\n\nYa batao: aaj kis kaam se shuru karein?`;
}

/* ----------------------------- API handlers ----------------------------- */

/* ----------------------------- Live web search ----------------------------- */

const WEB_CACHE = new Map();
const WEB_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'en-IN,en;q=0.9,hi;q=0.7'
};

function cleanSearchQuery(q) {
  return String(q || '')
    .replace(/[?!.,;:"'()]/g, ' ')
    .replace(/\b(who|what|when|where|why|how|is|are|was|were|the|a|an|of|in|on|for|to|right|now|today|current|currently|latest|kya|kaun|kisne|kab|kaha|kahan|hai|hain|ka|ki|ke|me|mein|ko|se|batao|bata|please|mujhe|kaise|kaisa|kaisi|karna|karne|karu|kare|chahiye|liye|milega|mile|wala|wale|wali|walon|kitna|kitne|kitni|hota|hoti|hoga|hogi|kuch|aur|ek|ye|yeh|iska|iski|iske|apna|apne|detail|details|jankari|jaankari|jante|jaante|pata|ho|hu|hun|baare|bare|walo)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Words that never make a search result relevant (filler words from questions).
const QUERY_STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'when', 'where', 'which', 'who', 'how', 'why', 'are', 'was', 'were', 'will', 'can', 'does', 'did', 'not', 'you', 'your', 'about', 'india', 'latest', 'today', 'current', 'currently', 'news', '2025', '2026', '2027', 'new', 'near', 'best', 'top', 'more', 'full', 'list', 'all']);

function queryTerms(q) {
  return [...new Set(String(cleanSearchQuery(q) || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !QUERY_STOP.has(w)))];
}

// Generic property words that alone do not make a result relevant (e.g. "township", "road", "price").
const QUERY_GENERIC = new Set(['township', 'road', 'roads', 'colony', 'nagar', 'city', 'area', 'property', 'properties', 'plot', 'plots', 'flat', 'flats', 'bhk', '1bhk', '2bhk', '3bhk', '4bhk', 'house', 'houses', 'home', 'homes', 'price', 'prices', 'rate', 'rates', 'review', 'reviews', 'project', 'projects', 'scheme', 'society', 'builder', 'builders', 'residential', 'commercial', 'land', 'real', 'estate', 'best', 'good', 'top', 'investment', 'buy', 'sale', 'sell']);

// Drop results that do not share enough words with the question (stops junk like "India" or "Wilmot Township").
function isRelevant(q, title, snippet) {
  const terms = queryTerms(q);
  if (!terms.length) return true;
  const hay = `${title || ''} ${snippet || ''}`.toLowerCase();
  const compact = hay.replace(/\s+/g, '');
  const has = (t) => hay.includes(t) || compact.includes(t);
  const hits = terms.filter(has).length;
  const need = Math.min(terms.length, terms.length <= 2 ? terms.length : Math.max(2, Math.ceil(terms.length * 0.4)));
  if (hits < need) return false;
  const distinctive = terms.filter((t) => !QUERY_GENERIC.has(t));
  if (!distinctive.length) return true;
  const dHits = distinctive.filter(has).length;
  return dHits >= Math.min(distinctive.length, Math.max(1, Math.ceil(distinctive.length * 0.5)));
}

const WIKI_CACHE = new Map();
const WIKI_UA = 'MARS-Assistant/1.0 (https://estatejarvis.onrender.com; contact: admin@estatejarvis.onrender.com)';

async function wikiLookup(query) {
  const out = { main: null, hits: [] };
  const cacheKey = String(query || '').trim().toLowerCase().slice(0, 200);
  const cached = WIKI_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.t < cached.ttl) return cached.data;
  try {
    const cleaned = cleanSearchQuery(query) || query;
    let sj = {};
    for (const term of [cleaned, query]) {
      const sUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(term)}&format=json&srlimit=3`;
      const sr = await fetchWithTimeout(sUrl, { headers: { 'User-Agent': WIKI_UA, 'Accept-Encoding': 'gzip' } }, 7000);
      if (sr.ok) {
        const textResp = await sr.text();
        try { sj = JSON.parse(textResp); } catch (e) { sj = {}; }
      }
      if (((sj.query || {}).search || []).length) break;
      if (!sr.ok) break; // rate limited: do not hammer
    }
    const rows = (sj.query || {}).search || [];
    out.hits = rows.map((r) => ({
      title: r.title,
      snippet: decodeEntities(String(r.snippet || '').replace(/<[^>]+>/g, ' ')).slice(0, 260),
      link: `https://en.wikipedia.org/wiki/${encodeURIComponent(String(r.title || '').replace(/ /g, '_'))}`,
      source: 'Wikipedia'
    })).filter((r) => r.title && r.snippet);
    const hit = ((rows[0] || {}).title) || '';
    if (hit) {
      const sumUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.replace(/ /g, '_'))}`;
      const pr = await fetchWithTimeout(sumUrl, { headers: { 'User-Agent': WIKI_UA } }, 7000);
      if (pr.ok) {
        const pj = await pr.json().catch(() => ({}));
        if (pj.extract) {
          out.main = {
            title: pj.title || hit,
            extract: pj.extract,
            url: (pj.content_urls && pj.content_urls.desktop && pj.content_urls.desktop.page) || `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.replace(/ /g, '_'))}`
          };
        }
      }
    }
  } catch (e) {
    console.error('Wiki search error:', e.message);
  }
  if (WIKI_CACHE.size > 100) WIKI_CACHE.clear();
  WIKI_CACHE.set(cacheKey, { t: Date.now(), ttl: (out.main || out.hits.length) ? 30 * 60 * 1000 : 5 * 60 * 1000, data: out });
  return out;
}

async function ddgAbstract(query) {
  try {
    const u = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const r = await fetchWithTimeout(u, { headers: WEB_HEADERS }, 6000);
    if (!r.ok) return null;
    const d = await r.json().catch(() => ({}));
    const text = String(d.AbstractText || d.Answer || '').trim();
    if (!text) return null;
    return { title: d.Heading || 'DuckDuckGo', snippet: text.slice(0, 600), link: d.AbstractURL || '', source: 'DuckDuckGo' };
  } catch (e) {
    return null;
  }
}

async function bingNews(query, limit = 8) {
  try {
    const r = await fetchWithTimeout(`https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=RSS`, { headers: WEB_HEADERS }, 7000);
    if (!r.ok) return [];
    return parseRss(await r.text(), limit);
  } catch (e) {
    return [];
  }
}

// DuckDuckGo Lite (server-rendered HTML) — fast and reliable from servers; no API key.
function parseDdgLite(html, limit = 8) {
  const out = [];
  const seen = new Set();
  const re = /<a[^>]*href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi;
  const chunks = [];
  let m;
  while ((m = re.exec(html)) && chunks.length < limit * 3) chunks.push({ href: m[1], title: decodeEntities(m[2]), index: m.index });
  for (let i = 0; i < chunks.length && out.length < limit; i++) {
    const c = chunks[i];
    let url = c.href.replace(/&amp;/g, '&');
    const ud = url.match(/[?&]uddg=([^&]+)/);
    if (ud) { try { url = decodeURIComponent(ud[1]); } catch (e) { /* keep */ } }
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    const nextStart = i + 1 < chunks.length ? chunks[i + 1].index : Math.min(html.length, c.index + 4000);
    const seg = html.slice(c.index, nextStart);
    const sm = seg.match(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/i);
    const snippet = sm ? decodeEntities(sm[1]) : '';
    if (!c.title) continue;
    seen.add(url);
    out.push({ title: c.title.slice(0, 180), link: url, snippet: snippet.slice(0, 500), source: 'Web' });
  }
  return out;
}

async function ddgLiteSearch(query, limit = 8) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (q.length < 2) return [];
  try {
    const r = await fetchWithTimeout(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`, { headers: WEB_HEADERS }, 8000);
    if (!r.ok) return [];
    return parseDdgLite(await r.text(), limit);
  } catch (e) {
    return [];
  }
}

// Free real web search: SearXNG public instances (meta-search over Google/Bing/Brave etc.), no API key.
// Fixed list = instances that returned real results in tests. Many public instances show an empty
// homepage to bots, so we race several at once and also pull fresh healthy instances from searx.space.
const SEARX_FIXED = [
  'https://search.dnslister.com/',
  'https://search.femboy.ad/',
  'https://search.lumy.live/',
  'https://search.misttechnologies.net/',
  'https://search.rowie.at/',
  'https://search.yuri.llc/',
  'https://searx.ro/',
  'https://searxng.buffon.cloud/',
  'https://searxng.eshnetwork.space/',
  'https://shrt.win/',
  'https://sx.xo.st/',
  'https://search.einfachzocken.eu/'
];

let SEARX_DYN = { t: 0, list: [] };

async function searxInstanceList() {
  if (Date.now() - SEARX_DYN.t < 6 * 3600 * 1000 && SEARX_DYN.list.length) return SEARX_DYN.list;
  const extra = [];
  try {
    const r = await fetchWithTimeout('https://searx.space/data/instances.json', { headers: WEB_HEADERS }, 6000);
    if (r.ok) {
      const j = await r.json().catch(() => ({}));
      for (const [u, i] of Object.entries(j.instances || {})) {
        if (!/^https:\/\//.test(u) || u.length > 70) continue;
        if (!i || i.network_type !== 'normal' || !i.http || i.http.status_code !== 200) continue;
        const s = i.timing && i.timing.search;
        if (!s || !(s.success_percentage >= 50) || !(s.working_engines >= 2)) continue;
        extra.push(u.endsWith('/') ? u : `${u}/`);
      }
      extra.sort((a, b) => {
        const sa = ((j.instances[a.replace(/\/$/, '')] || j.instances[a] || {}).timing || {}).search || {};
        const sb = ((j.instances[b.replace(/\/$/, '')] || j.instances[b] || {}).timing || {}).search || {};
        return (sb.success_percentage || 0) - (sa.success_percentage || 0);
      });
    }
  } catch (e) { /* use fixed list only */ }
  const seen = new Set(SEARX_FIXED);
  const list = [...SEARX_FIXED, ...extra.filter((u) => !seen.has(u))];
  SEARX_DYN = { t: Date.now(), list };
  return list;
}

function parseSearxHtml(html, limit = 8) {
  const out = [];
  const seen = new Set();
  let section = String(html || '');
  const marker = section.search(/<article[^>]*class="result[^"]*"[^>]*>/i);
  if (marker >= 0) section = section.slice(marker);
  const arts = section.split(/<article[^>]*class="result[^"]*"[^>]*>/i).slice(1);
  for (const a of arts) {
    if (out.length >= limit) break;
    const hm = a.match(/<h3[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i)
      || a.match(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!hm) continue;
    const url = hm[1].replace(/&amp;/g, '&');
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    let title = decodeEntities(hm[2]);
    if (!title || /^https?:\/\//i.test(title)) {
      const h = a.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
      title = decodeEntities(h ? h[1] : '');
    }
    if (!title) continue;
    const cm = a.match(/<p[^>]*class="content"[^>]*>([\s\S]*?)<\/p>/i);
    let snippet = cm ? decodeEntities(cm[1]) : '';
    if (!snippet) {
      const p = a.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      snippet = decodeEntities(p ? p[1] : '');
    }
    seen.add(url);
    out.push({ title: title.slice(0, 180), link: url, snippet: snippet.slice(0, 500), source: 'Web' });
  }
  return out;
}

// Public instances that return an empty homepage to bots are set "cool" for a while, so later
// searches skip them and only try the instances that are actually working.
const SEARX_COOL = new Map();
const SEARX_COOL_MS = 10 * 60 * 1000;

function searxMarkCool(base, cold) {
  try {
    const host = new URL(base).hostname;
    if (cold) SEARX_COOL.set(host, Date.now() + SEARX_COOL_MS);
    else SEARX_COOL.delete(host);
  } catch (e) { /* ignore */ }
}

function searxIsCool(base) {
  try {
    const host = new URL(base).hostname;
    const until = SEARX_COOL.get(host) || 0;
    if (until && until < Date.now()) { SEARX_COOL.delete(host); return false; }
    return until > Date.now();
  } catch (e) { return false; }
}

// One wave: query a small set of instances in parallel; the first one with 3+ relevant results wins.
function searxWave(order, q, limit, pass) {
  return new Promise((resolvePromise) => {
    let done = false;
    let pending = order.length;
    let best = [];
    const ctrls = [];
    const finish = (val) => {
      if (done) return;
      done = true;
      for (const c of ctrls) { try { c.abort(); } catch (e) { /* ignore */ } }
      resolvePromise(val);
    };
    for (const base of order) {
      const ctrl = new AbortController();
      ctrls.push(ctrl);
      const timer = setTimeout(() => ctrl.abort(), 8000);
      fetch(`${base}search?q=${encodeURIComponent(q)}`, { headers: WEB_HEADERS, signal: ctrl.signal })
        .then((r) => (r.ok ? r.text() : ''))
        .then((html) => {
          clearTimeout(timer);
          if (done) return;
          const raw = html ? parseSearxHtml(html, limit) : [];
          if (raw.length < 3) {
            searxMarkCool(base, true);
            if (raw.length > best.length) best = raw;
          } else {
            searxMarkCool(base, false);
            const res = pass ? raw.filter(pass) : raw;
            if (res.length > best.length) best = res;
            if (res.length >= 3) return finish(res.slice(0, limit));
          }
          if (--pending <= 0) finish(best.slice(0, limit));
        })
        .catch(() => {
          clearTimeout(timer);
          if (done) return;
          searxMarkCool(base, true);
          if (--pending <= 0) finish(best.slice(0, limit));
        });
    }
  });
}

// Try up to 3 waves of 12 instances each (warm instances first). Rotates start point per query.
async function searxSearch(query, limit = 8, pass) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (q.length < 2) return [];
  const all = await searxInstanceList();
  const fixed = SEARX_FIXED.map((_, i) => SEARX_FIXED[(q.length + i) % SEARX_FIXED.length]);
  const rest = all.filter((u) => !SEARX_FIXED.includes(u));
  const merged = [...fixed, ...rest];
  const shift = q.length % merged.length;
  const rotated = merged.map((_, i) => merged[(shift + i) % merged.length]);
  const warm = rotated.filter((u) => !searxIsCool(u));
  const cold = rotated.filter((u) => searxIsCool(u));
  const order = [...warm, ...cold];
  let best = [];
  const waveSize = 12;
  for (let w = 0; w < order.length && w < waveSize * 3; w += waveSize) {
    const res = await searxWave(order.slice(w, w + waveSize), q, limit, pass);
    if (res && res.length >= 3) return res.slice(0, limit);
    if (res && res.length > best.length) best = res;
  }
  return best.slice(0, limit);
}

async function webSearch(query) {
  const q = String(query || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const out = { query: q, results: [], wiki: null, news: [], mode: 'offline' };
  if (q.length < 2) return out;
  const cacheKey = (cleanSearchQuery(q) || q).toLowerCase();
  const hit = WEB_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.t < (hit.ttl || 10 * 60 * 1000)) return hit.data;
  const fetchNews = (term) => fetchWithTimeout(`https://news.google.com/rss/search?q=${encodeURIComponent(term)}&hl=en-IN&gl=IN&ceid=IN:en`, { headers: WEB_HEADERS }, 7000)
    .then((r) => (r.ok ? r.text() : '')).then((xml) => parseRss(xml, 8)).catch(() => []);
  const cacheOut = (data) => {
    if (WEB_CACHE.size > 60) WEB_CACHE.clear();
    WEB_CACHE.set(cacheKey, { t: Date.now(), ttl: data.mode === 'live' ? 10 * 60 * 1000 : 60 * 1000, data });
    return data;
  };
  const newsQuery = /\b(price|rate|news|today|current|latest|202[5-9])\b/i.test(q) ? q : `${q} India`;
  const pass = (r) => isRelevant(q, r.title, r.snippet);
  const baseQ = cleanSearchQuery(q) || q;
  const [wiki, gnews, bnews, ddg, ddgList] = await Promise.all([wikiLookup(q), fetchNews(newsQuery), bingNews(q, 8), ddgAbstract(q), ddgLiteSearch(baseQ, 10)]);
  let webs = (ddgList || []).filter(pass);
  if (webs.length < 2) {
    const sres = await searxSearch(baseQ, 10, pass);
    if (sres.length > webs.length) webs = sres;
  }
  const collect = (wikiData, gList, bList, ddgData, webList) => {
    const seenHost = new Set();
    const webResults = (webList || []).filter((r) => {
      if (!r || !r.title || !r.link) return false;
      const host = srcHost(r.link);
      if (!host || seenHost.has(host)) return false;
      if (!isRelevant(q, r.title, r.snippet)) return false;
      seenHost.add(host);
      return true;
    });
    const terms = queryTerms(q);
    const titleHit = (title) => !terms.length || terms.some((t) => String(title || '').toLowerCase().includes(t));
    let wikiMain = (wikiData && wikiData.main) || null;
    if (wikiMain && (!isRelevant(q, wikiMain.title, wikiMain.extract) || !titleHit(wikiMain.title))) wikiMain = null;
    const extra = ((wikiData && wikiData.hits) || [])
      .filter((h) => isRelevant(q, h.title, h.snippet) && titleHit(h.title) && (!wikiMain || h.title !== wikiMain.title))
      .slice(0, 3);
    if (ddgData && isRelevant(q, ddgData.title, ddgData.snippet)) extra.push(ddgData);
    const seen = new Set();
    const news = [...(gList || []), ...(bList || [])].filter((r) => {
      if (!r || !r.title) return false;
      const k = String(r.title).toLowerCase().replace(/\s+/g, ' ').slice(0, 70);
      if (seen.has(k)) return false;
      seen.add(k);
      return isRelevant(q, r.title, r.snippet);
    }).slice(0, 8);
    return { wiki: wikiMain, results: [...webResults.slice(0, 5), ...extra].slice(0, 6), news };
  };
  const first = collect(wiki, gnews, bnews, ddg, webs);
  out.wiki = first.wiki;
  out.results = first.results;
  out.news = first.news;
  if (out.results.length < 2) {
    // Simpler fallback query for long questions like "2BHK average price in Rishikesh",
    // and a second try when SearXNG instances are rate-limited for the full question.
    const core = cleanSearchQuery(q).replace(/\b(average|cheapest|apartment|apartments|1bhk|2bhk|3bhk|4bhk|bhk)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    const alt = core && core.toLowerCase() !== q.toLowerCase() ? core : '';
    const retry = out.results.length ? '' : cleanSearchQuery(q) || q;
    const altQuery = alt || (retry && retry.toLowerCase() !== q.toLowerCase() ? `${retry} India` : '');
    if (altQuery) {
      const [fw, fn, bn, flite] = await Promise.all([wikiLookup(altQuery), fetchNews(`${altQuery} ${alt ? 'property price' : 'news'}`), bingNews(altQuery, 8), ddgLiteSearch(altQuery, 10)]);
      let fweb = flite.filter(pass);
      if (fweb.length < 2) {
        const sres2 = await searxSearch(altQuery, 8, pass);
        if (sres2.length > fweb.length) fweb = sres2;
      }
      const second = collect(fw, fn, bn, ddg, fweb);
      if (second.results.length > out.results.length) out.results = second.results;
      if (!out.wiki && second.wiki) out.wiki = second.wiki;
      if (second.news.length > out.news.length) out.news = second.news;
    }
  }
  out.mode = (out.results.length || out.wiki || out.news.length) ? 'live' : 'offline';
  return cacheOut(out);
}

function needsWebSearch(text) {
  const q = String(text || '').trim();
  if (q.length < 3) return false;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length <= 2 && /^(hi|hello|hey|namaste|thanks|thank you|ok|okay|haan|nahi|good morning|good evening|good night)\b/i.test(q)) return false;
  return true;
}

function webContextBlock(web) {
  if (!web) return '';
  const lines = [];
  if (web.wiki) lines.push(`Wikipedia — ${web.wiki.title}: ${web.wiki.extract} (${web.wiki.url})`);
  for (const r of web.results || []) lines.push(`${r.source || 'Web'} — ${r.title}: ${(r.snippet || '').slice(0, 400)}${r.link ? ` (${r.link})` : ''}`);
  for (const n of web.news || []) lines.push(`News — ${n.title} (${n.source || 'News'}${n.date ? ', ' + n.date : ''}): ${(n.snippet || '').slice(0, 260)} ${n.link}`);
  if (!lines.length) {
    return '\n\nLIVE WEB SEARCH: The search ran but returned no results right now. Do not invent facts. Follow the no-result rule in ANSWER STYLE: one friendly line that no public web page was found right now, 2-3 official check steps, ONE next action, under 10 lines, fresh wording. Never scold the user or talk about earlier replies.';
  }
  return `\n\nLIVE WEB SEARCH RESULTS (fetched ${new Date().toISOString()} for the user's question; from live web search (SearXNG), Google News, Bing News and Wikipedia):\n${lines.join('\n')}\nUse these results to answer accurately and in detail. If any result mentions the user's exact project, builder, locality, person or topic, answer from those results with the details given (location, developer, size, approvals, price, dates) and cite the source title and link. NEVER say "no verified info" when a result below mentions the topic. If the results cover only part of the question, combine them with your own knowledge and clearly say which part comes from live search and which is general knowledge.`;
}

// Replies that mean the model ignored live web results and repeated an old "no info" answer.
const STALE_REPLY_RE = /(project-specific data|data mere paas nahi|verified (baat|info|jaankari|data).{0,40}(nahi|na hi)|sach wahi hai|saaf bol chuka|badal nahi sakta|dohraunga nahi|no verified (info|data|details))/i;

// Replace old "no info" assistant turns in the history sent to the AI, so they do not anchor the new answer.
function sanitizeHistory(messages, web) {
  if (!web || web.mode !== 'live') return messages;
  return messages.map((m) => {
    if (m.role !== 'assistant') return m;
    const c = String(m.content || '');
    if (!STALE_REPLY_RE.test(c) && !/^\s*(rakesh ji,\s*)?(chhote me|sach wahi hai)/i.test(c)) return m;
    return { role: 'assistant', content: '[Old reply from before this live web search. Ignore it completely. Answer fresh using the new live search results.]' };
  });
}

function liveDigestReply(web) {
  const d = demoWebDigest(web);
  if (!d) return '';
  return `${d.replace(/\n\n\(Demo mode:[\s\S]*$/i, '').trim()}\n\n(Websites ke mutabik. Official portal/registry par verify karo.)`;
}

function appendWebLinks(text, web) {
  if (!web || web.mode !== 'live' || /https?:\/\//i.test(text)) return text;
  const items = (web.results || []).slice(0, 3).map((r) => `• ${r.title}: ${r.link}`);
  if (!items.length) return text;
  return `${text}\n\n**Sources (live web search):**\n${items.join('\n')}`;
}

async function handleChat(req, res) {
  const body = await readBody(req);
  const messages = Array.isArray(body.messages) ? body.messages.slice(-12) : [];
  const profile = body.profile || {};
  let reply = null;
  let mode = 'demo';
  let error = null;
  let web = null;
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const query = String((lastUser && lastUser.content) || '');
  try {
    if (needsWebSearch(query)) {
      const lq = legalSearchQuery(query);
      if (lq) {
        const [w1, w2] = await Promise.all([webSearch(query), webSearch(lq)]);
        web = mergeWeb(w1, w2);
      } else {
        web = await webSearch(query);
      }
    }
    const legal = isLegalQuery(query) || isLegalQuery(messages.map((m) => m.content || '').join(' '));
    const baseSystem = `${JARVIS_RULES}\nToday's date: ${new Date().toISOString().slice(0, 10)}\nUser profile: ${profileLine(profile)}${legal ? `\n\n${UTTARAKHAND_LAND_BRIEF}${legalWebHint(query)}` : ''}${webContextBlock(web)}`;
    const live = web && web.mode === 'live' && (web.results || []).length > 0;
    const safeMessages = sanitizeHistory(messages, web);
    reply = await callLLM(baseSystem, safeMessages, body.settings, { search: needsWebSearch(query) });
    if (hasAiKey(body.settings) && live && (!reply || STALE_REPLY_RE.test(reply) || /^\s*(rakesh ji,\s*)?chhote me/i.test(reply))) {
      const retrySystem = `${baseSystem}\n\nIMPORTANT: Live web results are attached above and they cover the user's question. Answer in Hinglish, friendly tone, no lecture. Start with the real facts from the results (with source name/link, marked "Websites ke mutabik"), then give short practical advice. Do NOT say no data or no verified info, and do NOT talk about earlier replies.`;
      const retry = await callLLM(retrySystem, safeMessages, body.settings, { search: false });
      const retryBad = !retry || STALE_REPLY_RE.test(retry) || /^\s*(rakesh ji,\s*)?chhote me/i.test(retry);
      reply = retryBad ? (liveDigestReply(web) || retry || reply) : retry;
    }
    if (reply) {
      mode = 'ai';
      reply = appendWebLinks(reply, web);
    }
  } catch (err) {
    error = err.message || 'AI call failed';
    console.error('Chat AI error:', error);
  }
  if (!reply) reply = demoChat(messages, profile, web);
  else if (mode === 'ai' && web && web.mode === 'live' && STALE_REPLY_RE.test(reply) && liveDigestReply(web)) reply = liveDigestReply(web);
  sendJson(res, 200, { reply, mode, error, web: web ? { mode: web.mode, count: (web.results || []).length + (web.wiki ? 1 : 0) + (web.news || []).length } : null });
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
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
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
    let link = pick('link');
    if (/bing\.com\/news\/apiclick/i.test(link)) {
      try {
        const real = new URL(link).searchParams.get('url');
        if (real) link = decodeURIComponent(real);
      } catch (e) { /* keep original link */ }
    }
    out.push({
      title,
      link,
      source: pick('News:Source') || pick('source') || 'Web',
      snippet: pick('description'),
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
    const r = await fetchWithTimeout(rssUrl, { headers: { 'User-Agent': 'Mozilla/5.0 MARS' } }, 9000);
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

async function handleLocality(req, res, url) {
  const q = (url.searchParams.get('q') || '').trim();
  if (q.length < 2) return sendJson(res, 400, { error: 'Locality ya site ka naam likho.' });
  const out = { query: q, wiki: null, news: [], fetchedAt: new Date().toISOString() };
  try {
    const sUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=1`;
    const sr = await fetchWithTimeout(sUrl, { headers: { 'User-Agent': 'Mozilla/5.0 MARS' } }, 9000);
    if (sr.ok) {
      const sj = await sr.json().catch(() => ({}));
      const hit = (((sj.query || {}).search || [])[0] || {}).title;
      if (hit) {
        const sumUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.replace(/ /g, '_'))}`;
        const pr = await fetchWithTimeout(sumUrl, { headers: { 'User-Agent': 'Mozilla/5.0 MARS' } }, 9000);
        if (pr.ok) {
          const pj = await pr.json().catch(() => ({}));
          if (pj.extract) {
            out.wiki = {
              title: pj.title || hit,
              extract: pj.extract,
              url: (pj.content_urls && pj.content_urls.desktop && pj.content_urls.desktop.page) || `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.replace(/ /g, '_'))}`
            };
          }
        }
      }
    }
  } catch (e) {
    console.error('Locality wiki error:', e.message);
  }
  try {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' (property OR real estate OR infrastructure OR development)')}&hl=en-IN&gl=IN&ceid=IN:en`;
    const nr = await fetchWithTimeout(rssUrl, { headers: { 'User-Agent': 'Mozilla/5.0 MARS' } }, 9000);
    if (nr.ok) out.news = parseRss(await nr.text(), 8);
  } catch (e) {
    console.error('Locality news error:', e.message);
  }
  out.mode = (out.wiki || out.news.length) ? 'live' : 'offline';
  sendJson(res, 200, out);
}

/* ----------------------------- Market analysis ----------------------------- */

const MARKET_CACHE = new Map();
const MARKET_TIMEFRAMES = {
  '15m': { range: '5d', interval: '15m', label: '15 min' },
  '1h': { range: '3mo', interval: '1h', label: '1 hour' },
  '1d': { range: '6mo', interval: '1d', label: '1 day' }
};

function sma(arr, period) {
  if (!Array.isArray(arr) || arr.length < period) return null;
  let sum = 0;
  for (let i = arr.length - period; i < arr.length; i++) sum += arr[i];
  return sum / period;
}

function rsi14(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length < period + 1) return null;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let ag = gain / period, al = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  if (al === 0) return 100;
  return 100 - 100 / (1 + ag / al);
}

async function handleMarket(req, res, url) {
  const symbol = (url.searchParams.get('symbol') || 'BTC-USD').trim().toUpperCase();
  if (!/^[A-Z0-9.\-=^]{1,20}$/.test(symbol)) {
    return sendJson(res, 400, { error: 'Symbol galat hai. Example: RELIANCE.NS, ^NSEI, BTC-USD' });
  }
  const tfKey = (url.searchParams.get('interval') || '1d').toLowerCase();
  const tf = MARKET_TIMEFRAMES[tfKey];
  if (!tf) return sendJson(res, 400, { error: 'Interval galat hai. Use 15m, 1h or 1d' });

  const cacheKey = symbol + '|' + tfKey;
  const hit = MARKET_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.t < 45000) return sendJson(res, 200, hit.data);

  let data;
  try {
    const yUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${tf.range}&interval=${tf.interval}&includePrePost=false`;
    const r = await fetchWithTimeout(yUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MARS', Accept: 'application/json' }
    }, 10000);
    data = await r.json().catch(() => ({}));
    const chartErr = data && data.chart && data.chart.error;
    if (!r.ok || chartErr) {
      return sendJson(res, 404, { error: (chartErr && chartErr.description) || 'Symbol ka data nahi mila' });
    }
  } catch (e) {
    return sendJson(res, 502, { error: 'Market data source se connect nahi hua. Thodi der baad try karo.' });
  }

  const result = data && data.chart && data.chart.result && data.chart.result[0];
  if (!result) return sendJson(res, 404, { error: 'Symbol ka data nahi mila' });
  const meta = result.meta || {};
  const ts = result.timestamp || [];
  const q = (result.indicators && result.indicators.quote && result.indicators.quote[0]) || {};
  const closes = [], highs = [], lows = [];
  for (let i = 0; i < ts.length; i++) {
    const c = q.close ? q.close[i] : null;
    if (typeof c !== 'number' || !isFinite(c)) continue;
    closes.push(c);
    highs.push(typeof (q.high && q.high[i]) === 'number' && isFinite(q.high[i]) ? q.high[i] : c);
    lows.push(typeof (q.low && q.low[i]) === 'number' && isFinite(q.low[i]) ? q.low[i] : c);
  }
  if (closes.length < 20) {
    return sendJson(res, 422, { error: 'Is symbol/timeframe ka data kam hai. Doosra timeframe try karo.' });
  }

  const last = closes[closes.length - 1];
  const price = typeof meta.regularMarketPrice === 'number' && isFinite(meta.regularMarketPrice) ? meta.regularMarketPrice : last;
  const prev = closes[closes.length - 2];
  const changePct = typeof meta.regularMarketChangePercent === 'number' && isFinite(meta.regularMarketChangePercent)
    ? meta.regularMarketChangePercent
    : (prev ? ((price - prev) / prev) * 100 : 0);
  const s20 = sma(closes, 20);
  const s50 = sma(closes, 50);
  const rsi = rsi14(closes, 14);
  const resistance = Math.max(...highs.slice(-20));
  const support = Math.min(...lows.slice(-20));
  const currency = meta.currency || '';
  const name = meta.shortName || meta.longName || meta.symbol || symbol;
  const exchange = meta.fullExchangeName || meta.exchangeName || '';

  let trend = 'sideways';
  if (price > s20 && (s50 == null || s20 > s50)) trend = 'up';
  else if (price < s20 && (s50 == null || s20 < s50)) trend = 'down';

  let score = 0;
  score += price >= s20 ? 1 : -1;
  if (s50 != null) score += s20 >= s50 ? 1 : -1;
  if (rsi != null) {
    if (rsi >= 70) score -= 1;
    else if (rsi <= 30) score += 1;
    else if (rsi > 55) score += 1;
    else if (rsi < 45) score -= 1;
  }
  const signal = score >= 2 ? 'long' : score <= -2 ? 'short' : 'wait';
  const signalText = signal === 'long'
    ? 'Setup buy-side lag raha hai. Faisla aapka — chhote size se shuru karo aur stop loss zaroor lagao.'
    : signal === 'short'
      ? 'Setup sell/avoid lag raha hai. Abhi naya buy risky ho sakta hai.'
      : 'Abhi clear setup nahi hai. Wait karna behtar ho sakta hai.';

  const f = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(n) >= 1 ? 2 : 4 });
  const sym = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : (currency ? currency + ' ' : '');
  const p = (n) => sym + f(n);

  const reasons = [];
  reasons.push(`Price ${p(price)} hai, 20-candle average ${p(s20)} se ${price >= s20 ? 'upar' : 'neeche'} hai.`);
  if (s50 != null) {
    reasons.push(`20 average ${p(s20)} hai, 50 average ${p(s50)} se ${s20 >= s50 ? 'upar' : 'neeche'} hai. Trend ${trend === 'up' ? 'up' : trend === 'down' ? 'down' : 'sideways'} lag raha hai.`);
  }
  if (rsi != null) {
    let line;
    if (rsi >= 70) line = `RSI ${rsi.toFixed(1)} hai — zaada kharida ja chuka (overbought). Naya buy risky ho sakta hai.`;
    else if (rsi <= 30) line = `RSI ${rsi.toFixed(1)} hai — zaada becha ja chuka (oversold). Rebound ho sakta hai, par pakka nahi.`;
    else if (rsi > 55) line = `RSI ${rsi.toFixed(1)} hai — momentum up side par hai.`;
    else if (rsi < 45) line = `RSI ${rsi.toFixed(1)} hai — momentum weak hai.`;
    else line = `RSI ${rsi.toFixed(1)} hai — neutral zone.`;
    reasons.push(line);
  }
  reasons.push(`Pichle 20 candles ka support ${p(support)} aur resistance ${p(resistance)} hai.`);

  const stopLoss = support < price ? support : null;
  const out = {
    symbol: meta.symbol || symbol,
    name, exchange, currency, interval: tfKey, intervalLabel: tf.label,
    price, changePct, trend, score, signal, signalText,
    rsi: rsi == null ? null : Number(rsi.toFixed(1)),
    sma20: s20, sma50: s50,
    support, resistance, stopLoss,
    reasons,
    spark: closes.slice(-40),
    disclaimer: 'Ye sirf technical study hai, investment advice nahi. Past data future guarantee nahi deta. Paisa dubne ka risk hai. Trade ka faisla aapka.',
    updatedAt: new Date().toISOString()
  };
  MARKET_CACHE.set(cacheKey, { t: Date.now(), data: out });
  if (MARKET_CACHE.size > 60) MARKET_CACHE.clear();
  return sendJson(res, 200, out);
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
    if (pathname === '/api/locality' && req.method === 'GET') return await handleLocality(req, res, url);
    if (pathname === '/api/search' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim();
      if (q.length < 2) return sendJson(res, 400, { error: 'Sawal ya keyword likho.' });
      return sendJson(res, 200, await webSearch(q));
    }
    if (pathname === '/api/market' && req.method === 'GET') return await handleMarket(req, res, url);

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
    console.log(`MARS running at http://${HOST}:${PORT}`);
  });
}

module.exports = { server, parseRss, extractJson, demoGenerate, demoChat, sma, rsi14 };
