'use strict';

/* ===== Константи ===== */
const DATA_KEY = 'budgetPwa.v1.data';
const RATES_KEY = 'budgetPwa.v1.rates';
const NBP = 'https://api.nbp.pl/api/exchangerates/rates/a';

const CURRENCIES = {
  PLN: { symbol: 'zł', name: 'злотий' },
  UAH: { symbol: '₴', name: 'гривня' },
  EUR: { symbol: '€', name: 'євро' },
  USD: { symbol: '$', name: 'долар' },
};
const FOREIGN = ['UAH', 'EUR', 'USD'];

const EXPENSE_CATEGORIES = [
  { name: 'Продукти', emoji: '🛒', color: '#0f9d6c' },
  { name: 'Кафе', emoji: '☕', color: '#b7791f' },
  { name: 'Транспорт', emoji: '🚌', color: '#2563eb' },
  { name: 'Житло', emoji: '🏠', color: '#7c3aed' },
  { name: 'Навчання', emoji: '🎓', color: '#0891b2' },
  { name: 'Здоровʼя', emoji: '💊', color: '#e05252' },
  { name: 'Розваги', emoji: '🎬', color: '#db2777' },
  { name: 'Покупки', emoji: '🛍️', color: '#ea580c' },
  { name: 'Подорожі', emoji: '✈️', color: '#0d9488' },
  { name: 'Інше', emoji: '📦', color: '#64748b' },
];
const INCOME_CATEGORIES = [
  { name: 'Зарплата', emoji: '💼', color: '#0f9d6c' },
  { name: 'Стипендія', emoji: '🎓', color: '#0891b2' },
  { name: 'Переказ', emoji: '💸', color: '#2563eb' },
  { name: 'Інше', emoji: '📦', color: '#64748b' },
];
const ALL_CATEGORIES = [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES];
const MONTHS_UK = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень',
  'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];
const MONTHS_SHORT = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру'];

/* ===== Стан ===== */
let data = loadData();
let ratesCache = loadRates(); // { UAH: { '2026-12-16': 0.0919, ... }, ... }
const now = new Date();
let viewYear = now.getFullYear();
let viewMonth = now.getMonth(); // 0-11
let ratesState = { currency: 'UAH', periodDays: 30, series: {}, offline: false, loaded: false };
let txState = { editingId: null, type: 'expense', category: 'Продукти', rateInfo: null, rateSeq: 0 };

function loadData() {
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.transactions)) {
        return { transactions: parsed.transactions, settings: parsed.settings || { limit: null },
          deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [] };
      }
    }
  } catch (e) { /* пошкоджені дані — починаємо з порожнього */ }
  return { transactions: [], settings: { limit: null }, deleted: [] };
}
let syncSaveHook = null;
function saveData() {
  localStorage.setItem(DATA_KEY, JSON.stringify(data));
  if (syncSaveHook) syncSaveHook();
}
function saveDataLocalOnly() { localStorage.setItem(DATA_KEY, JSON.stringify(data)); }
function loadRates() {
  try {
    const raw = localStorage.getItem(RATES_KEY);
    if (raw) { const p = JSON.parse(raw); if (p && typeof p === 'object') return p; }
  } catch (e) { /* ignore */ }
  return {};
}
function saveRates() { try { localStorage.setItem(RATES_KEY, JSON.stringify(ratesCache)); } catch (e) { /* ignore */ } }

