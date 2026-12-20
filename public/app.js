/* EstateJarvis frontend — vanilla JS PWA, data stored in localStorage on this device */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  const pad2 = (n) => String(n).padStart(2, '0');
  const localDateStr = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const todayStr = () => localDateStr();
  const thisMonthStr = () => todayStr().slice(0, 7);
  function waNumber(phone) {
    let d = String(phone || '').replace(/\D/g, '').replace(/^0+/, '');
    if (d.length === 10) d = '91' + d;
    return d.length >= 10 && d.length <= 15 ? d : '';
  }
  const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

  const TYPE_LABELS = {
    post: 'Post', hooks: 'Hooks', reel: 'Reel/Short', youtube: 'YouTube video', listing: 'Listing',
    hashtags: 'Hashtags', followup: 'Follow-up', reply: 'Reply', ideas: 'Content plan'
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
    aiLive: false
  };
  const KEY = 'estatejarvis_v1';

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
    out.revenue = out.revenue.filter((r) => r.id && typeof r.id === 'string');
    out.chat = out.chat.filter((m) => typeof m.content === 'string');
    if (!out.checks || typeof out.checks !== 'object' || Array.isArray(out.checks)) out.checks = {};
    if (!out.fired || typeof out.fired !== 'object' || Array.isArray(out.fired)) out.fired = {};
    out.aiLive = Boolean(out.aiLive);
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
    const live = Boolean(S.settings.apiKey) || S.aiLive === true;
    chip.textContent = live ? 'AI live' : 'Demo mode';
    chip.className = 'chip ' + (live ? 'live' : 'demo');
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
      return `<div class="msg assistant ${m.mode === 'demo' ? 'demo' : ''}">${esc(m.content)}${m.mode === 'demo' ? '<span class="tag">Demo mode — add an AI key in Settings for full AI answers</span>' : ''}</div>`;
    }).join('') + '<div id="chatTyping" class="msg assistant hidden">Jarvis soch raha hai…</div>';
    scrollChat();
  }

  function scrollChat() {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  }

  let chatBusy = false;
  async function sendChat(text) {
    text = String(text || '').trim();
    if (!text || chatBusy) return;
    chatBusy = true;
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
      S.chat.push({ role: 'assistant', content: res.reply, mode: res.mode });
      if (res.mode === 'ai') S.aiLive = true;
      S.chat = S.chat.slice(-60);
      save();
      renderChat();
      if (res.error) toast('AI error — template answer shown');
    } catch (e) {
      S.chat.push({ role: 'assistant', content: 'Network error: ' + e.message + '\n\nCheck that the server is running and try again.', mode: 'demo' });
      save();
      renderChat();
    } finally {
      chatBusy = false;
    }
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
    if (!res) {
      box.innerHTML = '<div class="empty">Fill the form and tap Generate. Jarvis will write hooks, captions, scripts, hashtags and more.</div>';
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
    btn.textContent = '⏳ Jarvis likh raha hai…';
    try {
      const res = await api('/api/llm/generate', { type, input, settings: S.settings, profile: S.profile });
      lastMeta = { topic: topic || 'Content', type, platform: input.platform };
      if (res.mode === 'ai') S.aiLive = true;
      renderResult(res);
      setTimeout(() => { const el = $('#studioResult'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
    } catch (e) {
      toast('Error: ' + e.message);
    } finally {
      generating = false;
      btn.disabled = false;
      btn.textContent = '⚡ Generate with Jarvis';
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
              new Notification('EstateJarvis — post time!', { body: it.title });
            }
          } catch (e) { /* ignore */ }
        }
      }
    });
    if (changed) {
      save();
      if (currentTab === 'studio' && currentSub === 'library') renderLibrary();
    }
  }

  /* ----------------------------- Trends ----------------------------- */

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
      <button class="btn" data-action="market-ask">🧠 Jarvis se poocho</button>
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
      return `<div class="item">
        <div class="item-top">
          <div>
            <div class="item-title">${esc(l.name)}</div>
            <div class="item-meta">${esc(l.requirement || 'Requirement not set')} • ${esc(l.budget || 'Budget not set')} • ${esc(l.source || 'Other')}</div>
          </div>
          <span class="badge ${esc(l.status)}">${esc((LEAD_STATUSES.find((s) => s[0] === l.status) || ['', l.status])[1])}</span>
        </div>
        ${l.notes ? `<div class="item-meta">📝 ${esc(l.notes)}</div>` : ''}
        <div class="item-controls">
          <select data-action="lead-status" data-id="${esc(l.id)}" aria-label="Lead status">
            ${LEAD_STATUSES.map(([v, lab]) => `<option value="${v}" ${l.status === v ? 'selected' : ''}>${lab}</option>`).join('')}
          </select>
          ${waNum ? `<a class="btn" href="https://wa.me/${esc(waNum)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
          ${digits ? `<a class="btn" href="tel:${esc(l.phone)}">Call</a>` : ''}
          <button class="btn primary" data-action="lead-follow" data-id="${esc(l.id)}">✨ Follow-up msg</button>
          <button class="btn danger" data-action="lead-delete" data-id="${esc(l.id)}">Delete</button>
        </div>
        ${fu ? `<div class="item-text" style="margin-top:9px">${esc(fu)}</div>
          <div class="item-controls"><button class="btn" data-action="lead-copy-follow" data-id="${esc(l.id)}">Copy message</button>
          ${waNum ? `<a class="btn" href="https://wa.me/${esc(waNum)}?text=${encodeURIComponent(fu)}" target="_blank" rel="noopener">Send on WhatsApp</a>` : ''}</div>` : ''}
      </div>`;
    }).join('');
  }

  async function leadFollowup(id) {
    const lead = S.leads.find((l) => l.id === id);
    if (!lead || followBusy[id]) return;
    followBusy[id] = true;
    followups[id] = 'Jarvis likh raha hai…';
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
    const provider = $('#aiProvider').value;
    let model = $('#aiModel').value.trim();
    let baseUrl = $('#aiBase').value.trim();
    if (provider === 'gemini' && /^gpt-|^deepseek-/i.test(model)) model = 'gemini-3.8-flash';
    if (provider !== 'gemini' && /^gemini-/i.test(model)) model = '';
    if (provider === 'megaseek' && (!baseUrl || /openai\.com|openrouter/i.test(baseUrl))) baseUrl = 'https://api.megaseek.dev/v1';
    if (provider === 'megaseek' && /\.megaseek\.dev/i.test($('#aiBase').value) && !model) model = 'deepseek-v4.1-flash';
    $('#aiModel').value = model;
    $('#aiBase').value = baseUrl;
    S.settings = {
      provider,
      apiKey: $('#aiKey').value.trim(),
      baseUrl,
      model
    };
    save();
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
      if (res.mode === 'ai' && !res.error) {
        S.aiLive = true; save();
        toast('AI connected ✅ (' + res.reply.slice(0, 40) + ')');
      } else {
        toast(res.error ? 'AI failed: ' + res.error.slice(0, 80) : 'No API key — demo mode');
      }
    } catch (e) {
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
    a.download = `estatejarvis-backup-${todayStr()}.json`;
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
    const trendChip = e.target.closest('[data-trend]');
    if (trendChip) {
      $('#trendQ').value = trendChip.dataset.trend;
      searchTrends(trendChip.dataset.trend, $('#trendCity').value);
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
        if (lastResult) shareText('EstateJarvis content', plainText(lastResult));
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

    if (!S.chat.length) {
      S.chat.push({
        role: 'assistant',
        mode: 'demo',
        content: 'Namaste! 🙏 Main EstateJarvis hoon — aapka real estate assistant aur social media manager.\n\nMain content likhta hoon (posts, viral hooks, Reels/Shorts scripts, YouTube plans, listing copy), live trends dhoondhta hoon, leads manage karta hoon aur income track karta hoon.\n\nNeeche se koi quick button dabao ya apna sawaal likho.\n\nTip: Settings ⚙ mein apni AI API key dalo to demo mode se full AI mode on ho jayega.'
      });
      save();
    }

    renderChat();
    renderResult(null);
    renderLeads();
    renderMoney();
    updateChips();

    try {
      const st = await api('/api/status');
      S.aiLive = Boolean(st.ai);
      save();
    } catch (e) { /* offline ok */ }

    setInterval(checkDue, 30000);
    setTimeout(checkDue, 2500);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
