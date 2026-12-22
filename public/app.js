/* MARS frontend — vanilla JS PWA, data stored in localStorage on this device */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const linkify = (s = '') => esc(s)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/https?:\/\/[^\s<)]+/g, (u) => {
      const tail = u.match(/[.,;:!?]+$/);
      const clean = tail ? u.slice(0, -tail[0].length) : u;
      return `<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>${tail ? tail[0] : ''}`;
    });
  const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  const pad2 = (n) => String(n).padStart(2, '0');
  const localDateStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const todayStr = () => localDateStr();
  const tomorrowStr = () => localDateStr(new Date(Date.now() + 86400000));
  const thisMonthStr = () => todayStr().slice(0, 7);
  function waNumber(phone) {
    let d = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
    if (d.length === 10) d = '91' + d;
    return d.length >= 10 && d.length <= 15 ? d : '';
  }
  const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

  const TYPE_LABELS = {
    post: 'Post', hooks: 'Hooks', reel: 'Reel/Short', youtube: 'YouTube video', listing: 'Listing',
    hashtags: 'Hashtags', followup: 'Follow-up', reply: 'Reply', ideas: 'Content plan',
    ad: 'Ad', carousel: 'Carousel'
  };
  const LEAD_STATUSES = [
    ['new', 'New'], ['contacted', 'Contacted'], ['visit', 'Site visit'],
    ['negotiation', 'Negotiation'], ['closed', 'Closed 🎉'], ['lost', 'Lost']
  ];
  const LIB_STATUSES = [['idea', 'Idea'], ['draft', 'Draft'], ['scheduled', 'Scheduled'], ['due', 'Due now'], ['posted', 'Posted']];

  const CHECKLIST = [
    { id: 'yt1', label: 'YouTube: reach 1,000 subscribers + 4,000 watch hours (or 10M Shorts views in 90 days), then apply for YouTube Partner Program.' },
    { id: 'ig1', label: 'Instagram: switch to a professional account and check eligible monetization tools (badges, gifts, bonuses) in the app.' },
    { id: 'lead1', label: 'Add a lead capture path: WhatsApp number in bio + a link to your property list.' },
    { id: 'deal1', label: 'Close at least 1 property deal per month from content leads (commission income).' },
    { id: 'deal2', label: 'Get a paid promotion or sponsorship from 1 builder / broker / home loan partner.' },
    { id: 'prod1', label: 'Create a digital product (buyer checklist / guide) and sell it with a UPI payment link.' },
    { id: 'consist1', label: 'Post 5 Reels/Shorts per week for 8 weeks without a break.' }
  ];

  const DEFAULTS = {
    settings: { provider: 'openai', apiKey: '', baseUrl: '', model: '' },
    profile: { name: '', brand: '', city: '', niche: 'Real Estate', language: 'Hinglish', platforms: 'Instagram, YouTube', goal: 50000 },
    library: [], leads: [], revenue: [], chat: [], checks: {}, fired: {},
    aiLive: false, lastAiError: ''
  };
  // Storage key is kept as the old name so existing device data stays after the MARS rename.
  const KEY = 'estatejarvis_v1';
  const WELCOME = 'Namaste! 🙏 Main MARS hoon — aapka real estate assistant aur social media manager.\n\nMain content likhta hoon (posts, ads, carousels, viral hooks, Reels/Shorts scripts, YouTube plans, listing copy), creative images banata hoon, live trends dhoondhta hoon, leads manage karta hoon aur income track karta hoon.\n\nMain India aur global real estate ka legal expert bhi hoon — RERA, registry, stamp duty, Uttarakhand Bhu Kanoon 2026, property wapas paane ke legal raste.\n\nKoi bhi sawal poochho — GK, news, tech, property, legal info — main internet se LIVE search karke jawab deta hoon, source link ke saath.\n\n🎙 Voice Center tab mein jaakar mic dabao aur bol kar command do — MARS aapke kaam khud karega.';

  function normalizeState(raw) {
    const base = JSON.parse(JSON.stringify(DEFAULTS));
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = { ...base, ...src };
    out.settings = { ...DEFAULTS.settings, ...(src.settings && typeof src.settings === 'object' ? src.settings : {}) };
    out.profile = { ...DEFAULTS.profile, ...(src.profile && typeof src.profile === 'object' ? src.profile : {}) };
    ['library', 'leads', 'revenue', 'chat'].forEach((k) => {
      if (!Array.isArray(out[k])) out[k] = [];
      out[k] = out[k].filter((x) => x && typeof x === 'object');
    });
    out.library = out.library.filter((it) => it.id && typeof it.id === 'string');
    out.leads = out.leads.filter((l) => l.id && typeof l.id === 'string');
    out.leads.forEach((l) => {
      if (!Array.isArray(l.feedback)) l.feedback = [];
      l.feedback = l.feedback.filter((f) => f && typeof f.text === 'string');
      if (typeof l.nextFollowUp !== 'string') l.nextFollowUp = '';
      if (typeof l.plan !== 'string') l.plan = '';
      if (typeof l.planMsg !== 'string') l.planMsg = '';
    });
    out.revenue = out.revenue.filter((r) => r.id && typeof r.id === 'string');
    out.chat = out.chat.filter((m) => typeof m.content === 'string');
    if (!out.checks || typeof out.checks !== 'object' || Array.isArray(out.checks)) out.checks = {};
    if (!out.fired || typeof out.fired !== 'object' || Array.isArray(out.fired)) out.fired = {};
    out.aiLive = Boolean(out.aiLive);
    if (typeof out.lastAiError !== 'string') out.lastAiError = '';
    return out;
  }

  function load() {
    try {
      return normalizeState(JSON.parse(localStorage.getItem(KEY) || '{}'));
    } catch (e) {
      return JSON.parse(JSON.stringify(DEFAULTS));
    }
  }
  let S = load();
  const followBusy = {};
  let currentTab = 'jarvis';
  let currentSub = 'create';
  let lastResult = null;
  let lastMeta = null;
  let lastMode = 'demo';
  const followups = {};
  let installPrompt = null;
  let lastMarket = null;
  let creativeData = [];
  let lastLocality = null;

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage full */ }
    updateChips();
  }

  async function api(path, body) {
    const opt = body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {};
    const res = await fetch(path, opt);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Request failed: ' + res.status));
    return data;
  }

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  async function copyText(t) {
    try {
      await navigator.clipboard.writeText(t);
      toast('Copied ✅');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = t;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('Copied ✅'); } catch (e2) { toast('Copy failed — select and copy manually'); }
      ta.remove();
    }
  }

  async function shareText(title, text) {
    if (navigator.share) {
      try { await navigator.share({ title, text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    copyText(text);
  }

  function updateChips() {
    const chip = $('#aiChip');
    if (S.lastAiError) {
      chip.textContent = 'AI error';
      chip.className = 'chip demo';
    } else if (S.aiLive) {
      chip.textContent = 'AI live';
      chip.className = 'chip live';
    } else if (S.settings.apiKey) {
      chip.textContent = 'Key set';
      chip.className = 'chip live';
    } else {
      chip.textContent = 'Demo mode';
      chip.className = 'chip demo';
    }
    const sub = $('#brandSub');
    if (sub) {
      const bits = [];
      if (S.profile.brand) bits.push(S.profile.brand);
      if (S.profile.city) bits.push(S.profile.city);
      sub.textContent = bits.length ? bits.join(' • ') : 'Real Estate AI + Social Manager';
    }
  }

  /* ----------------------------- Tabs ----------------------------- */

  function showTab(name) {
    currentTab = name;
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
    $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    if (name === 'studio') { showSub(currentSub); }
    if (name === 'leads') renderLeads();
    if (name === 'money') renderMoney();
    if (name === 'settings') fillSettings();
    if (name === 'jarvis') scrollChat();
    if (name === 'voice') { const vl = $('#voiceLog'); if (vl) vl.scrollTop = vl.scrollHeight; }
    window.scrollTo(0, 0);
  }

  function showSub(name) {
    currentSub = name;
    $$('.subtab').forEach((b) => b.classList.toggle('active', b.dataset.subtab === name));
    $('#sub-create').classList.toggle('hidden', name !== 'create');
    $('#sub-library').classList.toggle('hidden', name !== 'library');
    if (name === 'library') renderLibrary();
  }

  /* ----------------------------- Chat ----------------------------- */

  function renderChat() {
    const log = $('#chatLog');
    log.innerHTML = S.chat.map((m) => {
      if (m.role === 'user') return `<div class="msg user">${esc(m.content)}</div>`;
      let tag = '';
      if (!m.welcome && m.mode === 'demo') {
        if (m.error) tag = `<span class="tag">⚠️ AI error: ${esc(m.error)}</span>`;
        else if (S.settings.apiKey || S.aiLive) tag = '<span class="tag">Purana demo answer — us waqt AI key set nahi thi</span>';
        else tag = '<span class="tag">Demo mode — add an AI key in Settings for full AI answers</span>';
      }
      return `<div class="msg assistant ${m.mode === 'demo' && !m.welcome ? 'demo' : ''}">${linkify(m.content)}${tag}</div>`;
    }).join('') + '<div id="chatTyping" class="msg assistant hidden">MARS soch raha hai…</div>';
    scrollChat();
  }

  function scrollChat() {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  }

  let chatBusy = false;
  async function sendChat(text) {
    text = String(text || '').trim();
    if (!text || chatBusy) return '';
    chatBusy = true;
    let replyText = '';
    S.chat.push({ role: 'user', content: text });
    save();
    renderChat();
    const typing = $('#chatTyping');
    if (typing) typing.classList.remove('hidden');
    try {
      const res = await api('/api/chat', {
        messages: S.chat.slice(-12),
        settings: S.settings,
        profile: S.profile
      });
      replyText = res.reply;
      S.chat.push({ role: 'assistant', content: res.reply, mode: res.mode, error: res.error || '' });
      if (res.mode === 'ai') { S.aiLive = true; S.lastAiError = ''; }
      if (res.error) S.lastAiError = String(res.error);
      S.chat = S.chat.slice(-60);
      save();
      renderChat();
      if (res.error) toast('AI error: ' + String(res.error).slice(0, 90));
    } catch (e) {
      replyText = 'Network error: ' + e.message + '\n\nCheck that the server is running and try again.';
      S.chat.push({ role: 'assistant', content: replyText, mode: 'demo' });
      save();
      renderChat();
    } finally {
      chatBusy = false;
    }
    return replyText;
  }

  /* ----------------------------- Studio ----------------------------- */

  function fmtKey(k) {
    return String(k)
      .replace(/_/g, ' ')
      .replace(/([A-Z])/g, ' $1')
      .replace(/^./, (c) => c.toUpperCase())
      .trim();
  }

  function renderValue(v) {
    if (v == null) return '';
    if (Array.isArray(v)) {
      if (v.length && typeof v[0] === 'object') {
        return `<div class="cards">${v.map((o) => `<div class="mini-card">${Object.entries(o).map(([k, x]) => `<div class="kv"><span class="k">${esc(fmtKey(k))}</span><div>${Array.isArray(x) ? x.map((i) => `<div>• ${esc(i)}</div>`).join('') : esc(x)}</div></div>`).join('')}</div>`).join('')}</div>`;
      }
      return `<div class="chips">${v.map((x) => `<span class="pill">${esc(x)}</span>`).join('')}</div>`;
    }
    if (typeof v === 'object') {
      return Object.entries(v).map(([k, x]) => `<div class="kv"><span class="k">${esc(fmtKey(k))}</span><div>${renderValue(x)}</div></div>`).join('');
    }
    return `<p>${esc(v).replace(/\n/g, '<br>')}</p>`;
  }

  function plainText(v) {
    if (v == null) return '';
    if (typeof v === 'string' || typeof v === 'number') return String(v);
    if (Array.isArray(v)) {
      return v.map((x) => (typeof x === 'object' && x !== null ? plainText(x) : '• ' + x)).join('\n');
    }
    if (typeof v === 'object') {
      return Object.entries(v).map(([k, x]) => {
        const body = plainText(x);
        return Array.isArray(x) && x.length && typeof x[0] === 'object'
          ? `${fmtKey(k)}:\n${body}`
          : `${fmtKey(k)}: ${body}`;
      }).join('\n\n');
    }
    return String(v);
  }

  function renderResult(res) {
    const box = $('#studioResult');
    creativeData = [];
    const cb = $('#creativeBox');
    if (cb) cb.innerHTML = '';
    if (!res) {
      box.innerHTML = '<div class="empty">Fill the form and tap Generate. MARS will write hooks, captions, scripts, ads, carousels, hashtags and more.</div>';
      return;
    }
    lastResult = res.result;
    lastMode = res.mode;
    box.innerHTML = `
      <div class="result-head">
        <span class="chip ${res.mode === 'ai' ? 'live' : 'demo'}">${res.mode === 'ai' ? 'AI generated' : 'Template (demo)'}</span>
        ${res.error ? `<small class="warn">${esc(res.error)} — template shown</small>` : ''}
      </div>
      ${Object.entries(res.result).map(([k, v]) => `<div class="block"><h4>${esc(fmtKey(k))}</h4>${renderValue(v)}</div>`).join('')}
      <div class="row wrap">
        <button class="btn" data-action="copy-last">Copy</button>
        <button class="btn" data-action="share-last">Share</button>
        <button class="btn" data-action="make-creative">🎨 Creative image</button>
        <button class="btn primary" data-action="save-last">Save to Planner</button>
      </div>`;
  }

  let generating = false;
  async function runGenerate() {
    if (generating) return;
    const topic = $('#stTopic').value.trim();
    const details = $('#stDetails').value.trim();
    if (!topic && !details) {
      toast('Topic ya details likho pehle');
      $('#stTopic').focus();
      return;
    }
    const input = {
      topic,
      details,
      platform: $('#stPlatform').value,
      language: $('#stLang').value
    };
    const type = $('#stType').value;
    generating = true;
    const btn = $('#genBtn');
    btn.disabled = true;
    btn.textContent = '⏳ MARS likh raha hai…';
    try {
      const res = await api('/api/llm/generate', { type, input, settings: S.settings, profile: S.profile });
      lastMeta = { topic: topic || 'Content', type, platform: input.platform };
      if (res.mode === 'ai') { S.aiLive = true; S.lastAiError = ''; }
      if (res.error) S.lastAiError = String(res.error);
      save();
      renderResult(res);
      setTimeout(() => { const el = $('#studioResult'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
    } catch (e) {
      toast('Error: ' + e.message);
    } finally {
      generating = false;
      btn.disabled = false;
      btn.textContent = '⚡ Generate with MARS';
    }
  }

  function saveLastToLibrary() {
    if (!lastResult) return;
    const meta = lastMeta || { topic: 'Content', type: 'post', platform: 'Instagram' };
    S.library.unshift({
      id: uid(),
      title: `${TYPE_LABELS[meta.type] || meta.type}: ${meta.topic}`,
      type: meta.type,
      platform: meta.platform,
      status: 'idea',
      text: plainText(lastResult),
      scheduleAt: '',
      createdAt: new Date().toISOString()
    });
    save();
    toast('Saved to Planner ✅');
  }

  /* ----------------------------- Planner / Library ----------------------------- */

  function libCard(it) {
    const badge = it.status === 'due' ? 'due' : it.status;
    const selStatus = it.status === 'due' ? 'scheduled' : it.status;
    const label = (LIB_STATUSES.find((s) => s[0] === it.status) || ['idea', 'Idea'])[1];
    return `<div class="item" data-id="${esc(it.id)}">
      <div class="item-top">
        <div>
          <div class="item-title">${esc(it.title)}</div>
          <div class="item-meta">${esc(TYPE_LABELS[it.type] || it.type || 'Post')} • ${esc(it.platform || 'Instagram')}</div>
        </div>
        <span class="badge ${esc(badge)}">${esc(it.status === 'due' ? 'Due now' : label)}</span>
      </div>
      <div class="item-text">${esc(String(it.text || '').slice(0, 900))}${String(it.text || '').length > 900 ? '…' : ''}</div>
      <div class="item-controls">
        <select data-action="lib-status" data-id="${esc(it.id)}" aria-label="Status">
          ${LIB_STATUSES.filter((s) => s[0] !== 'due').map(([v, l]) => `<option value="${v}" ${selStatus === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select>
        <input type="datetime-local" data-action="lib-schedule" data-id="${esc(it.id)}" value="${esc(it.scheduleAt || '')}" aria-label="Schedule">
        <button class="btn" data-action="lib-copy" data-id="${esc(it.id)}">Copy</button>
        <button class="btn" data-action="lib-share" data-id="${esc(it.id)}">Share</button>
        <button class="btn danger" data-action="lib-delete" data-id="${esc(it.id)}">Delete</button>
      </div>
    </div>`;
  }

  function renderLibrary() {
    const list = $('#libraryList');
    if (!list) return;
    if (!S.library.length) {
      list.innerHTML = '<div class="panel"><div class="empty">Planner khali hai. Studio mein content banao aur "Save to Planner" dabao, ya upar quick idea add karo.</div></div>';
      return;
    }
    list.innerHTML = S.library.map(libCard).join('');
  }

  function checkDue() {
    const now = new Date();
    let changed = false;
    S.library.forEach((it) => {
      if (it.status === 'scheduled' && it.scheduleAt && !S.fired[it.id]) {
        const t = new Date(it.scheduleAt);
        if (!isNaN(t) && t <= now) {
          it.status = 'due';
          S.fired[it.id] = true;
          changed = true;
          toast(`Post karne ka time: ${it.title}`);
          try {
            if ('Notification' in window && Notification.permission === 'granted') {
              new Notification('MARS — post time!', { body: it.title });
            }
          } catch (e) { /* ignore */ }
        }
      }
    });
    S.leads.forEach((l) => {
      if (!l.nextFollowUp) return;
      if (!['new', 'contacted', 'visit', 'negotiation'].includes(l.status)) return;
      const key = 'lead-' + l.id;
      if (S.fired[key]) return;
      if (String(l.nextFollowUp) <= todayStr()) {
        S.fired[key] = true;
        changed = true;
        toast(`Follow-up due: ${l.name}`);
        try {
          if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('MARS — follow-up due!', { body: l.name + ' — ' + (l.requirement || 'lead follow-up') });
          }
        } catch (e) { /* ignore */ }
      }
    });
    if (changed) {
      save();
      if (currentTab === 'studio' && currentSub === 'library') renderLibrary();
      if (currentTab === 'leads') renderLeads();
    }
  }

  /* ----------------------------- Trends ----------------------------- */

  function localityFactsText(d) {
    const lines = [];
    if (d.wiki) lines.push(`Wikipedia (${d.wiki.title}): ${d.wiki.extract}`);
    if (d.news && d.news.length) {
      lines.push('Latest news:');
      d.news.slice(0, 6).forEach((n) => lines.push(`- ${n.title} (${n.source || 'News'})`));
    }
    const sources = [];
    if (d.wiki) sources.push('- Wikipedia: ' + d.wiki.url);
    (d.news || []).slice(0, 4).forEach((n) => { if (n.link) sources.push(`- ${n.source || 'News'}: ${n.link}`); });
    if (sources.length) lines.push('Sources:\n' + sources.join('\n'));
    return lines.join('\n');
  }

  function localityUpdateText() {
    if (!lastLocality) return '';
    const r = lastLocality.res.result || {};
    const src = [];
    if (lastLocality.d.wiki) src.push('- Wikipedia: ' + lastLocality.d.wiki.url);
    (lastLocality.d.news || []).slice(0, 4).forEach((n) => { if (n.link) src.push(`- ${n.source || 'News'}: ${n.link}`); });
    return (r.clientUpdate || plainText(r)) + (src.length ? '\n\nSources:\n' + src.join('\n') : '');
  }

  async function researchLocality(q) {
    q = String(q || '').trim();
    if (q.length < 2) { toast('Locality ka naam likho'); return null; }
    const box = $('#locResult');
    box.innerHTML = '<div class="empty">Locality research ho rahi hai… Wikipedia aur live news check ho rahe hain.</div>';
    try {
      const d = await api('/api/locality?q=' + encodeURIComponent(q));
      const facts = localityFactsText(d);
      let res;
      try {
        res = await api('/api/llm/generate', {
          type: 'locality',
          input: {
            topic: q,
            details: `Summary: ${d.wiki ? d.wiki.extract : 'Wikipedia summary nahi mili.'}\n${facts}`,
            platform: 'WhatsApp',
            language: S.profile.language
          },
          settings: S.settings,
          profile: S.profile
        });
      } catch (e) {
        res = { result: { title: q + ' — locality update', clientUpdate: facts || 'Koi data nahi mila.' }, mode: 'demo', error: e.message };
      }
      if (res.mode === 'ai') S.aiLive = true;
      lastLocality = { q, d, res };
      renderLocality();
      return res.result;
    } catch (e) {
      box.innerHTML = `<div class="warn">Locality research fail hua: ${esc(e.message)}</div>`;
      return null;
    }
  }

  function renderLocality() {
    const box = $('#locResult');
    if (!lastLocality) { box.innerHTML = ''; return; }
    const { q, d, res } = lastLocality;
    const r = res.result || {};
    const wiki = d.wiki;
    const news = d.news || [];
    box.innerHTML = `
      <div class="result-head" style="margin-top:10px">
        <strong>${esc(q)}</strong>
        <span class="chip ${d.mode === 'live' ? 'live' : 'demo'}">${d.mode === 'live' ? 'Live sources' : 'Sources nahi mile'}</span>
        <span class="chip ${res.mode === 'ai' ? 'live' : 'demo'}">${res.mode === 'ai' ? 'AI update' : 'Template update'}</span>
      </div>
      <div class="cards">
        <div class="mini-card">
          <div class="kv"><span class="k">Wikipedia</span>${wiki ? `${esc(wiki.extract)} <a href="${esc(wiki.url)}" target="_blank" rel="noopener">Source ↗</a>` : '<span class="muted">Wikipedia summary nahi mili.</span>'}</div>
        </div>
        <div class="mini-card">
          <div class="kv"><span class="k">Live news (${news.length})</span></div>
          ${news.length ? news.slice(0, 6).map((n) => `<div class="loc-news"><a href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.title)}</a> <span class="muted small">— ${esc(n.source || 'News')}</span></div>`).join('') : '<span class="muted small">Abhi koi news nahi mili. Doosra keyword try karo.</span>'}
        </div>
      </div>
      <div class="block" style="margin-top:10px"><h4>📩 Client update</h4>${renderValue(r)}</div>
      <div class="row wrap">
        <button class="btn" data-action="loc-copy">Copy update</button>
        <button class="btn primary" data-action="loc-whatsapp">📤 WhatsApp par share</button>
        <button class="btn" data-action="loc-share">Share</button>
        <button class="btn" data-action="loc-save">Save to Planner</button>
      </div>
      <p class="muted small" style="margin-bottom:0">⚠️ Sources upar diye hain. Prices, approvals aur documents khud verify karo — MARS sirf research se update banata hai.</p>`;
  }

  async function searchTrends(q, city) {
    q = (q || '').trim() || 'real estate India';
    const list = $('#trendList');
    list.innerHTML = '<div class="panel"><div class="empty">Trends load ho rahe hain…</div></div>';
    try {
      const data = await api(`/api/trends?q=${encodeURIComponent(q)}&city=${encodeURIComponent(city || '')}`);
      if (!data.items || !data.items.length) {
        list.innerHTML = `<div class="panel"><div class="empty">Koi live trend nahi mila. Try another keyword, ya network check karo. Aap phir bhi Studio mein ja kar content bana sakte ho.</div>
          <div class="row wrap"><button class="btn primary" data-action="trend-use" data-topic="${esc(q)}">✨ Use "${esc(q)}" in Studio</button></div></div>`;
        return;
      }
      list.innerHTML = data.items.map((it, i) => `<div class="item">
        <div class="item-title">${esc(it.title)}</div>
        <div class="item-meta">${esc(it.source || 'News')}${it.date ? ' • ' + esc(new Date(it.date).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })) : ''}</div>
        <div class="item-controls">
          <button class="btn primary" data-action="trend-use" data-topic="${esc(it.title)}">✨ Make content</button>
          ${it.link ? `<a class="btn" href="${esc(it.link)}" target="_blank" rel="noopener">Read</a>` : ''}
        </div>
      </div>`).join('');
    } catch (e) {
      list.innerHTML = `<div class="panel"><div class="empty">Trends load nahi hue: ${esc(e.message)}</div></div>`;
    }
  }

  /* ----------------------------- Leads ----------------------------- */

  /* ----------------------------- Market ----------------------------- */

  const SIGNALS = {
    long: ['🟢 Buy bias', 'signal-long'],
    short: ['🔴 Sell / avoid', 'signal-short'],
    wait: ['🟡 Wait', 'signal-wait']
  };

  function mktMoney(n, cur) {
    if (n == null || !isFinite(n)) return '—';
    const sym = cur === 'INR' ? '₹' : cur === 'USD' ? '$' : (cur ? cur + ' ' : '');
    const abs = Math.abs(n);
    const frac = abs >= 1000 ? 0 : abs >= 1 ? 2 : 4;
    return sym + Number(n).toLocaleString('en-IN', { maximumFractionDigits: frac, minimumFractionDigits: 0 });
  }

  function sparkSvg(vals) {
    if (!vals || vals.length < 2) return '';
    const w = 300, h = 54, pad = 4;
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = max - min || 1;
    const pts = vals.map((v, i) => {
      const x = pad + (i * (w - 2 * pad)) / (vals.length - 1);
      const y = h - pad - ((v - min) * (h - 2 * pad)) / span;
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    const up = vals[vals.length - 1] >= vals[0];
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="${up ? '#38d39f' : '#ff5d73'}" stroke-width="2" points="${pts}"/></svg>`;
  }

  function marketSizing(d) {
    const cap = Number($('#mktCapital').value) || 0;
    const rp = Number($('#mktRisk').value) || 0;
    if (!d) return '';
    if (cap <= 0) return 'Capital daalo (₹500 ya zyada).';
    if (rp <= 0) return 'Risk % daalo (jaise 1 ya 2).';
    const riskAmt = cap * rp / 100;
    const riskTxt = inr(Math.round(riskAmt * 100) / 100);
    if (d.stopLoss == null || !(d.stopLoss < d.price)) {
      return `Max risk ${riskTxt} per trade. Abhi support price ke neeche nahi hai, isliye stop-loss level khud choose karo (price se neeche).`;
    }
    const perUnit = d.price - d.stopLoss;
    const units = riskAmt / perUnit;
    const isCrypto = /-USD$/.test(d.symbol);
    if (isCrypto) {
      if (units < 0.0001) return `Max risk ${riskTxt}. Stop ${mktMoney(perUnit, d.currency)} door hai, itne capital mein position bahut chhoti hogi.`;
      return `Max risk ${riskTxt}. Entry ${mktMoney(d.price, d.currency)}, stop ${mktMoney(d.stopLoss, d.currency)} (distance ${mktMoney(perUnit, d.currency)}). Max position ≈ ${units.toFixed(4)} ${d.symbol.split('-')[0]}.`;
    }
    const whole = Math.floor(units);
    if (whole < 1) {
      return `Max risk ${riskTxt}. 1 unit par stop tak risk ${mktMoney(perUnit, d.currency)} hai, jo aapke risk budget se zyada hai. Isliye itne capital mein ye trade fit nahi hota.`;
    }
    return `Max risk ${riskTxt}. Entry ${mktMoney(d.price, d.currency)}, stop ${mktMoney(d.stopLoss, d.currency)} (distance ${mktMoney(perUnit, d.currency)}). Max ${whole} unit ≈ ${mktMoney(whole * d.price, d.currency)}.`;
  }

  function renderMarket(d) {
    const box = $('#mktResult');
    if (!d) { box.innerHTML = ''; return; }
    const sig = SIGNALS[d.signal] || SIGNALS.wait;
    const metric = (k, v) => `<div class="mini-card"><div class="kv"><span class="k">${k}</span>${v}</div></div>`;
    box.innerHTML = `
  <div class="panel">
    <div class="result-head">
      <strong>${esc(d.name || d.symbol)}</strong>
      <span class="muted small">${esc(d.symbol)}${d.exchange ? ' · ' + esc(d.exchange) : ''} · ${esc(d.intervalLabel || d.interval)}</span>
    </div>
    <div class="mkt-price-row">
      <div><span class="k">Price</span><strong class="mkt-price">${mktMoney(d.price, d.currency)}</strong></div>
      <div><span class="k">Change</span><strong class="${d.changePct >= 0 ? 'up' : 'down'}">${d.changePct >= 0 ? '+' : ''}${Number(d.changePct || 0).toFixed(2)}%</strong></div>
    </div>
    ${sparkSvg(d.spark)}
    <div class="signal-box ${sig[1]}">
      <span class="signal-label">${sig[0]}</span>
      <p>${esc(d.signalText || '')}</p>
    </div>
    <div class="cards">
      <div class="mini-card">
        <div class="kv"><span class="k">Reasons</span></div>
        <ul class="reasons">${(d.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      </div>
      <div class="mkt-grid">
        ${metric('RSI (14)', d.rsi == null ? '—' : d.rsi.toFixed(1))}
        ${metric('20 avg', mktMoney(d.sma20, d.currency))}
        ${metric('50 avg', d.sma50 == null ? '—' : mktMoney(d.sma50, d.currency))}
        ${metric('Trend', d.trend === 'up' ? 'Up' : d.trend === 'down' ? 'Down' : 'Sideways')}
        ${metric('Support', mktMoney(d.support, d.currency))}
        ${metric('Resistance', mktMoney(d.resistance, d.currency))}
      </div>
      <div class="mini-card">
        <div class="kv"><span class="k">Position size (study)</span>${esc(marketSizing(d))}</div>
      </div>
    </div>
    <div class="row wrap" style="margin-top:10px">
      <button class="btn" data-action="market-news">📈 News dekho</button>
      <button class="btn" data-action="market-ask">🧠 MARS se poocho</button>
    </div>
    <p class="muted small" style="margin-bottom:0">⚠️ ${esc(d.disclaimer || '')}</p>
  </div>`;
  }

  async function analyzeMarket(symbol, interval) {
    symbol = String(symbol || '').trim().toUpperCase();
    if (!symbol) { toast('Symbol likho'); return; }
    const btn = $('#mktAnalyzeBtn');
    const box = $('#mktResult');
    btn.disabled = true;
    box.innerHTML = '<div class="panel"><div class="empty">Market data aa raha hai…</div></div>';
    try {
      const d = await api('/api/market?symbol=' + encodeURIComponent(symbol) + '&interval=' + encodeURIComponent(interval || '1d'));
      lastMarket = d;
      renderMarket(d);
    } catch (e) {
      lastMarket = null;
      box.innerHTML = `<div class="panel"><p class="warn">${esc(e.message || 'Market data nahi mila')}</p><p class="muted small">Symbol check karo. NSE stock ke liye <code>.NS</code> lagao (jaise <code>RELIANCE.NS</code>), index ke liye <code>^</code> (jaise <code>^NSEI</code>), crypto ke liye <code>-USD</code> (jaise <code>BTC-USD</code>).</p></div>`;
    } finally {
      btn.disabled = false;
    }
  }

  function renderLeads() {
    const stats = $('#leadStats');
    const list = $('#leadList');
    if (!stats || !list) return;
    const counts = {};
    LEAD_STATUSES.forEach(([k]) => { counts[k] = 0; });
    S.leads.forEach((l) => { counts[l.status] = (counts[l.status] || 0) + 1; });
    stats.innerHTML = `
      <div class="stat"><span>Total leads</span><b>${S.leads.length}</b></div>
      <div class="stat"><span>Active</span><b>${S.leads.filter((l) => ['new', 'contacted', 'visit', 'negotiation'].includes(l.status)).length}</b></div>
      <div class="stat"><span>Closed</span><b>${counts.closed || 0}</b></div>`;

    if (!S.leads.length) {
      list.innerHTML = '<div class="panel"><div class="empty">Abhi koi lead nahi. Upar form se pehla lead add karo.</div></div>';
      return;
    }
    list.innerHTML = S.leads.map((l) => {
      const digits = String(l.phone || '').replace(/\D/g, '');
      const waNum = waNumber(l.phone);
      const fu = followups[l.id];
      const active = ['new', 'contacted', 'visit', 'negotiation'].includes(l.status);
      const fb = Array.isArray(l.feedback) ? l.feedback : [];
      const due = active && l.nextFollowUp && String(l.nextFollowUp) <= todayStr();
      return `<div class="item">
        <div class="item-top">
          <div>
            <div class="item-title">${esc(l.name)} ${due ? '<span class="badge due">Follow-up due</span>' : ''}</div>
            <div class="item-meta">${esc(l.requirement || 'Requirement not set')} • ${esc(l.budget || 'Budget not set')} • ${esc(l.source || 'Other')}</div>
          </div>
          <span class="badge ${esc(l.status)}">${esc((LEAD_STATUSES.find((s) => s[0] === l.status) || ['', l.status])[1])}</span>
        </div>
        ${l.notes ? `<div class="item-meta">📝 ${esc(l.notes)}</div>` : ''}
        <div class="lead-followup-row"><label>Next follow-up <input type="date" data-action="lead-followup-date" data-id="${esc(l.id)}" value="${esc(l.nextFollowUp || '')}"></label></div>
        <div class="item-controls">
          <select data-action="lead-status" data-id="${esc(l.id)}" aria-label="Lead status">
            ${LEAD_STATUSES.map(([v, lab]) => `<option value="${v}" ${l.status === v ? 'selected' : ''}>${lab}</option>`).join('')}
          </select>
          ${waNum ? `<a class="btn" href="https://wa.me/${esc(waNum)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
          ${digits ? `<a class="btn" href="tel:${esc(l.phone)}">Call</a>` : ''}
          <button class="btn primary" data-action="lead-follow" data-id="${esc(l.id)}">✨ Follow-up msg</button>
          <button class="btn" data-action="lead-plan" data-id="${esc(l.id)}">🧭 Next step plan</button>
          <button class="btn danger" data-action="lead-delete" data-id="${esc(l.id)}">Delete</button>
        </div>
        ${fu ? `<div class="item-text" style="margin-top:9px">${esc(fu)}</div>
          <div class="item-controls"><button class="btn" data-action="lead-copy-follow" data-id="${esc(l.id)}">Copy message</button>
          ${waNum ? `<a class="btn" href="https://wa.me/${esc(waNum)}?text=${encodeURIComponent(fu)}" target="_blank" rel="noopener">Send on WhatsApp</a>` : ''}</div>` : ''}
        ${l.plan ? `<div class="block" style="margin-top:10px"><h4>🧭 Next step plan</h4><div class="item-text">${esc(l.plan)}</div>
          <div class="item-controls">
            <button class="btn" data-action="lead-copy-plan" data-id="${esc(l.id)}">Copy plan</button>
            ${waNum && l.planMsg ? `<a class="btn primary" href="https://wa.me/${esc(waNum)}?text=${encodeURIComponent(l.planMsg)}" target="_blank" rel="noopener">Send follow-up on WhatsApp</a>` : ''}
            ${digits ? `<a class="btn" href="tel:${esc(l.phone)}">Call &amp; use script</a>` : ''}
          </div></div>` : ''}
        <div class="feedback-box">
          <h4>Feedback updates (${fb.length})</h4>
          ${fb.length ? fb.map((f) => `<div class="feedback-item"><span class="item-meta">${esc(String(f.t || '').slice(0, 10))}</span> ${esc(f.text)}</div>`).join('') : '<div class="item-meta">Abhi koi feedback nahi. Client se baat ke baad update likho — MARS next step plan bana dega.</div>'}
          <div class="row feedback-add">
            <input data-feedback-input="${esc(l.id)}" placeholder="Feedback… e.g. Site visit kal 5 baje, budget 50 lakh confirm">
            <button class="btn" data-action="lead-feedback" data-id="${esc(l.id)}">+ Add</button>
          </div>
        </div>
      </div>`;
    }).join('');
  }

  async function leadFollowup(id) {
    const lead = S.leads.find((l) => l.id === id);
    if (!lead || followBusy[id]) return;
    followBusy[id] = true;
    followups[id] = 'MARS likh raha hai…';
    renderLeads();
    try {
      const res = await api('/api/llm/generate', {
        type: 'followup',
        input: {
          topic: lead.requirement || 'property',
          details: `Lead name: ${lead.name}. Budget: ${lead.budget || 'not shared'}. Status: ${lead.status}. Notes: ${lead.notes || '-'}`,
          platform: 'WhatsApp',
          language: S.profile.language
        },
        settings: S.settings,
        profile: S.profile
      });
      const r = res.result || {};
      followups[id] = r.message
        ? String(r.message) + (r.shortMessage ? '\n\n--- Short version ---\n' + r.shortMessage : '') + (r.callScript ? '\n\n--- Call script ---\n' + r.callScript : '')
        : plainText(r);
    } catch (e) {
      followups[id] = 'Error: ' + e.message;
    }
    delete followBusy[id];
    renderLeads();
  }

  async function leadPlan(id) {
    const lead = S.leads.find((l) => l.id === id);
    if (!lead || followBusy['plan-' + id]) return;
    followBusy['plan-' + id] = true;
    toast('Next step plan ban raha hai…');
    const fb = (lead.feedback || []).map((f) => `- ${f.text}`).join('\n') || 'none';
    const details = `Lead name: ${lead.name}. Status: ${lead.status}. Budget: ${lead.budget || 'not shared'}. Requirement: ${lead.requirement || 'not shared'}. Notes: ${lead.notes || '-'}. Next follow-up date: ${lead.nextFollowUp || 'not set'}. Feedback history: ${fb}`;
    try {
      const res = await api('/api/llm/generate', {
        type: 'nextstep',
        input: { topic: `${lead.name} — ${lead.requirement || 'property'}`, details, platform: 'WhatsApp', language: S.profile.language },
        settings: S.settings,
        profile: S.profile
      });
      const r = res.result || {};
      lead.planMsg = r.followUpMessage ? String(r.followUpMessage) : '';
      lead.plan = plainText(r);
      save();
      renderLeads();
      toast('Next step plan ready ✅');
    } catch (e) {
      toast('Plan error: ' + e.message);
    }
    delete followBusy['plan-' + id];
  }

  /* ----------------------------- Money ----------------------------- */

  function renderMoney() {
    const summary = $('#moneySummary');
    if (!summary) return;
    const month = thisMonthStr();
    const monthTotal = S.revenue.filter((r) => String(r.date || '').startsWith(month)).reduce((a, r) => a + Number(r.amount || 0), 0);
    const allTotal = S.revenue.reduce((a, r) => a + Number(r.amount || 0), 0);
    const goal = Number(S.profile.goal || 0);
    const pct = goal > 0 ? Math.min(100, Math.round((monthTotal / goal) * 100)) : 0;

    summary.innerHTML = `
      <div class="stat"><span>This month</span><b>${inr(monthTotal)}</b></div>
      <div class="stat"><span>All time</span><b>${inr(allTotal)}</b></div>
      <div class="stat"><span>Monthly goal</span><b>${goal ? inr(goal) : '—'}</b>
        <div class="progress"><i style="width:${pct}%"></i></div>
        <span style="display:block;margin-top:4px;text-transform:none">${pct}% complete</span>
      </div>`;

    $('#checkList').innerHTML = CHECKLIST.map((c) => {
      const done = Boolean(S.checks[c.id]);
      return `<label class="check-item ${done ? 'done' : ''}"><input type="checkbox" data-action="check" data-id="${c.id}" ${done ? 'checked' : ''}><span>${esc(c.label)}</span></label>`;
    }).join('');

    const list = $('#revList');
    const rows = [...S.revenue].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    if (!rows.length) {
      list.innerHTML = '<div class="panel"><div class="empty">Abhi koi income entry nahi. Upar se apni pehli income add karo.</div></div>';
      return;
    }
    list.innerHTML = rows.map((r) => `<div class="item">
      <div class="item-top">
        <div>
          <div class="item-title">${inr(r.amount)} — ${esc(r.source)}</div>
          <div class="item-meta">${esc(r.date || '')}${r.note ? ' • ' + esc(r.note) : ''}</div>
        </div>
        <button class="btn danger" data-action="rev-delete" data-id="${esc(r.id)}">Delete</button>
      </div>
    </div>`).join('');
  }

  /* ----------------------------- Settings ----------------------------- */

  function fillSettings() {
    const p = S.profile;
    $('#pfName').value = p.name || '';
    $('#pfBrand').value = p.brand || '';
    $('#pfCity').value = p.city || '';
    $('#pfNiche').value = p.niche || '';
    $('#pfLang').value = p.language || 'Hinglish';
    $('#pfPlatforms').value = p.platforms || '';
    $('#pfGoal').value = p.goal || '';
    const s = S.settings;
    $('#aiProvider').value = s.provider || 'openai';
    $('#aiKey').value = s.apiKey || '';
    $('#aiBase').value = s.baseUrl || '';
    $('#aiModel').value = s.model || '';
    showAiTestStatus();
  }

  function showAiTestStatus() {
    const el = $('#aiTestResult');
    if (!el) return;
    if (S.lastAiError) {
      el.className = 'ai-test-result err';
      el.textContent = '⚠️ Last AI error: ' + S.lastAiError;
    } else if (S.settings.apiKey || S.aiLive) {
      el.className = 'ai-test-result ok';
      el.textContent = S.aiLive ? '✅ AI live — real AI answers chal rahe hain.' : 'Key saved hai. "Test AI connection" dabao aur confirm karo.';
    } else {
      el.className = 'ai-test-result';
      el.textContent = 'Demo mode — koi API key set nahi hai.';
    }
  }

  function saveSettings() {
    S.profile = {
      name: $('#pfName').value.trim(),
      brand: $('#pfBrand').value.trim(),
      city: $('#pfCity').value.trim(),
      niche: $('#pfNiche').value.trim() || 'Real Estate',
      language: $('#pfLang').value,
      platforms: $('#pfPlatforms').value.trim(),
      goal: Number($('#pfGoal').value) || 0
    };
    const key = $('#aiKey').value.trim();
    let provider = $('#aiProvider').value;
    let model = $('#aiModel').value.trim();
    let baseUrl = $('#aiBase').value.trim();
    // Pick the provider from the key format so the key goes to the right API.
    if (/^(msk-|ms-live-)/i.test(key)) provider = 'megaseek';
    else if (/^AIza/.test(key) && provider === 'openai') provider = 'gemini';
    else if (/^sk-or-/i.test(key) && provider === 'openai' && (!baseUrl || /openai\.com/i.test(baseUrl))) baseUrl = 'https://openrouter.ai/api/v1';
    else if (/^gsk_/i.test(key) && provider === 'openai' && (!baseUrl || /openai\.com/i.test(baseUrl))) baseUrl = 'https://api.groq.com/openai/v1';
    $('#aiProvider').value = provider;
    if (provider === 'gemini') {
      if (!model || !/^gemini-/i.test(model)) model = 'gemini-3.8-flash';
      baseUrl = '';
    } else if (provider === 'megaseek') {
      baseUrl = 'https://api.megaseek.dev/v1';
      if (!model || !/^deepseek-/i.test(model)) model = 'deepseek-v4.1-flash';
    } else {
      if (!baseUrl) baseUrl = 'https://api.openai.com/v1';
      if (!model) model = /openrouter\.ai/i.test(baseUrl) ? 'openai/gpt-4o-mini' : /groq\.com/i.test(baseUrl) ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini';
    }
    $('#aiModel').value = model;
    $('#aiBase').value = baseUrl;
    S.settings = { provider, apiKey: key, baseUrl, model };
    save();
    showAiTestStatus();
    toast('Settings saved ✅');
  }

  async function testAi() {
    saveSettings();
    const btn = $('#testAiBtn');
    btn.disabled = true;
    btn.textContent = 'Testing…';
    try {
      const res = await api('/api/chat', {
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        settings: S.settings,
        profile: S.profile
      });
      const el = $('#aiTestResult');
      if (res.mode === 'ai' && !res.error) {
        S.aiLive = true; S.lastAiError = ''; save();
        if (el) { el.className = 'ai-test-result ok'; el.textContent = '✅ AI connected — reply: ' + String(res.reply).slice(0, 80); }
        toast('AI connected ✅');
      } else if (res.error) {
        S.lastAiError = String(res.error); save();
        if (el) { el.className = 'ai-test-result err'; el.textContent = '❌ AI failed: ' + res.error; }
        toast('AI failed: ' + String(res.error).slice(0, 80));
      } else {
        if (el) { el.className = 'ai-test-result'; el.textContent = 'No API key — demo mode chal raha hai. Key daalo aur Save karo.'; }
        toast('No API key — demo mode');
      }
    } catch (e) {
      S.lastAiError = String(e.message || e); save();
      const el = $('#aiTestResult');
      if (el) { el.className = 'ai-test-result err'; el.textContent = '❌ Test failed: ' + e.message; }
      toast('Test failed: ' + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Test AI connection';
    }
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mars-backup-${todayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Backup downloaded ⬇');
  }

  function importData(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result || '{}'));
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('Invalid backup file');
        S = normalizeState(raw);
        save();
        renderChat();
        fillSettings();
        renderLibrary();
        renderLeads();
        renderMoney();
        toast('Backup imported ✅');
      } catch (e) {
        toast('Import failed: ' + e.message);
      }
    };
    reader.readAsText(file);
  }

  /* ----------------------------- Creatives (ad / carousel images) ----------------------------- */

  function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    let line = '';
    const lines = [];
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    const max = maxLines || 99;
    const cut = lines.slice(0, max);
    if (lines.length > max) cut[cut.length - 1] = cut[cut.length - 1].slice(0, -1) + '…';
    cut.forEach((l, i) => ctx.fillText(l, x, y + i * lineHeight));
    return y + cut.length * lineHeight;
  }

  function makeSlideCanvas({ tag, heading, body, footer, brand }) {
    const c = document.createElement('canvas');
    c.width = 1080;
    c.height = 1350;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 1080, 1350);
    g.addColorStop(0, '#070b14');
    g.addColorStop(1, '#16294a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = 'rgba(56,225,255,0.16)';
    ctx.beginPath(); ctx.arc(960, 120, 260, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(245,185,66,0.14)';
    ctx.beginPath(); ctx.arc(120, 1240, 300, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#38e1ff';
    ctx.fillRect(80, 96, 96, 10);
    ctx.fillStyle = '#8fa5c4';
    ctx.font = '600 36px Segoe UI, Arial, sans-serif';
    ctx.fillText(String(brand || 'MARS').slice(0, 34), 80, 170);
    if (tag) {
      ctx.fillStyle = '#f5b942';
      ctx.font = '700 32px Segoe UI, Arial, sans-serif';
      ctx.fillText(String(tag).toUpperCase().slice(0, 48), 80, 248);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 82px Segoe UI, Arial, sans-serif';
    const y = wrapCanvasText(ctx, heading, 80, 370, 920, 96, 5);
    if (body) {
      ctx.fillStyle = '#cfe0f7';
      ctx.font = '400 46px Segoe UI, Arial, sans-serif';
      wrapCanvasText(ctx, body, 80, Math.max(y + 50, 580), 920, 62, 8);
    }
    if (footer) {
      ctx.fillStyle = 'rgba(56,225,255,0.16)';
      ctx.fillRect(0, 1140, 1080, 210);
      ctx.fillStyle = '#38e1ff';
      ctx.font = '700 40px Segoe UI, Arial, sans-serif';
      wrapCanvasText(ctx, footer, 80, 1228, 920, 52, 2);
    }
    return c;
  }

  function buildCreatives() {
    const res = lastResult;
    if (!res) return [];
    const brand = S.profile.brand || 'MARS';
    const type = lastMeta ? lastMeta.type : 'post';
    const topic = lastMeta ? lastMeta.topic : '';
    const out = [];
    if (type === 'carousel' && Array.isArray(res.slides) && res.slides.length) {
      const total = res.slides.length;
      res.slides.forEach((s, i) => {
        const heading = typeof s === 'object' && s ? (s.heading || s.title || '') : String(s || '');
        const body = typeof s === 'object' && s ? (s.body || s.text || '') : '';
        const footer = i === total - 1 ? (res.cta || '') : '';
        out.push({ name: `mars-carousel-${i + 1}.png`, canvas: makeSlideCanvas({ tag: `Slide ${i + 1}/${total}`, heading, body, footer, brand }) });
      });
    } else if (type === 'ad') {
      out.push({
        name: 'mars-ad.png',
        canvas: makeSlideCanvas({
          tag: 'Ad creative',
          heading: res.headline || topic || 'Property Offer',
          body: res.offer || res.imageText || res.primaryText || '',
          footer: res.cta || '',
          brand
        })
      });
    } else if (type === 'hooks' && Array.isArray(res.hooks) && res.hooks.length) {
      res.hooks.slice(0, 3).forEach((h, i) => {
        out.push({ name: `mars-hook-${i + 1}.png`, canvas: makeSlideCanvas({ tag: `Hook ${i + 1}`, heading: h, body: '', footer: res.bestHook ? 'Best hook' : '', brand }) });
      });
    } else {
      const heading = res.title || res.hook || topic || 'Property Update';
      const body = res.priceLine || res.hook || (Array.isArray(res.highlights) ? res.highlights.slice(0, 3).join(' • ') : '') || '';
      out.push({
        name: 'mars-creative.png',
        canvas: makeSlideCanvas({ tag: TYPE_LABELS[type] || 'Creative', heading, body, footer: res.cta || '', brand })
      });
    }
    return out;
  }

  function downloadDataUrl(name, url) {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function creativeCaption() {
    if (!lastResult) return '';
    const r = lastResult;
    const tags = Array.isArray(r.hashtags) ? r.hashtags.join(' ') : '';
    const base = r.caption || r.primaryText || plainText(r);
    return tags && !String(base).includes(tags) ? `${base}\n\n${tags}` : String(base);
  }

  function renderCreativeBox() {
    const box = $('#creativeBox');
    if (!box) return;
    const items = buildCreatives().map((it) => ({ name: it.name, dataUrl: it.canvas.toDataURL('image/png') }));
    creativeData = items;
    if (!items.length) {
      box.innerHTML = '<div class="panel"><div class="empty">Pehle content generate karo, phir creative image banegi.</div></div>';
      return;
    }
    box.innerHTML = `<div class="panel">
      <h3>🎨 Ready-to-post creative images</h3>
      <p class="muted small">PNG (1080×1350). Download karo, phir Instagram / YouTube / Facebook app se post karo. Caption copy karke paste karo.</p>
      <div class="creative-grid">${items.map((it, i) => `<div class="creative-card">
        <img src="${it.dataUrl}" alt="${esc(it.name)}">
        <button class="btn" data-action="creative-download" data-index="${i}">⬇ Download PNG</button>
      </div>`).join('')}</div>
      <div class="row wrap">
        ${items.length > 1 ? `<button class="btn primary" data-action="creative-download-all">⬇ Download all ${items.length} slides</button>` : ''}
        <button class="btn" data-action="creative-copy-caption">📋 Copy caption</button>
        <button class="btn" data-action="creative-share">📤 Share caption</button>
      </div>
    </div>`;
  }

  /* ----------------------------- Voice Center ----------------------------- */

  let voiceRec = null;
  let voiceListening = false;
  let voiceFlow = null;
  let voiceBusy = false;

  const NUM_WORDS = {
    ek: 1, do: 2, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chhe: 6, che: 6, chhah: 6,
    saat: 7, aath: 8, nau: 9, das: 10, bees: 20, pachas: 50, pachaas: 50, sau: 100, so: 100,
    hazaar: 1000, hazar: 1000, hajar: 1000, thousand: 1000, lakh: 100000, lac: 100000, crore: 10000000
  };

  function parseAmount(text) {
    const raw = String(text || '').toLowerCase();
    const digits = raw.replace(/[,₹\s]/g, '').match(/\d+(?:\.\d+)?/);
    if (digits) {
      let n = Number(digits[0]);
      if (/lakh|lac|crore/.test(raw)) n *= /crore/.test(raw) ? 10000000 : 100000;
      else if (/hazaar|hazar|hajar|thousand|\dk\b|k\b/.test(raw)) n *= 1000;
      return n;
    }
    let total = 0;
    let cur = 0;
    raw.split(/\s+/).forEach((w) => {
      const v = NUM_WORDS[w];
      if (v == null) return;
      if (v >= 100) {
        cur = (cur || 1) * v;
        if (v >= 1000) { total += cur; cur = 0; }
      } else {
        cur += v;
      }
    });
    return total + cur;
  }

  function voiceLog(role, text) {
    const log = $('#voiceLog');
    if (!log) return;
    const empty = log.querySelector('.empty');
    if (empty) empty.remove();
    const div = document.createElement('div');
    div.className = 'voice-msg ' + role;
    div.textContent = (role === 'user' ? '🗣 ' : '🤖 ') + text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function voiceClean(text) {
    return String(text || '').replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim();
  }

  function voiceSpeak(text) {
    const box = $('#voiceSpeak');
    if (!box || !box.checked || !('speechSynthesis' in window)) return;
    const clean = voiceClean(text).slice(0, 500);
    if (!clean) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = ($('#voiceLang') && $('#voiceLang').value) || 'hi-IN';
      u.rate = 1;
      window.speechSynthesis.speak(u);
    } catch (e) { /* ignore */ }
  }

  function voiceSay(text) {
    voiceLog('bot', text);
    voiceSpeak(text);
  }

  function voiceSetStatus(msg, on) {
    const el = $('#voiceStatus');
    if (el) el.textContent = msg;
    const btn = $('#voiceMic');
    if (btn) btn.classList.toggle('rec', Boolean(on));
  }

  function voiceStop() {
    voiceListening = false;
    if (voiceRec) { try { voiceRec.stop(); } catch (e) { /* ignore */ } }
    voiceSetStatus('Mic band hai — dabao aur bolo', false);
  }

  function voiceStart() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      toast('Voice input is not supported in this browser');
      voiceSetStatus('Ye browser voice support nahi karta. Chrome / Edge / Android Chrome use karo.', false);
      return;
    }
    if (voiceListening && voiceRec) { voiceStop(); return; }
    try {
      voiceRec = new SR();
      voiceRec.lang = ($('#voiceLang') && $('#voiceLang').value) || 'hi-IN';
      voiceRec.interimResults = true;
      voiceRec.continuous = false;
      voiceRec.maxAlternatives = 1;
      voiceListening = true;
      let finalText = '';
      voiceSetStatus('Sun raha hoon… bolo', true);
      voiceRec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalText += r[0].transcript + ' ';
          else interim += r[0].transcript;
        }
        if (finalText.trim()) voiceSetStatus('Command: ' + finalText.trim(), true);
        else if (interim) voiceSetStatus('Sun raha hoon… ' + interim, true);
      };
      voiceRec.onerror = (ev) => {
        const err = ev && ev.error;
        if (err === 'not-allowed' || err === 'service-not-allowed') toast('Mic permission chahiye');
        else if (err !== 'no-speech' && err !== 'aborted') toast('Voice error — dobara try karo');
      };
      voiceRec.onend = () => {
        voiceListening = false;
        voiceSetStatus('Mic band hai — dabao aur bolo', false);
        const text = finalText.trim();
        if (text) runVoiceCommand(text);
      };
      voiceRec.start();
    } catch (e) {
      voiceListening = false;
      voiceSetStatus('Mic start nahi hua — dobara try karo', false);
    }
  }

  function parseTabCommand(t) {
    if (!/(kholo|khol do|open|jao|show|dikhao)/.test(t)) return null;
    if (/\bvoice\b|\bmic\b|awaaz/.test(t)) return 'voice';
    if (/setting/.test(t)) return 'settings';
    if (/planner|library/.test(t)) return 'planner';
    if (/studio|creative|content/.test(t)) return 'studio';
    if (/trend|news/.test(t)) return 'trends';
    if (/market|stock|share bazar/.test(t)) return 'market';
    if (/lead/.test(t)) return 'leads';
    if (/money|income|kamai|paisa/.test(t)) return 'money';
    if (/chat|mars|jarvis|home/.test(t)) return 'jarvis';
    return null;
  }

  function parseContentCommand(t, raw) {
    if (!/(banao|bana do|bana|likho|likh do|make|create|generate|\bdo\b|dedo|de do)/.test(t)) return null;
    let type = null;
    if (/content plan|7 din|7 day|weekly plan|hafte ka plan|calendar/.test(t)) type = 'ideas';
    else if (/\b(ad|ads|advert|advertisement|ad creative|promo)\b/.test(t)) type = 'ad';
    else if (/carousel|carousal|karausel|carasol|slide/.test(t)) type = 'carousel';
    else if (/youtube|long video/.test(t)) type = 'youtube';
    else if (/reel|short|video|script/.test(t)) type = 'reel';
    else if (/hook/.test(t)) type = 'hooks';
    else if (/listing|property promotion/.test(t)) type = 'listing';
    else if (/hashtag/.test(t)) type = 'hashtags';
    else if (/post|caption|instagram|facebook|insta/.test(t)) type = 'post';
    else return null;
    let topic = String(raw || t)
      .replace(/\b(please|plz|mujhe|mere liye|mera|meri|ek|aaj ke liye|aaj|ka|ki|ke|ke liye|liye|banao|bana do|bana|likho|likh do|make|create|generate|do|dedo|de do)\b/gi, ' ')
      .replace(/\b(instagram|facebook|insta|youtube|reel|shorts|short|video|script|post|caption|ad|ads|advert|advertisement|creative|promo|carousel|carousal|karausel|carasol|slide|slides|hooks|hook|listing|promotion|content|plan|hashtag|hashtags)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!topic) topic = [S.profile.niche || 'real estate', S.profile.city || ''].join(' ').trim();
    return { type, topic };
  }

  const MKT_ALIAS = [
    [/bank ?nifty/, '^NSEBANK'], [/nifty/, '^NSEI'], [/bitcoin|btc/, 'BTC-USD'], [/ethereum|\beth\b/, 'ETH-USD'],
    [/reliance/, 'RELIANCE.NS'], [/\btcs\b/, 'TCS.NS'], [/infosys|infy/, 'INFY.NS'], [/hdfc/, 'HDFCBANK.NS'],
    [/\bsbi\b/, 'SBIN.NS'], [/tata motors/, 'TATAMOTORS.NS']
  ];

  function parseMarketSymbol(text) {
    const t = String(text || '').toLowerCase();
    for (const [re, sym] of MKT_ALIAS) if (re.test(t)) return sym;
    const m = String(text || '').toUpperCase().match(/\b(\^[A-Z0-9]+|[A-Z0-9]+\.(?:NS|BO)|[A-Z0-9]+-USD)\b/);
    return m ? m[1] : '';
  }

  async function handleLeadFlow(text) {
    const f = voiceFlow;
    const skip = /^(skip|nahi|na|chhodo|kuch nahi|pata nahi)$/i.test(text.trim()) || /\bskip\b/i.test(text);
    if (f.step === 'name') {
      if (skip) return voiceSay('Naam ke bina lead nahi ban sakta. Naam bolo, ya "cancel" bolo.');
      f.data.name = text.trim().replace(/\b(mera naam|naam|hai)\b/gi, ' ').replace(/\s+/g, ' ').trim() || text.trim();
      f.step = 'phone';
      return voiceSay(`Theek hai ${f.data.name}. Phone number bolo, ya skip bolo.`);
    }
    if (f.step === 'phone') {
      if (!skip) {
        const digits = text.replace(/\D/g, '');
        if (digits.length < 10) return voiceSay('Phone number samajh nahi aaya. 10 digit number bolo, ya skip bolo.');
        f.data.phone = digits.slice(-10);
      }
      f.step = 'requirement';
      return voiceSay('Requirement bolo, jaise 2BHK Noida. Ya skip bolo.');
    }
    if (f.step === 'requirement') {
      if (!skip) f.data.requirement = text.trim();
      f.step = 'budget';
      return voiceSay('Budget bolo, jaise 50 lakh. Ya skip bolo.');
    }
    if (!skip) f.data.budget = text.trim();
    S.leads.unshift({
      id: uid(), name: f.data.name, phone: f.data.phone || '', requirement: f.data.requirement || '',
      budget: f.data.budget || '', source: 'Other', notes: 'Voice Center se add kiya', status: 'new',
      nextFollowUp: tomorrowStr(), feedback: [], plan: '', planMsg: '',
      createdAt: new Date().toISOString()
    });
    const name = f.data.name;
    voiceFlow = null;
    save(); renderLeads();
    voiceSay(`Lead add ho gaya: ${name}. Lead Desk mein dekh lo.`);
  }

  async function handleIncomeFlow(text) {
    const f = voiceFlow;
    if (f.step === 'amount') {
      const amt = parseAmount(text);
      if (!amt || amt <= 0) return voiceSay('Amount samajh nahi aaya. Sirf number bolo, jaise 5000.');
      f.data.amount = amt;
      f.step = 'note';
      return voiceSay(`${inr(amt)} theek hai. Income ka source ya note bolo, jaise commission, YouTube, sponsored. Ya skip bolo.`);
    }
    const skip = /^(skip|nahi|na|chhodo|kuch nahi)$/i.test(text.trim()) || /\bskip\b/i.test(text);
    const note = skip ? '' : text.trim();
    const lt = note.toLowerCase();
    let source = 'Other';
    if (/commission|deal/.test(lt)) source = 'Property commission';
    else if (/youtube|adsense|ad sense/.test(lt)) source = 'YouTube AdSense';
    else if (/affiliate/.test(lt)) source = 'Affiliate';
    else if (/sponsor/.test(lt)) source = 'Sponsored post';
    else if (/promotion|paid/.test(lt)) source = 'Paid property promotion';
    else if (/consult/.test(lt)) source = 'Consultation';
    else if (/product|course|ebook|guide/.test(lt)) source = 'Digital product';
    S.revenue.unshift({ id: uid(), source, amount: f.data.amount, date: todayStr(), note });
    const amt = f.data.amount;
    voiceFlow = null;
    save(); renderMoney();
    voiceSay(`${inr(amt)} income add ho gayi — ${source}.`);
  }

  function voiceStatsSummary() {
    const total = S.leads.length;
    const active = S.leads.filter((l) => ['new', 'contacted', 'visit', 'negotiation'].includes(l.status)).length;
    const closed = S.leads.filter((l) => l.status === 'closed').length;
    const month = thisMonthStr();
    const monthTotal = S.revenue.filter((r) => String(r.date || '').startsWith(month)).reduce((a, r) => a + Number(r.amount || 0), 0);
    const due = S.library.filter((it) => it.status === 'due').length;
    return `Aapke paas ${total} lead hain — ${active} active, ${closed} closed. Is mahine ki kamai ${inr(monthTotal)}. ${due ? due + ' post ka time ho gaya hai.' : 'Koi post due nahi hai.'}`;
  }

  async function startVoiceFlow(type) {
    if (type === 'lead') {
      voiceFlow = { type: 'lead', step: 'name', data: {} };
      voiceSay('Naya lead add kar raha hoon. Buyer ka naam bolo.');
    } else if (type === 'income') {
      voiceFlow = { type: 'income', step: 'amount', data: {} };
      voiceSay('Income add kar raha hoon. Amount bolo, jaise 5000 ya paanch hazaar.');
    } else if (type === 'idea') {
      voiceFlow = { type: 'idea', step: 'text', data: {} };
      voiceSay('Content idea bolo.');
    }
  }

  async function runVoiceCommand(raw) {
    const original = String(raw || '').trim();
    if (!original) return;
    if (voiceBusy) {
      voiceLog('bot', 'Ek kaam chal raha hai — thoda ruko.');
      return;
    }
    voiceBusy = true;
    voiceLog('user', original);
    const t = original.toLowerCase();
    try {
      if (/^(cancel|ruko|band karo|chhodo|stop|cancel karo)$/.test(t) || /\bcancel\b/.test(t)) {
        if (voiceFlow) {
          voiceFlow = null;
          voiceSay('Theek hai, cancel kar diya.');
          return;
        }
      }
      if (/^(mic band|sunna band|stop listening)/.test(t)) {
        voiceStop();
        voiceSay('Mic band kar diya.');
        return;
      }

      if (voiceFlow) {
        if (voiceFlow.type === 'lead') return await handleLeadFlow(original);
        if (voiceFlow.type === 'income') return await handleIncomeFlow(original);
        const v = original.trim();
        S.library.unshift({ id: uid(), title: v.slice(0, 80), type: 'post', platform: 'Instagram', status: 'idea', text: v, scheduleAt: '', createdAt: new Date().toISOString() });
        voiceFlow = null;
        save(); renderLibrary();
        voiceSay('Idea Planner mein add ho gaya.');
        return;
      }

      const tab = parseTabCommand(t);
      if (tab) {
        if (tab === 'planner') {
          showTab('studio'); showSub('library');
          voiceSay('Planner khol diya.');
        } else {
          showTab(tab);
          const names = { voice: 'Voice Center', settings: 'Settings', studio: 'Studio', trends: 'Trends', market: 'Market', leads: 'Lead Desk', money: 'Money', jarvis: 'MARS chat' };
          voiceSay((names[tab] || 'Tab') + ' khol diya.');
        }
        return;
      }

      if (/\b(lead add|naya lead|new lead|lead banao|lead daalo)\b/.test(t) || /lead.*(add karo|daalo)/.test(t)) {
        return await startVoiceFlow('lead');
      }
      if (/\b(income add|kamai add|income daalo|paisa add)\b/.test(t) || /income.*(add karo|daalo)/.test(t)) {
        return await startVoiceFlow('income');
      }
      if (/\b(idea add|idea daalo|naya idea)\b/.test(t)) {
        return await startVoiceFlow('idea');
      }

      if (/lead.*(batao|summary|dikhao|kitne)|kitne lead|mere leads/.test(t)) {
        return voiceSay(voiceStatsSummary());
      }
      if (/(kamai|income|revenue).*(batao|kitna|kitni|summary)|is mahine/.test(t)) {
        const month = thisMonthStr();
        const monthTotal = S.revenue.filter((r) => String(r.date || '').startsWith(month)).reduce((a, r) => a + Number(r.amount || 0), 0);
        const allTotal = S.revenue.reduce((a, r) => a + Number(r.amount || 0), 0);
        return voiceSay(`Is mahine ki kamai ${inr(monthTotal)} hai. Total ab tak ${inr(allTotal)}.`);
      }
      if (/^(summary|status|report|poora status)/.test(t)) {
        return voiceSay(voiceStatsSummary());
      }

      const content = parseContentCommand(t, original);
      if (content) {
        $('#stType').value = content.type;
        $('#stTopic').value = content.topic;
        $('#stDetails').value = '';
        $('#stLang').value = S.profile.language || 'Hinglish';
        showTab('studio');
        showSub('create');
        voiceSay('Theek hai, ' + (TYPE_LABELS[content.type] || 'content') + ' bana raha hoon…');
        await runGenerate();
        if (lastResult) {
          voiceLog('bot', 'Content ready — Studio mein dikh raha hai. Creative image ke liye "🎨 Creative image" button dabao.');
          voiceSpeak('Content ready hai. Studio mein dekh lo.');
        } else {
          voiceSay('Content nahi bana. Topic dobara bolo.');
        }
        return;
      }

      if (/(locality|localiti|sector|colony).*research|research.*(locality|localiti|sector|colony)|locality.*(update|batao|jankari|jaankari)/.test(t)) {
        const place = original
          .replace(/\b(locality|localiti|research|karo|kar do|kro|ki|ka|ke|baare|bare|me|mein|batao|update|jankari|jaankari|details|do|dijiye|please|mujhe|liye|par)\b/gi, ' ')
          .replace(/[?.,!]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (place.length < 2) return voiceSay('Locality ka naam bolo, jaise Sector 150 Noida.');
        showTab('trends');
        voiceSay(place + ' ki locality research kar raha hoon…');
        const r = await researchLocality(place);
        if (r) {
          voiceLog('bot', 'Locality research ho gayi. Trends tab me sources aur client update dekh lo.');
          const upd = String(r.clientUpdate || r.title || 'Research complete.').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}•*#]/gu, ' ');
          voiceSpeak(upd.slice(0, 380));
        } else {
          voiceSay('Locality research fail hua. Dubara try karo.');
        }
        return;
      }

      if (/(trend|news)/.test(t) && /(dekho|dhoondo|search|batao|dikhao)/.test(t)) {
        const q = original.replace(/\b(trends?|news|dekho|dhoondo|search|batao|dikhao|ke|ka|ki|liye|please|mujhe)\b/gi, ' ').replace(/\s+/g, ' ').trim() || 'real estate India';
        $('#trendQ').value = q;
        showTab('trends');
        await searchTrends(q, $('#trendCity').value);
        voiceSay('Trends khol diye. Kisi story par "Make content" dabao.');
        return;
      }

      if (/(market|stock|nifty|bank ?nifty|bitcoin|ethereum|reliance|tcs|analy)/.test(t)) {
        const sym = parseMarketSymbol(original);
        if (sym) {
          $('#mktSymbol').value = sym;
          showTab('market');
          await analyzeMarket(sym, $('#mktInterval').value);
          if (lastMarket) {
            const m = lastMarket;
            const sig = (SIGNALS[m.signal] || SIGNALS.wait)[0];
            voiceSay(`${m.name || sym}: ${sig}. Price ${mktMoney(m.price, m.currency)}, RSI ${m.rsi != null ? m.rsi.toFixed(1) : 'NA'}. Ye sirf study hai, advice nahi.`);
          } else {
            voiceSay('Symbol ka data nahi mila.');
          }
          return;
        }
      }

      showTab('jarvis');
      const reply = await sendChat(original);
      if (reply) {
        voiceLog('bot', reply);
        voiceSpeak(reply);
      } else {
        voiceLog('bot', 'Chat busy hai — thodi der baad try karo.');
      }
    } catch (e) {
      voiceSay('Error aa gaya: ' + e.message);
    } finally {
      voiceBusy = false;
    }
  }

  /* ----------------------------- Events ----------------------------- */

  document.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.nav-btn, [data-tab]');
    if (tabBtn && tabBtn.dataset.tab) {
      showTab(tabBtn.dataset.tab);
      return;
    }
    const subBtn = e.target.closest('.subtab');
    if (subBtn) {
      showSub(subBtn.dataset.subtab);
      return;
    }
    const quick = e.target.closest('[data-quick]');
    if (quick) {
      sendChat(quick.dataset.quick);
      return;
    }
    const vcmd = e.target.closest('[data-vcmd]');
    if (vcmd) {
      showTab('voice');
      runVoiceCommand(vcmd.dataset.vcmd);
      return;
    }
    const trendChip = e.target.closest('[data-trend]');
    if (trendChip) {
      $('#trendQ').value = trendChip.dataset.trend;
      searchTrends(trendChip.dataset.trend, $('#trendCity').value);
      return;
    }
    const locChip = e.target.closest('[data-loc]');
    if (locChip) {
      $('#locQ').value = locChip.dataset.loc;
      researchLocality(locChip.dataset.loc);
      return;
    }
    const mktChip = e.target.closest('[data-market]');
    if (mktChip) {
      $('#mktSymbol').value = mktChip.dataset.market;
      analyzeMarket(mktChip.dataset.market, $('#mktInterval').value);
      return;
    }
    const act = e.target.closest('[data-action]');
    if (!act) return;
    const action = act.dataset.action;
    const id = act.dataset.id;

    switch (action) {
      case 'copy-last':
        if (lastResult) copyText(plainText(lastResult));
        break;
      case 'share-last':
        if (lastResult) shareText('MARS content', plainText(lastResult));
        break;
      case 'make-creative':
        if (!lastResult) break;
        renderCreativeBox();
        setTimeout(() => { const el = $('#creativeBox'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
        break;
      case 'creative-download': {
        const it = creativeData[Number(act.dataset.index)];
        if (it) { downloadDataUrl(it.name, it.dataUrl); toast('Downloaded ' + it.name); }
        break;
      }
      case 'creative-download-all':
        creativeData.forEach((it, i) => setTimeout(() => downloadDataUrl(it.name, it.dataUrl), i * 350));
        toast('Downloading ' + creativeData.length + ' images');
        break;
      case 'creative-copy-caption':
        if (lastResult) copyText(creativeCaption());
        break;
      case 'creative-share':
        if (lastResult) shareText('MARS post', creativeCaption());
        break;
      case 'save-last':
        saveLastToLibrary();
        break;
      case 'lib-copy': {
        const it = S.library.find((x) => x.id === id);
        if (it) copyText(it.text || '');
        break;
      }
      case 'lib-share': {
        const it = S.library.find((x) => x.id === id);
        if (it) shareText(it.title, it.text || '');
        break;
      }
      case 'lib-delete':
        S.library = S.library.filter((x) => x.id !== id);
        save(); renderLibrary();
        break;
      case 'market-news': {
        if (!lastMarket) break;
        const q = (lastMarket.name || lastMarket.symbol) + ' news';
        $('#trendQ').value = q;
        showTab('trends');
        searchTrends(q, '');
        break;
      }
      case 'market-ask': {
        if (!lastMarket) break;
        const m = lastMarket;
        const prompt = `${m.name || m.symbol} (${m.symbol}) ka study analysis: price ${mktMoney(m.price, m.currency)}, RSI ${m.rsi != null ? m.rsi.toFixed(1) : 'NA'}, trend ${m.trend}, signal ${m.signal}. Kya abhi trade karna theek lag raha hai ya wait karna chahiye? Simple Hinglish mein samjhao. Sirf educational view do, investment advice nahi.`;
        showTab('jarvis');
        sendChat(prompt);
        break;
      }
      case 'trend-use': {
        const topic = act.dataset.topic || '';
        $('#stTopic').value = topic;
        $('#stType').value = 'reel';
        showTab('studio');
        showSub('create');
        toast('Topic Studio mein daal diya ✨');
        break;
      }
      case 'lead-follow':
        leadFollowup(id);
        break;
      case 'lead-feedback': {
        const l = S.leads.find((x) => x.id === id);
        const inp = document.querySelector(`[data-feedback-input="${id}"]`);
        const text = inp ? inp.value.trim() : '';
        if (!l) break;
        if (!text) { toast('Feedback likho pehle'); break; }
        if (!Array.isArray(l.feedback)) l.feedback = [];
        l.feedback.push({ t: new Date().toISOString(), text });
        save(); renderLeads();
        toast('Feedback add ho gaya ✅ — ab "Next step plan" dabao');
        break;
      }
      case 'lead-plan':
        leadPlan(id);
        break;
      case 'lead-copy-plan': {
        const l = S.leads.find((x) => x.id === id);
        if (l && l.plan) copyText(l.plan);
        break;
      }
      case 'loc-copy':
        if (lastLocality) copyText(localityUpdateText());
        break;
      case 'loc-share':
        if (lastLocality) shareText('MARS locality update', localityUpdateText());
        break;
      case 'loc-whatsapp':
        if (lastLocality) window.open('https://wa.me/?text=' + encodeURIComponent(localityUpdateText()), '_blank', 'noopener');
        break;
      case 'loc-save':
        if (!lastLocality) break;
        S.library.unshift({ id: uid(), title: `Locality update: ${lastLocality.q}`, type: 'post', platform: 'WhatsApp', status: 'idea', text: localityUpdateText(), scheduleAt: '', createdAt: new Date().toISOString() });
        save(); toast('Saved to Planner ✅');
        break;
      case 'lead-copy-follow':
        if (followups[id]) copyText(followups[id]);
        break;
      case 'lead-delete':
        if (confirm('Delete this lead?')) {
          S.leads = S.leads.filter((l) => l.id !== id);
          delete followups[id];
          save(); renderLeads();
        }
        break;
      case 'rev-delete':
        S.revenue = S.revenue.filter((r) => r.id !== id);
        save(); renderMoney();
        break;
      default:
        break;
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.action === 'lib-status') {
      const it = S.library.find((x) => x.id === t.dataset.id);
      if (it) {
        it.status = t.value;
        if (t.value === 'scheduled') {
          delete S.fired[it.id];
          if (!it.scheduleAt) toast('Date/time set karo reminder ke liye');
        }
        save(); renderLibrary();
      }
    }
    if (t.dataset && t.dataset.action === 'lib-schedule') {
      const it = S.library.find((x) => x.id === t.dataset.id);
      if (it) {
        it.scheduleAt = t.value;
        if (t.value) {
          it.status = 'scheduled';
          delete S.fired[it.id];
          try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch (err) { /* ignore */ }
        } else if (it.status === 'scheduled' || it.status === 'due') {
          it.status = 'draft';
          delete S.fired[it.id];
        }
        save(); renderLibrary();
      }
    }
    if (t.dataset && t.dataset.action === 'check') {
      S.checks[t.dataset.id] = t.checked;
      save(); renderMoney();
    }
    if (t.dataset && t.dataset.action === 'lead-status') {
      const l = S.leads.find((x) => x.id === t.dataset.id);
      if (l) { l.status = t.value; save(); renderLeads(); }
    }
    if (t.dataset && t.dataset.action === 'lead-followup-date') {
      const l = S.leads.find((x) => x.id === t.dataset.id);
      if (l) {
        l.nextFollowUp = t.value;
        delete S.fired['lead-' + l.id];
        save(); renderLeads();
      }
    }
  });

  function bind() {
    $('#chatForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('#chatInput');
      const v = inp.value.trim();
      if (!v || chatBusy) return;
      inp.value = '';
      sendChat(v);
    });

    $('#chatInput').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.shiftKey) return;
      e.preventDefault();
      const form = $('#chatForm');
      if (form.requestSubmit) form.requestSubmit();
      else form.dispatchEvent(new Event('submit', { cancelable: true }));
    });

    $('#mktForm').addEventListener('submit', (e) => {
      e.preventDefault();
      analyzeMarket($('#mktSymbol').value, $('#mktInterval').value);
    });
    ['#mktCapital', '#mktRisk'].forEach((sel) => {
      const el = $(sel);
      if (el) el.addEventListener('input', () => { if (lastMarket) renderMarket(lastMarket); });
    });

    $('#genBtn').addEventListener('click', runGenerate);

    const vmic = $('#voiceMic');
    if (vmic) vmic.addEventListener('click', voiceStart);
    const vsup = $('#voiceSupport');
    if (vsup && !(window.SpeechRecognition || window.webkitSpeechRecognition)) {
      vsup.textContent = '⚠️ Ye browser voice input support nahi karta. Chrome / Edge / Android Chrome use karo. Neeche ke buttons se commands test kar sakte ho.';
    }

    $('#addIdeaBtn').addEventListener('click', () => {
      const inp = $('#quickIdea');
      const v = inp.value.trim();
      if (!v) return;
      S.library.unshift({ id: uid(), title: v, type: 'post', platform: 'Instagram', status: 'idea', text: v, scheduleAt: '', createdAt: new Date().toISOString() });
      inp.value = '';
      save(); renderLibrary();
      toast('Idea added ✅');
    });

    $('#trendForm').addEventListener('submit', (e) => {
      e.preventDefault();
      searchTrends($('#trendQ').value, $('#trendCity').value);
    });

    $('#locForm').addEventListener('submit', (e) => {
      e.preventDefault();
      researchLocality($('#locQ').value);
    });

    $('#leadForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('#ldName').value.trim();
      if (!name) return;
      S.leads.unshift({
        id: uid(), name,
        phone: $('#ldPhone').value.trim(),
        requirement: $('#ldReq').value.trim(),
        budget: $('#ldBudget').value.trim(),
        source: $('#ldSource').value,
        notes: $('#ldNotes').value.trim(),
        status: 'new',
        nextFollowUp: tomorrowStr(),
        feedback: [],
        plan: '',
        planMsg: '',
        createdAt: new Date().toISOString()
      });
      e.target.reset();
      save(); renderLeads();
      toast('Lead added ✅');
    });

    $('#revForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const amount = Number($('#rvAmount').value);
      if (!amount || amount <= 0) { toast('Amount daalo'); return; }
      S.revenue.unshift({
        id: uid(),
        source: $('#rvSource').value,
        amount,
        date: $('#rvDate').value || todayStr(),
        note: $('#rvNote').value.trim()
      });
      e.target.reset();
      $('#rvDate').value = todayStr();
      save(); renderMoney();
      toast('Income added ✅');
    });

    $('#saveSettingsBtn').addEventListener('click', saveSettings);
    $('#testAiBtn').addEventListener('click', testAi);
    $('#exportBtn').addEventListener('click', exportData);
    $('#importFile').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importData(f);
      e.target.value = '';
    });
    $('#resetBtn').addEventListener('click', () => {
      if (confirm('Sab data delete ho jayega (leads, planner, income, settings). Continue?')) {
        localStorage.removeItem(KEY);
        location.reload();
      }
    });

    const doInstall = async () => {
      if (installPrompt) {
        installPrompt.prompt();
        try { await installPrompt.userChoice; } catch (e) { /* ignore */ }
        installPrompt = null;
        $('#installBtn').classList.add('hidden');
      } else {
        toast('Browser menu → "Add to Home screen" / "Install app"');
      }
    };
    $('#installBtn').addEventListener('click', doInstall);
    $('#installBtn2').addEventListener('click', doInstall);

    // Voice input
    const micBtn = $('#micBtn');
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      micBtn.addEventListener('click', () => toast('Voice input is not supported in this browser'));
    } else {
      let rec = null;
      let listening = false;
      micBtn.addEventListener('click', () => {
        if (listening && rec) { try { rec.stop(); } catch (e) { /* ignore */ } return; }
        rec = new SR();
        rec.lang = 'hi-IN';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        listening = true;
        micBtn.classList.add('rec');
        rec.onresult = (ev) => {
          const text = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : '';
          if (text) {
            const inp = $('#chatInput');
            inp.value = (inp.value ? inp.value + ' ' : '') + text;
            inp.focus();
          }
        };
        rec.onerror = () => toast('Voice input error — try again');
        rec.onend = () => { listening = false; micBtn.classList.remove('rec'); };
        try { rec.start(); } catch (e) { listening = false; micBtn.classList.remove('rec'); }
      });
    }
  }

  /* ----------------------------- Init ----------------------------- */

  function initPwa() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      });
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      installPrompt = e;
      $('#installBtn').classList.remove('hidden');
    });
    window.addEventListener('appinstalled', () => {
      $('#installBtn').classList.add('hidden');
      toast('Installed ✅ App ab home screen se khulega');
    });
  }

  async function init() {
    bind();
    initPwa();
    $('#rvDate').value = todayStr();

    if (S.chat.length && S.chat[0].role === 'assistant' && /^Namaste!/.test(S.chat[0].content || '')) {
      // Refresh the stored greeting so old EstateJarvis/demo text never shows again.
      S.chat[0] = { role: 'assistant', welcome: true, mode: '', content: WELCOME };
    } else if (!S.chat.length) {
      S.chat.push({ role: 'assistant', welcome: true, mode: '', content: WELCOME });
    }
    save();

    renderChat();
    renderResult(null);
    renderLeads();
    renderMoney();
    updateChips();

    try {
      const st = await api('/api/status');
      // Server env key is optional; never reset an AI-live state that came from the device key.
      if (st.ai && !S.aiLive) { S.aiLive = true; save(); }
      showAiTestStatus();
    } catch (e) { /* offline ok */ }

    setInterval(checkDue, 30000);
    setTimeout(checkDue, 2500);
  }

  // Small hook for debugging / voice-command testing from the console.
  window.MARS = { runVoiceCommand: (t) => runVoiceCommand(t), researchLocality: (q) => researchLocality(q), state: () => S };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