/* ===== Допоміжні ===== */
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function todayIso() { return isoDate(new Date()); }
function parseIso(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(iso, days) { const d = parseIso(iso); d.setDate(d.getDate() + days); return isoDate(d); }
function monthKey(y, m) { return y + '-' + pad(m + 1); }
function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
function round2(n) { return Math.round(n * 100) / 100; }

function fmtMoney(amount, currency) {
  const sym = (CURRENCIES[currency] || {}).symbol || currency;
  const formatted = Math.abs(amount).toLocaleString('uk-UA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (amount < 0 ? '−' : '') + formatted + ' ' + sym;
}
function fmtRateDisplay(code, rate) {
  // Для гривні зручніше за 100 ₴
  if (code === 'UAH') return { label: '100 ₴', value: fmtMoney(rate * 100, 'PLN') };
  return { label: '1 ' + CURRENCIES[code].symbol, value: fmtMoney(rate, 'PLN') };
}
function fmtDateShort(iso) {
  const d = parseIso(iso);
  return d.getDate() + ' ' + MONTHS_SHORT[d.getMonth()] + ' ' + d.getFullYear();
}
function parseAmount(str) {
  if (typeof str !== 'string') return NaN;
  const n = Number(str.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function categoryInfo(name) {
  return ALL_CATEGORIES.find((c) => c.name === name) || { name, emoji: '📦', color: '#64748b' };
}

/* ===== Курси НБП ===== */
function cacheRate(code, date, rate) {
  if (!ratesCache[code]) ratesCache[code] = {};
  ratesCache[code][date] = rate;
}
function cachedRateOnOrBefore(code, date) {
  const entries = Object.entries(ratesCache[code] || {}).filter(([d]) => d <= date).sort();
  if (!entries.length) return null;
  const [d, r] = entries[entries.length - 1];
  return { rate: r, rateDate: d };
}
function latestCachedRate(code) {
  const entries = Object.entries(ratesCache[code] || {}).sort();
  if (!entries.length) return null;
  const [d, r] = entries[entries.length - 1];
  return { rate: r, rateDate: d };
}

async function fetchNbpRange(code, startIso, endIso) {
  const url = NBP + '/' + code.toLowerCase() + '/' + startIso + '/' + endIso + '/?format=json';
  const res = await fetch(url);
  if (!res.ok) throw new Error('NBP ' + res.status);
  const json = await res.json();
  const list = (json.rates || []).map((r) => ({ date: r.effectiveDate, rate: r.mid }));
  list.forEach(({ date, rate }) => cacheRate(code, date, rate));
  saveRates();
  return list;
}

/**
 * Курс валюти до PLN на дату запису.
 * Повертає { rate, rateDate, estimated, offline } або null, якщо курсу немає взагалі.
 */
async function getRate(code, dateIso) {
  if (code === 'PLN') return { rate: 1, rateDate: dateIso, estimated: false, offline: false };
  const exact = (ratesCache[code] || {})[dateIso];
  // Майбутня дата: офіційного курсу ще немає — беремо останній відомий
  const isFuture = dateIso > todayIso();
  try {
    if (!isFuture) {
      const list = await fetchNbpRange(code, addDays(dateIso, -14), dateIso);
      const usable = list.filter((r) => r.date <= dateIso);
      if (usable.length) {
        const last = usable[usable.length - 1];
        return { rate: last.rate, rateDate: last.date, estimated: last.date !== dateIso, offline: false };
      }
    } else {
      const list = await fetchNbpRange(code, addDays(todayIso(), -14), todayIso());
      if (list.length) {
        const last = list[list.length - 1];
        return { rate: last.rate, rateDate: last.date, estimated: true, offline: false };
      }
    }
  } catch (e) { /* офлайн або немає даних — пробуємо кеш */ }
  if (exact) return { rate: exact, rateDate: dateIso, estimated: false, offline: true };
  const before = cachedRateOnOrBefore(code, dateIso);
  if (before) return { rate: before.rate, rateDate: before.rateDate, estimated: true, offline: true };
  const latest = latestCachedRate(code);
  if (latest) return { rate: latest.rate, rateDate: latest.rateDate, estimated: true, offline: true };
  return null;
}

/** Історія курсів для вкладки «Курси» (останні ~3 місяці). */
async function loadRateSeries() {
  let offline = false;
  await Promise.all(FOREIGN.map(async (code) => {
    try {
      await fetchNbpRange(code, addDays(todayIso(), -92), todayIso()); // NBP: максимум 93 дні в одному запиті
    } catch (e) { offline = true; }
  }));
  ratesState.offline = offline;
  ratesState.series = {};
  FOREIGN.forEach((code) => {
    ratesState.series[code] = Object.entries(ratesCache[code] || {})
      .map(([date, rate]) => ({ date, rate }))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
  });
  ratesState.loaded = true;
}
function latestRate(code) {
  if (code === 'PLN') return { rate: 1, rateDate: todayIso() };
  const series = ratesState.series[code] || [];
  if (series.length) { const l = series[series.length - 1]; return { rate: l.rate, rateDate: l.date }; }
  return latestCachedRate(code);
}

/* ===== Екран «Бюджет» ===== */
function monthTransactions(y, m) {
  const key = monthKey(y, m);
  return data.transactions
    .filter((t) => t.date.startsWith(key))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0)));
}
function sums(list) {
  let income = 0, expense = 0;
  list.forEach((t) => { if (t.type === 'income') income += t.amountPln; else expense += t.amountPln; });
  return { income: round2(income), expense: round2(expense), balance: round2(income - expense) };
}

function renderBudget() {
  $('month-label').textContent = MONTHS_UK[viewMonth] + ' ' + viewYear;
  const list = monthTransactions(viewYear, viewMonth);
  const { income, expense, balance } = sums(list);
  $('hero-balance').textContent = fmtMoney(balance, 'PLN');
  $('hero-income').textContent = fmtMoney(income, 'PLN');
  $('hero-expense').textContent = fmtMoney(expense, 'PLN');
  renderLimit(expense);
  renderCategories(list, expense);
  renderSixMonths();
  renderTransactions(list);
}

function renderLimit(expense) {
  const limit = data.settings && data.settings.limit;
  const block = $('limit-block');
  if (!limit || limit <= 0) { block.hidden = true; return; }
  block.hidden = false;
  const pct = Math.min(100, (expense / limit) * 100);
  const bar = $('limit-bar');
  bar.style.width = pct + '%';
  bar.className = 'progress-bar' + (expense > limit ? ' over' : pct >= 80 ? ' warn' : '');
  $('limit-numbers').textContent = fmtMoney(expense, 'PLN') + ' / ' + fmtMoney(limit, 'PLN');
  const remaining = round2(limit - expense);
  const today = new Date();
  const isCurrent = viewYear === today.getFullYear() && viewMonth === today.getMonth();
  const isPast = viewYear < today.getFullYear() || (viewYear === today.getFullYear() && viewMonth < today.getMonth());
  let hint;
  if (remaining < 0) {
    hint = 'Ліміт перевищено на ' + fmtMoney(Math.abs(remaining), 'PLN') + '.';
  } else if (isCurrent) {
    const daysLeft = daysInMonth(viewYear, viewMonth) - today.getDate() + 1;
    hint = 'Залишилося ' + fmtMoney(remaining, 'PLN') + ' — приблизно ' +
      fmtMoney(round2(remaining / daysLeft), 'PLN') + ' на день до кінця місяця.';
  } else if (isPast) {
    hint = 'Місяць завершено в межах ліміту, залишок ' + fmtMoney(remaining, 'PLN') + '.';
  } else {
    hint = 'Ліміт на місяць: ' + fmtMoney(limit, 'PLN') + ', приблизно ' +
      fmtMoney(round2(limit / daysInMonth(viewYear, viewMonth)), 'PLN') + ' на день.';
  }
  $('limit-hint').textContent = hint;
}

function renderCategories(list, totalExpense) {
  const byCat = {};
  list.filter((t) => t.type === 'expense').forEach((t) => {
    byCat[t.category] = round2((byCat[t.category] || 0) + t.amountPln);
  });
  const rows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const box = $('categories');
  if (!rows.length) {
    box.innerHTML = '<div class="empty">Цього місяця витрат ще немає.<br>Додай першу кнопкою «+».</div>';
    return;
  }
  const max = rows[0][1];
  box.innerHTML = rows.map(([name, amount]) => {
    const info = categoryInfo(name);
    const pct = totalExpense > 0 ? Math.round((amount / totalExpense) * 100) : 0;
    return '<div class="cat-row">' +
      '<div class="cat-head"><span class="cat-name"><span>' + info.emoji + '</span>' + escapeHtml(name) + '</span>' +
      '<span class="cat-amount">' + fmtMoney(amount, 'PLN') + ' <small>' + pct + '%</small></span></div>' +
      '<div class="cat-track"><div class="cat-fill" style="width:' + Math.max(3, (amount / max) * 100) + '%;background:' + info.color + '"></div></div>' +
      '</div>';
  }).join('');
}

function renderSixMonths() {
  const cols = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(viewYear, viewMonth - i, 1);
    const y = d.getFullYear(), m = d.getMonth();
    const { expense } = sums(monthTransactions(y, m));
    cols.push({ y, m, expense, current: i === 0 });
  }
  const max = Math.max(...cols.map((c) => c.expense), 0);
  $('six-months').innerHTML = cols.map((c) => {
    const h = max > 0 ? Math.max(3, (c.expense / max) * 78) : 3;
    const label = c.expense > 0 ? Math.round(c.expense).toLocaleString('uk-UA') : '';
    return '<div class="bar-col">' +
      '<div class="bar-value">' + label + '</div>' +
      '<div class="bar' + (c.current ? ' current' : '') + '" style="height:' + h + 'px" title="' +
        MONTHS_UK[c.m] + ' ' + c.y + ': ' + fmtMoney(c.expense, 'PLN') + '"></div>' +
      '<div class="bar-month' + (c.current ? ' current' : '') + '">' + MONTHS_SHORT[c.m] + '</div>' +
      '</div>';
  }).join('');
}

function renderTransactions(list) {
  const box = $('transactions');
  if (!list.length) {
    box.innerHTML = '<div class="empty">Записів цього місяця немає.</div>';
    return;
  }
  box.innerHTML = list.map((t) => {
    const info = categoryInfo(t.category);
    const title = t.note ? escapeHtml(t.note) : escapeHtml(t.category);
    const sub = (t.note ? escapeHtml(t.category) + ' · ' : '') + fmtDateShort(t.date);
    const orig = t.currency !== 'PLN'
      ? '<div class="orig">' + fmtMoney(t.amount, t.currency) + '</div>' : '';
    const sign = t.type === 'income' ? '+' : '−';
    return '<button type="button" class="tx" data-tx-id="' + t.id + '">' +
      '<span class="tx-icon" style="background:' + info.color + '22">' + info.emoji + '</span>' +
      '<span class="tx-main"><span class="tx-title">' + title + '</span><br><span class="tx-sub">' + sub + '</span></span>' +
      '<span class="tx-amount"><span class="pln ' + t.type + '">' + sign + fmtMoney(t.amountPln, 'PLN') + '</span>' + orig + '</span>' +
      '</button>';
  }).join('');
  box.querySelectorAll('[data-tx-id]').forEach((el) => {
    el.addEventListener('click', () => openTxSheet(el.getAttribute('data-tx-id')));
  });
}

/* ===== Екран «Курси» ===== */
function renderRates() {
  // Чіпси валют
  $('rate-currency-chips').innerHTML = FOREIGN.map((code) =>
    '<button type="button" class="chip' + (code === ratesState.currency ? ' active' : '') +
    '" data-rate-currency="' + code + '">' + CURRENCIES[code].symbol + ' ' + code + '</button>'
  ).join('');
  $('rate-currency-chips').querySelectorAll('[data-rate-currency]').forEach((el) => {
    el.addEventListener('click', () => { ratesState.currency = el.getAttribute('data-rate-currency'); renderRates(); });
  });

  const code = ratesState.currency;
  const series = ratesState.series[code] || [];
  const last = series[series.length - 1];
  const prev = series[series.length - 2];

  if (!last) {
    $('rate-hero-label').textContent = code + ' до злотого';
    $('rate-hero-value').textContent = '—';
    $('rate-hero-change').textContent = '';
    $('rate-hero-date').textContent = ratesState.loaded
      ? 'Не вдалося завантажити курси. Перевір зʼєднання з інтернетом.'
      : 'Завантажую курси НБП…';
    $('rate-chart').innerHTML = '<div class="empty">' +
      (ratesState.loaded ? 'Графік недоступний без збережених курсів.' : 'Завантаження…') + '</div>';
    $('rate-stats').innerHTML = '';
  } else {
    const disp = fmtRateDisplay(code, last.rate);
    $('rate-hero-label').textContent = disp.label + ' =';
    $('rate-hero-value').textContent = disp.value;
    if (prev) {
      const diffPct = ((last.rate - prev.rate) / prev.rate) * 100;
      const arrow = diffPct > 0.0001 ? '▲' : diffPct < -0.0001 ? '▼' : '•';
      const cls = diffPct > 0.0001 ? 'up' : diffPct < -0.0001 ? 'down' : '';
      $('rate-hero-change').className = 'rate-change ' + cls;
      $('rate-hero-change').textContent = arrow + ' ' +
        (diffPct >= 0 ? '+' : '') + diffPct.toFixed(2).replace('.', ',') + '% за день';
    } else {
      $('rate-hero-change').textContent = '';
    }
    $('rate-hero-date').textContent = 'Курс НБП на ' + fmtDateShort(last.date) +
      (ratesState.offline ? ' · показано збережені дані (офлайн)' : '');
    renderRateChart(series);
  }

  // Періоди
  const periods = [{ d: 7, label: '7 днів' }, { d: 30, label: '30 днів' }, { d: 90, label: '3 місяці' }];
  $('rate-period-chips').innerHTML = periods.map((p) =>
    '<button type="button" class="chip' + (p.d === ratesState.periodDays ? ' active' : '') +
    '" data-period="' + p.d + '">' + p.label + '</button>'
  ).join('');
  $('rate-period-chips').querySelectorAll('[data-period]').forEach((el) => {
    el.addEventListener('click', () => { ratesState.periodDays = Number(el.getAttribute('data-period')); renderRates(); });
  });

  // Картки валют
  $('rate-cards').innerHTML = FOREIGN.map((c) => {
    const s = ratesState.series[c] || [];
    const l = s[s.length - 1], p = s[s.length - 2];
    let changeHtml = '';
    if (l && p) {
      const diffPct = ((l.rate - p.rate) / p.rate) * 100;
      const cls = diffPct > 0.0001 ? 'up' : diffPct < -0.0001 ? 'down' : '';
      changeHtml = '<div class="rate-card-change ' + cls + '">' +
        (diffPct >= 0 ? '+' : '') + diffPct.toFixed(2).replace('.', ',') + '%</div>';
    }
    const value = l ? fmtRateDisplay(c, l.rate).value : '—';
    const label = l ? fmtRateDisplay(c, l.rate).label : c;
    return '<button type="button" class="rate-card' + (c === code ? ' active' : '') + '" data-rate-card="' + c + '">' +
      '<div class="rate-card-code">' + CURRENCIES[c].symbol + ' ' + c + '</div>' +
      '<div class="rate-card-value">' + label + ' = ' + value + '</div>' + changeHtml + '</button>';
  }).join('');
  $('rate-cards').querySelectorAll('[data-rate-card]').forEach((el) => {
    el.addEventListener('click', () => { ratesState.currency = el.getAttribute('data-rate-card'); renderRates(); });
  });

  renderConverter();
  $('rates-note').textContent = !ratesState.loaded
    ? 'Завантажую курси…'
    : ratesState.offline
      ? 'Не вдалося оновити курси — показано останні збережені дані НБП.'
      : 'Джерело: Національний банк Польщі (api.nbp.pl), таблиця A.';
  $('rates-retry').hidden = !(ratesState.loaded && ratesState.offline);
}

function renderRateChart(series) {
  const cutoff = addDays(todayIso(), -ratesState.periodDays);
  const points = series.filter((p) => p.date >= cutoff);
  const use = points.length >= 2 ? points : series.slice(-2);
  const box = $('rate-chart');
  if (use.length < 2) {
    box.innerHTML = '<div class="empty">Замало даних для графіка.</div>';
    $('rate-stats').innerHTML = '';
    return;
  }
  const rates = use.map((p) => p.rate);
  const min = Math.min(...rates), max = Math.max(...rates);
  const avg = rates.reduce((a, b) => a + b, 0) / rates.length;
  const W = 520, H = 190, PADX = 8, PADY = 16;
  const span = (max - min) || max * 0.01 || 1;
  const x = (i) => PADX + (i / (use.length - 1)) * (W - PADX * 2);
  const y = (r) => PADY + (1 - (r - min) / span) * (H - PADY * 2);
  const line = use.map((p, i) => x(i).toFixed(1) + ',' + y(p.rate).toFixed(1)).join(' ');
  const area = PADX + ',' + (H - 4) + ' ' + line + ' ' + (W - PADX) + ',' + (H - 4);
  const lastP = use[use.length - 1];
  box.innerHTML =
    '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Графік курсу ' + ratesState.currency + '">' +
    '<polygon points="' + area + '" fill="#0f766e" opacity="0.12"></polygon>' +
    '<polyline points="' + line + '" fill="none" stroke="#0f766e" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"></polyline>' +
    '<circle cx="' + x(use.length - 1) + '" cy="' + y(lastP.rate) + '" r="5" fill="#0f766e"></circle>' +
    '</svg>' +
    '<div style="display:flex;justify-content:space-between;color:var(--muted);font-size:13px">' +
    '<span>' + fmtDateShort(use[0].date) + '</span><span>' + fmtDateShort(lastP.date) + '</span></div>';
  const disp = (r) => fmtRateDisplay(ratesState.currency, r).value;
  $('rate-stats').innerHTML =
    '<div class="rate-stat"><div class="rate-stat-label">Мінімум</div><div class="rate-stat-value">' + disp(min) + '</div></div>' +
    '<div class="rate-stat"><div class="rate-stat-label">Середній</div><div class="rate-stat-value">' + disp(avg) + '</div></div>' +
    '<div class="rate-stat"><div class="rate-stat-label">Максимум</div><div class="rate-stat-value">' + disp(max) + '</div></div>';
}

function renderConverter() {
  const amount = parseAmount($('conv-amount').value);
  const from = $('conv-from').value;
  const box = $('conv-results');
  const fromRate = latestRate(from);
  if (!Number.isFinite(amount) || amount < 0 || !fromRate) {
    box.innerHTML = '<div class="empty">Введи суму, щоб побачити конвертацію.</div>';
    return;
  }
  const inPln = amount * fromRate.rate;
  box.innerHTML = Object.keys(CURRENCIES)
    .filter((c) => c !== from)
    .map((c) => {
      const r = latestRate(c);
      const val = r ? inPln / r.rate : NaN;
      return '<div class="conv-row"><span>' + CURRENCIES[c].symbol + ' ' + c + '</span><b>' +
        (Number.isFinite(val) ? fmtMoney(round2(val), c) : '—') + '</b></div>';
    }).join('');
}

/* ===== Форма запису ===== */
function openSheet(id) { $(id).hidden = false; document.body.style.overflow = 'hidden'; }
function closeSheet(id) { $(id).hidden = true; document.body.style.overflow = ''; }

function renderTxCategories() {
  const cats = txState.type === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES;
  if (!cats.some((c) => c.name === txState.category)) txState.category = cats[0].name;
  $('tx-categories').innerHTML = cats.map((c) =>
    '<button type="button" class="cat-chip' + (c.name === txState.category ? ' active' : '') +
    '" data-category="' + escapeHtml(c.name) + '"><span class="emoji">' + c.emoji + '</span>' +
    escapeHtml(c.name) + '</button>'
  ).join('');
  $('tx-categories').querySelectorAll('[data-category]').forEach((el) => {
    el.addEventListener('click', () => { txState.category = el.getAttribute('data-category'); renderTxCategories(); });
  });
}

function setTxType(type) {
  txState.type = type;
  $('tx-type-expense').classList.toggle('active', type === 'expense');
  $('tx-type-income').classList.toggle('active', type === 'income');
  renderTxCategories();
}

function openTxSheet(editingId) {
  const tx = editingId ? data.transactions.find((t) => t.id === editingId) : null;
  txState.editingId = tx ? tx.id : null;
  $('tx-title').textContent = tx ? 'Редагувати запис' : 'Новий запис';
  $('tx-delete').hidden = !tx;
  $('tx-error').hidden = true;
  setTxType(tx ? tx.type : 'expense');
  txState.category = tx ? tx.category : 'Продукти';
  renderTxCategories();
  $('tx-amount').value = tx ? String(tx.amount).replace('.', ',') : '';
  $('tx-currency').value = tx ? tx.currency : 'PLN';
  $('tx-date').value = tx ? tx.date : todayIso();
  $('tx-note').value = tx ? (tx.note || '') : '';
  openSheet('tx-sheet');
  updateTxPreview();
  if (!tx) setTimeout(() => $('tx-amount').focus(), 60);
}

async function updateTxPreview() {
  const seq = ++txState.rateSeq;
  const amount = parseAmount($('tx-amount').value);
  const currency = $('tx-currency').value;
  const date = $('tx-date').value || todayIso();
  const preview = $('tx-preview');
  const saveBtn = $('tx-save');
  txState.rateInfo = null;

  if (currency === 'PLN') {
    preview.innerHTML = Number.isFinite(amount) && amount > 0
      ? '≈ ' + fmtMoney(round2(amount), 'PLN') : '';
    saveBtn.disabled = false;
    return;
  }
  preview.innerHTML = '<span class="note">Завантажую курс НБП…</span>';
  saveBtn.disabled = true;
  const info = await getRate(currency, date);
  if (seq !== txState.rateSeq) return; // користувач уже змінив введення
  if (info) { info.forCurrency = currency; info.forDate = date; }
  txState.rateInfo = info;
  if (!info) {
    preview.innerHTML = '<span class="warn">Немає курсу ' + currency +
      ' і немає збереженого курсу офлайн. Підключися до інтернету, щоб зберегти запис у цій валюті.</span>';
    saveBtn.disabled = true;
    return;
  }
  saveBtn.disabled = false;
  let html = '';
  if (Number.isFinite(amount) && amount > 0) {
    html = '≈ ' + fmtMoney(round2(amount * info.rate), 'PLN');
  }
  const rateText = currency === 'UAH'
    ? '100 ₴ = ' + fmtMoney(round2(info.rate * 100), 'PLN')
    : '1 ' + CURRENCIES[currency].symbol + ' = ' + fmtMoney(info.rate, 'PLN');
  let note = 'Курс НБП на ' + fmtDateShort(info.rateDate) + ' · ' + rateText;
  if (info.offline) note += ' · офлайн, останній відомий курс';
  else if (info.estimated) note += ' · останній опублікований курс до дати запису';
  preview.innerHTML = html + '<span class="note">' + note + '</span>';
}

async function saveTx() {
  const errorBox = $('tx-error');
  errorBox.hidden = true;
  const amount = parseAmount($('tx-amount').value);
  const currency = $('tx-currency').value;
  const date = $('tx-date').value;
  const note = $('tx-note').value.trim();
  const fail = (msg) => { errorBox.textContent = msg; errorBox.hidden = false; };

  if (!Number.isFinite(amount) || amount <= 0) return fail('Введи суму більшу за нуль.');
  if (!date) return fail('Вибери дату запису.');

  let rateInfo = txState.rateInfo;
  if (currency !== 'PLN' && (!rateInfo || rateInfo.forCurrency !== currency || rateInfo.forDate !== date)) {
    rateInfo = await getRate(currency, date);
  }
  if (currency === 'PLN') rateInfo = { rate: 1, rateDate: date, estimated: false, offline: false };
  if (!rateInfo) {
    return fail('Немає курсу ' + currency + ' на цю дату і немає збереженого курсу офлайн. ' +
      'Підключися до інтернету та спробуй ще раз.');
  }

  const record = {
    id: txState.editingId || ('tx-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)),
    type: txState.type,
    amount: round2(amount),
    currency,
    rate: rateInfo.rate,
    rateDate: rateInfo.rateDate,
    rateEstimated: !!rateInfo.estimated,
    amountPln: round2(amount * rateInfo.rate),
    category: txState.category,
    date,
    note,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  if (txState.editingId) {
    const idx = data.transactions.findIndex((t) => t.id === txState.editingId);
    if (idx >= 0) { record.createdAt = data.transactions[idx].createdAt || record.createdAt; data.transactions[idx] = record; }
  } else {
    data.transactions.push(record);
  }
  saveData();
  // Перейти на місяць запису, щоб його було видно
  const d = parseIso(date);
  viewYear = d.getFullYear(); viewMonth = d.getMonth();
  closeSheet('tx-sheet');
  renderBudget();
}

function deleteTx() {
  if (!txState.editingId) return;
  data.transactions = data.transactions.filter((t) => t.id !== txState.editingId);
  // «Надгробок» видалення: без нього синхронізація воскресить запис
  // зі старої копії на іншому пристрої при обʼєднанні.
  data.deleted = (data.deleted || []).filter((d) => d.id !== txState.editingId);
  data.deleted.push({ id: txState.editingId, deletedAt: Date.now() });
  saveData();
  closeSheet('tx-sheet');
  renderBudget();
}

/* ===== Налаштування, експорт/імпорт ===== */
function openSettings() {
  const limit = data.settings && data.settings.limit;
  $('settings-limit').value = limit ? String(limit).replace('.', ',') : '';
  $('settings-message').textContent = '';
  openSheet('settings-sheet');
}
function saveSettings() {
  const raw = $('settings-limit').value.trim();
  if (!raw) {
    data.settings.limit = null;
  } else {
    const limit = parseAmount(raw);
    if (!Number.isFinite(limit) || limit <= 0) {
      $('settings-message').innerHTML = '<span class="warn">Ліміт має бути числом більшим за нуль.</span>';
      return;
    }
    data.settings.limit = round2(limit);
  }
  saveData();
  closeSheet('settings-sheet');
  renderBudget();
}
function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function exportJson() {
  download('budget-backup-' + todayIso() + '.json',
    JSON.stringify({ app: 'budget-pwa', version: 1, exportedAt: new Date().toISOString(), data }, null, 2),
    'application/json');
  $('settings-message').textContent = 'Резервну копію JSON збережено.';
}
function exportCsv() {
  const head = 'Дата;Тип;Категорія;Сума;Валюта;Курс до PLN;Сума PLN;Нотатка';
  const rows = [...data.transactions]
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((t) => [t.date, t.type === 'income' ? 'Дохід' : 'Витрата', t.category,
      String(t.amount).replace('.', ','), t.currency, String(t.rate).replace('.', ','),
      String(t.amountPln).replace('.', ','), (t.note || '').replace(/;/g, ',')].join(';'));
  download('budget-' + todayIso() + '.csv', '\uFEFF' + head + '\n' + rows.join('\n'), 'text/csv;charset=utf-8');
  $('settings-message').textContent = 'CSV збережено.';
}
function importJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const imported = parsed && parsed.data ? parsed.data : parsed;
      if (!imported || !Array.isArray(imported.transactions)) throw new Error('bad format');
      const valid = imported.transactions.filter((t) =>
        t && (t.type === 'income' || t.type === 'expense') &&
        Number.isFinite(t.amount) && Number.isFinite(t.amountPln) &&
        typeof t.date === 'string' && CURRENCIES[t.currency]);
      const importedIds = new Set(valid.map((t) => t.id));
      const tombstones = new Map();
      for (const d of [...(data.deleted || []), ...(Array.isArray(imported.deleted) ? imported.deleted : [])]) {
        if (d && d.id && !importedIds.has(d.id)) tombstones.set(d.id, d);
      }
      // Записи, яких немає в імпорті, вважаємо видаленими, інакше
      // синхронізація поверне їх із хмари.
      for (const t of data.transactions) {
        if (!importedIds.has(t.id)) tombstones.set(t.id, { id: t.id, deletedAt: Date.now() });
      }
      data = {
        transactions: valid,
        settings: imported.settings && typeof imported.settings === 'object'
          ? { limit: Number.isFinite(imported.settings.limit) ? imported.settings.limit : null }
          : { limit: null },
        deleted: [...tombstones.values()],
      };
      saveData();
      renderBudget();
      $('settings-message').textContent = 'Імпортовано записів: ' + valid.length + '.';
    } catch (e) {
      $('settings-message').innerHTML = '<span class="warn">Не вдалося імпортувати: файл не схожий на резервну копію цієї апки.</span>';
    }
  };
  reader.readAsText(file);
}

/* ===== Навігація та ініціалізація ===== */
function showView(name) {
  $('view-budget').classList.toggle('active', name === 'budget');
  $('view-rates').classList.toggle('active', name === 'rates');
  $('nav-budget').classList.toggle('active', name === 'budget');
  $('nav-rates').classList.toggle('active', name === 'rates');
  window.scrollTo(0, 0);
  if (name === 'rates') {
    renderRates();
    if (!ratesState.loaded) loadRateSeries().then(renderRates);
  }
}

function init() {
  renderBudget();

  $('month-prev').addEventListener('click', () => {
    const d = new Date(viewYear, viewMonth - 1, 1);
    viewYear = d.getFullYear(); viewMonth = d.getMonth(); renderBudget();
  });
  $('month-next').addEventListener('click', () => {
    const d = new Date(viewYear, viewMonth + 1, 1);
    viewYear = d.getFullYear(); viewMonth = d.getMonth(); renderBudget();
  });

  $('nav-budget').addEventListener('click', () => showView('budget'));
  $('nav-rates').addEventListener('click', () => showView('rates'));
  $('nav-add').addEventListener('click', () => openTxSheet(null));

  $('open-settings').addEventListener('click', openSettings);
  $('settings-save').addEventListener('click', saveSettings);
  $('export-json').addEventListener('click', exportJson);
  $('export-csv').addEventListener('click', exportCsv);
  $('import-json-btn').addEventListener('click', () => $('import-json-file').click());
  $('import-json-file').addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) importJson(e.target.files[0]);
    e.target.value = '';
  });

  $('tx-type-expense').addEventListener('click', () => setTxType('expense'));
  $('tx-type-income').addEventListener('click', () => setTxType('income'));
  ['tx-amount', 'tx-currency', 'tx-date'].forEach((id) => {
    $(id).addEventListener('input', () => {
      if (txState.rateInfo) { txState.rateInfo.forCurrency = null; }
      updateTxPreview();
    });
    $(id).addEventListener('change', updateTxPreview);
  });
  $('tx-save').addEventListener('click', saveTx);
  $('tx-delete').addEventListener('click', deleteTx);

  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => closeSheet(el.getAttribute('data-close')));
  });
  document.querySelectorAll('.sheet-backdrop').forEach((el) => {
    el.addEventListener('click', (e) => { if (e.target === el) closeSheet(el.id); });
  });

  $('rates-retry').addEventListener('click', () => {
    ratesState.loaded = false;
    renderRates();
    loadRateSeries().then(renderRates);
  });
  $('conv-amount').addEventListener('input', renderConverter);
  $('conv-from').addEventListener('change', renderConverter);

  // Тихо підвантажити курси, щоб конвертація у формі працювала і офлайн
  loadRateSeries().then(() => { if ($('view-rates').classList.contains('active')) renderRates(); });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
        .catch(() => { /* PWA просто працюватиме без офлайн-оболонки */ });
    });
    let swReloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swReloaded) return;
      swReloaded = true;
      window.location.reload();
    });
  }
}

document.addEventListener('DOMContentLoaded', init);

/* ===== Міст для sync.js (Firebase-синхронізація) ===== */
window.BudgetApp = {
  getData: () => data,
  replaceData: (next) => {
    data = {
      transactions: Array.isArray(next.transactions) ? next.transactions : [],
      settings: next.settings && typeof next.settings === 'object'
        ? { limit: Number.isFinite(next.settings.limit) ? next.settings.limit : null }
        : { limit: null },
      deleted: Array.isArray(next.deleted) ? next.deleted : [],
    };
    saveDataLocalOnly();
    renderBudget();
  },
  onLocalSave: (fn) => { syncSaveHook = fn; },
};
