/* Универсальное мини-приложение Permlive (VK Mini App).
   Данные — api/v1/app/<entity>/ на permlive.ru. Сущность (площадка,
   исполнитель или лейбл) выбирается на старте и хранится в
   localStorage; переопределяется параметром ?entity=<slug>, а при
   запуске из сообщества VK дефолт берётся из «Публик по умолчанию»
   (api/v1/app/by_group/).
   Вкладки: Афиша (слайдеры ближайших/прошедших), Таймлайн,
   Информация, Управление (CRUD концертов для менеджера сущности). */

const bridge = window.vkBridge;
try { bridge && bridge.send('VKWebAppInit'); } catch (e) {}
try { bridge && bridge.send('VKWebAppSetViewSettings', { status_bar_style: 'light', action_bar_color: '#ffffff' }); } catch (e) {}

// ?api=http://host:port/api/v1 — переопределение для локальной отладки.
const API = new URLSearchParams(location.search).get('api') || 'https://permlive.ru/api/v1';
// Деталка/офферы — легаси site API (как в vkminiapp_new), не v1.
const API_BASE = API.replace(/\/api\/v1\/?$/, '');
// stories.js (порт модуля сайта) читает origin API из window.API_BASE.
window.API_BASE = API_BASE;
const TICKET_CLICK_SOURCE = 'vkapp';
// Сущность приложения: ?entity=<slug> (или #entity= в дипломке ВК) >
// публика запуска (by_group) > localStorage. Дефолтной сущности нет —
// без любого из этих выборов показываем пикер.
// Ключ назван заново (zhivoe_entity): домен github.io общий со старым
// тёмноаллейским приложением, чтобы его сохранённый выбор не открывал
// витрину «сам».
const ENTITY_KEY = 'zhivoe_entity';
const _urlParams = new URLSearchParams(location.search);
// ВК-диплинки переносят хэш ссылки в iframe (vk.com/appXXXX#entity=slug),
// в вебе привычнее ?entity=. Роуты приложения начинаются с '#/' — их не
// трогаем, за слагом смотрим только в «параметрный» хэш и в search.
const _hashParams = new URLSearchParams(
  location.hash.startsWith('#') && !location.hash.startsWith('#/')
    ? location.hash.slice(1) : (location.hash.split('?')[1] || ''));
const _urlEntity = (_urlParams.get('entity') || _hashParams.get('entity')
  || _urlParams.get('e') || _hashParams.get('e') || '').trim();
if (_urlEntity) { try { localStorage.setItem(ENTITY_KEY, _urlEntity); } catch (e) {} }
let ENTITY_SLUG = _urlEntity || (localStorage.getItem(ENTITY_KEY) || '');
let ENTITY_CHOSEN = !!(_urlEntity || localStorage.getItem(ENTITY_KEY));
const VENUE_NAME = 'Афиша';
const TOKEN_KEY = 'dark_alley_token';
const USERNAME_KEY = 'dark_alley_username';
// Как на сайте и в vkminiapp_new: слайдер — не больше 10 карточек,
// остальные предстоящие уходят в таймлайн «Вся афиша».
const SLIDER_LIMIT = 10;
const THEME_KEY = 'dark_alley_theme';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

const state = {
  venue: null,
  upcoming: [],
  past: [],
  token: localStorage.getItem(TOKEN_KEY) || '',
  username: localStorage.getItem(USERNAME_KEY) || '',
  isManager: false,
  isAdmin: false,   // проверяется автоматически по VK-пользователю
  isSuperuser: false, // суперюзер сайта — может удалять прошедшие концерты
  // деталка (порт из vkminiapp_new)
  todayISO: toISO(new Date()),
  detailSlug: null,
  detailCache: {},
  prevView: 'afisha',
  prevScroll: 0,
  likedIds: {},
  hasAccount: false,
  vkUserId: null,
  vkParams: null,
  // навигация / таймлайн / тема
  timelineScope: 'upcoming',
  theme: localStorage.getItem(THEME_KEY) || 'light',
  nameMode: 'full', // режим названия — с сервера (name_mode сущности)
  stories: [],
};

/* ---------- helpers ---------- */

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* Фиды отдают описания с HTML-сущностями (&laquo;, &nbsp;, &mdash;).
   Декодируем их до esc, иначе на экране буквальные &laquo;. Сырые теги
   прячем от textarea, чтобы они не исчезли как разметка: их всё равно
   экранирует esc. */
function decodeEntities(s) {
  s = String(s == null ? '' : s);
  if (s.indexOf('&') === -1) return s;
  var L = '\u0000L\u0000', G = '\u0000G\u0000';
  s = s.replace(/</g, L).replace(/>/g, G);
  var ta = document.createElement('textarea');
  ta.innerHTML = s;
  s = ta.value;
  return s.split(L).join('<').split(G).join('>');
}

const MONTHS = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
const WD = ['Воскресенье','Понедельник','Вторник','Среда','Четверг','Пятница','Суббота'];
const WD_SHORT = ['вс','пн','вт','ср','чт','пт','сб'];

function parseISO(s) {
  const [y, m, d] = String(s || '').split('-').map(Number);
  return y ? new Date(y, m - 1, d) : null;
}
function toISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fmtDate(iso) {
  const d = parseISO(iso); if (!d) return '';
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
function fmtDayShort(iso) {
  const d = parseISO(iso); if (!d) return '';
  return `${d.getDate()} ${shortMonthRu(d)}`;
}
function fmtDateTime(iso, time) {
  const d = parseISO(iso); if (!d) return '';
  const t = time ? ` ${String(time).slice(0, 5)}` : '';
  return `${WD_SHORT[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}${t}`;
}
// Цена не указана: None/пусто или 0 при наличии билетной ссылки
// (легаси-ноль парсеров). Как price_unknown на сайте — «бесплатно»
// показываем только для явного 0 БЕЗ ссылки на билеты.
function appTicketLinks(c){
  const offers = [].concat(c && c.platform_prices || [], c && c.ticket_offers || [],
    c && c.platform_offers || []).filter(Boolean);
  return !!(c && (c.tickets || c.ticket_url)) || offers.some(o => o && o.url);
}
function isPriceUnknown(c) {
  const p = c && c.price;
  if (p !== null && p !== undefined && p !== '' && Number(p) > 0) return false;
  const offers = [].concat(c && c.platform_prices || [], c && c.ticket_offers || [],
    c && c.platform_offers || []).filter(Boolean);
  if (offers.some(o => o && Number(o.price) > 0)) return false;
  if (p === null || p === undefined || p === '') return true;
  if (c && (c.is_sold_out || c.is_cancelled)) return false;
  return appTicketLinks(c);
}
function isExplicitFree(c) {
  const p = c && c.price;
  return p !== null && p !== undefined && p !== '' && Number(p) === 0 && !isPriceUnknown(c);
}
function fmtPrice(c) {
  if (isExplicitFree(c)) return 'бесплатно';
  if (c.price) return `${c.price} ₽`;
  return '';
}
function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('pl-toast--show');
  setTimeout(() => el.classList.remove('pl-toast--show'), 2200);
}

/* ---------- индикатор загрузки «бегущие пилюли» ----------
   Порт static/js/pills-loader.js с сайта: капсулы бегут слева направо
   под хедером. Показывается с задержкой ~350мс, чтобы не мигать
   на быстрых ответах. */
const PillsLoader = (() => {
  const el = $('#pills-loader');
  let pending = 0, showTimer = null;
  let isActive = false, spawnTimer = null, bars = [];
  const COLORS = [
    'rgba(255, 182, 193, 0.95)','rgba(255, 160, 122, 0.95)','rgba(255, 218, 185, 0.95)',
    'rgba(255, 200, 124, 0.95)','rgba(173, 216, 230, 0.95)','rgba(230, 230, 250, 0.95)',
    'rgba(221, 160, 221, 0.95)','rgba(200, 230, 201, 0.95)',
  ];
  const color = () => COLORS[(Math.random() * COLORS.length) | 0];
  const rand = (a, b) => a + Math.random() * (b - a);
  const BAR_TOP = 3, BAR_H = 8, MAX_BARS = 5;

  function spawn() {
    if (!isActive || !el) return;
    bars = bars.filter(b => b.parentNode);
    if (bars.length >= MAX_BARS) { spawnTimer = setTimeout(spawn, 160); return; }
    const vw = el.clientWidth || window.innerWidth || 390;
    const w = window.innerWidth <= 768 ? 5 : 7;
    const speed = rand(130, 300);
    const bar = document.createElement('div');
    bar.style.cssText =
      'position:absolute;top:' + BAR_TOP + 'px;left:0;' +
      'width:' + w + 'px;height:' + BAR_H + 'px;' +
      'border-radius:' + (BAR_H / 2) + 'px;' +
      'background:' + color() + ';' +
      'opacity:0;box-shadow:0 1px 4px rgba(0,0,0,.12);' +
      'will-change:transform,opacity;';
    el.appendChild(bar);
    const travel = vw + w + 16;
    const dur = (travel / speed) * 1000;
    bar.style.transform = 'translateX(' + (-(w + 12)) + 'px)';
    void bar.offsetWidth;
    bar.style.transition = 'transform ' + dur.toFixed(0) + 'ms linear, opacity .45s ease';
    bar.style.transform = 'translateX(' + (vw + 12) + 'px)';
    bar.style.opacity = '0.95';
    bars.push(bar);
    if (Math.random() < 0.3) {
      setTimeout(() => { if (bar.parentNode) bar.style.opacity = '0'; }, dur * rand(0.4, 0.75));
    }
    setTimeout(() => {
      try { bar.remove(); } catch (e) {}
      const idx = bars.indexOf(bar); if (idx >= 0) bars.splice(idx, 1);
    }, dur + 500);
    spawnTimer = setTimeout(spawn, rand(120, 320));
  }

  function activate() {
    if (!el || isActive) return;
    isActive = true;
    el.innerHTML = ''; bars = [];
    el.style.display = 'block'; el.style.opacity = '1';
    spawn();
  }
  function deactivate() {
    isActive = false;
    if (spawnTimer) { clearTimeout(spawnTimer); spawnTimer = null; }
    if (!el) return;
    el.style.opacity = '0';
    setTimeout(() => {
      if (!isActive) { el.innerHTML = ''; bars = []; el.style.display = 'none'; }
    }, 300);
  }

  return {
    show() {
      pending++;
      if (pending === 1) showTimer = setTimeout(() => { showTimer = null; activate(); }, 350);
    },
    hide() {
      pending = Math.max(0, pending - 1);
      if (pending > 0) return;
      if (showTimer) { clearTimeout(showTimer); showTimer = null; }
      if (isActive) deactivate();
    },
  };
})();

const API_TIMEOUT = 15000;
async function api(path, opts = {}) {
  PillsLoader.show();
  const headers = { 'Accept': 'application/json' };
  if (opts.body) headers['Content-Type'] = 'application/json';
  if (state.token && !opts.noauth) headers['Authorization'] = 'Token ' + state.token;
  // Таймаут: API периодически подтормаживает, а лоадер не должен
  // висеть вечно — по истечении считаем запрос неудачным.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT);
  try {
    const resp = await fetch(API + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: ctrl.signal,
    });
    let data = null;
    try { data = await resp.json(); } catch (e) { /* пустой ответ */ }
    return { ok: resp.ok, status: resp.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: String(e) };
  } finally {
    clearTimeout(timer);
    PillsLoader.hide();
  }
}

/* ---------- тема оформления (светлая/тёмная) ---------- */

function applyTheme(t) {
  state.theme = t === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = state.theme;
  try { localStorage.setItem(THEME_KEY, state.theme); } catch (e) {}
  $$('[data-theme-set]').forEach(b =>
    b.classList.toggle('is-active', b.dataset.themeSet === state.theme));
}
// Тему меняет только менеджер/стафф — значение сохраняется на Place
// и действует для всех пользователей приложения.
async function setTheme(t) {
  applyTheme(t);
  if (!state.isManager) return;
  const resp = await api(`/app/${ENTITY_SLUG}/manage/entity/`, {
    method: 'PATCH', body: { miniapp_theme: t },
  });
  if (resp.ok) clearDataCache();
  if (resp.ok && resp.data) state.venue = resp.data;
  else toast('Не удалось сохранить тему');
}
$$('[data-theme-set]').forEach(b =>
  b.addEventListener('click', () => setTheme(b.dataset.themeSet)));

/* ---------- табы ---------- */

function showTab(name) {
  // Тап по таббару/меню из открытой деталки — выходим из неё.
  if (name !== 'detail' && state.detailSlug) {
    state.detailSlug = null;
    try { history.pushState({ tab: name }, '', location.pathname + location.search); } catch (e) {}
  }
  $$('.view').forEach(v => v.classList.remove('view--active'));
  const view = $('#view-' + name);
  if (view) view.classList.add('view--active');
  state.tab = name;
  $$('.pl-tabbar__btn').forEach(b => {
    const active = b.dataset.tab === name;
    b.classList.toggle('pl-tabbar__btn--active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  $$('#header-nav .pl-header-link').forEach(a => {
    a.classList.toggle('active', a.dataset.nav === name);
  });
  window.scrollTo(0, 0);
  if (name === 'afisha') initVenueMap();
  if (name === 'timeline') renderTimelineView();
  if (name === 'login') renderAdmin();
}

$$('.pl-tabbar__btn').forEach(b =>
  b.addEventListener('click', () => showTab(b.dataset.tab)));
$$('#header-nav .pl-header-link').forEach(a =>
  a.addEventListener('click', e => { e.preventDefault(); showTab(a.dataset.nav); }));

/* ---------- слайдеры ---------- */

function bindSliderArrows(root) {
  const row = root.querySelector('.horizontal-slider-row');
  const left = root.querySelector('.horizontal-slider-arrow.left');
  const right = root.querySelector('.horizontal-slider-arrow.right');
  if (!row) return;
  const sync = () => {
    const max = row.scrollWidth - row.clientWidth;
    if (left) left.classList.toggle('hidden', row.scrollLeft <= 4);
    if (right) right.classList.toggle('hidden', row.scrollLeft >= max - 4);
  };
  if (left) left.addEventListener('click', () => row.scrollBy({ left: -row.clientWidth * 0.8, behavior: 'smooth' }));
  if (right) right.addEventListener('click', () => row.scrollBy({ left: row.clientWidth * 0.8, behavior: 'smooth' }));
  row.addEventListener('scroll', sync, { passive: true });
  window.addEventListener('resize', sync);
  requestAnimationFrame(sync);
}

// Карточки — cardHTML из vkminiapp_new (порт, см. блок деталки ниже).
// opts: {mode:'upcoming'|'past'|'date'|'similar', rank, hasMore, total, badgeId, onSeeAll}
function renderSlider(rowId, events, opts = {}) {
  const row = $('#' + rowId);
  if (!row) return;
  const html = events.map(c => cardHTML(c, { mode: opts.mode || 'upcoming' })).join('')
    || '<p style="padding:12px;color:#999">Нет событий</p>';
  // innerHTML только при изменении — не пересоздаём <img> на каждый ре-рендер
  const marker = html + '|' + (opts.hasMore ? 'more' : '');
  if (row._plHtml !== marker) {
    row._plHtml = marker;
    row.innerHTML = html;
    try {
      const eagerN = window.innerWidth >= 768 ? 5 : 2;
      row.querySelectorAll('img.card-img').forEach((img, i) => {
        if (i < eagerN) { img.loading = 'eager'; img.setAttribute('fetchpriority', 'high'); }
      });
    } catch (e) {}
  }
  const oldSee = row.querySelector('.see-all-card');
  if (oldSee) oldSee.remove();
  if (opts.hasMore) {
    const more = document.createElement('a');
    more.className = 'concert-card see-all-card';
    more.style.background = 'linear-gradient(135deg,#e14425,#ff6b35)';
    more.href = '#';
    more.innerHTML = `<div class="see-all-wrapper"><div class="see-all-content"><div class="see-all-icon"><i class="fa-solid fa-arrow-right"></i></div><div class="see-all-text">Смотреть все ${opts.total}</div><div class="see-all-count">${opts.total} ${plural(opts.total, 'концерт', 'концерта', 'концертов')}</div></div></div>`;
    more.addEventListener('click', e => { e.preventDefault(); opts.onSeeAll && opts.onSeeAll(); });
    row.appendChild(more);
  }
  const badge = opts.badgeId ? document.getElementById(opts.badgeId) : null;
  if (badge) {
    if (opts.hasMore) {
      badge.textContent = `Всего ${opts.total}`;
      badge.style.display = 'inline-flex';
      badge.onclick = e => { e.preventDefault(); opts.onSeeAll && opts.onSeeAll(); };
    } else badge.style.display = 'none';
  }
  bindSliderArrows(row.closest('.horizontal-slider'));
}

function allEvents() { return [...state.upcoming, ...state.past]; }

/* ---------- афиша ---------- */

/* Кэш публичных данных на 2 минуты: афиша и карточка клуба не меняются
   каждую секунду, а API иногда подтормаживает. После любых изменений
   из админки кэш сбрасывается (clearDataCache). */
const DATA_CACHE_TTL = 120000;
async function apiCached(path) {
  const key = 'da_cache_' + path;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const o = JSON.parse(raw);
      if (o && Date.now() - o.ts < DATA_CACHE_TTL) return o.res;
    }
  } catch (e) {}
  const res = await api(path);
  try { localStorage.setItem(key, JSON.stringify({ ts: Date.now(), res })); } catch (e) {}
  return res;
}
function clearDataCache() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('da_cache_')) localStorage.removeItem(k);
    }
  } catch (e) {}
}

async function loadAfisha() {
  const [up, past] = await Promise.all([
    apiCached(`/app/${ENTITY_SLUG}/events/?scope=upcoming&limit=100`),
    apiCached(`/app/${ENTITY_SLUG}/events/?scope=past&limit=100`),
  ]);
  // Нормализуем в формат карточек vkminiapp_new (slug, main_image, offers…)
  state.upcoming = (up.ok ? (up.data.results || []) : []).map(normalizeApiConcertLight);
  state.past = (past.ok ? (past.data.results || []) : []).map(normalizeApiConcertLight);

  renderAfishaSliders();
  renderAfishaHero();
  const hasAny = state.upcoming.length || state.past.length;
  $('#afisha-empty').style.display = hasAny ? 'none' : '';
  $('#afisha-upcoming').style.display = state.upcoming.length ? '' : 'none';
  $('#afisha-past').style.display = state.past.length ? '' : 'none';

  renderMapNext();
  initVenueMap();
  // Если таймлайн уже открыт — перерисовать свежими данными.
  if (state.tab === 'timeline') renderTimelineView();
}

/* ---------- таймлайн (отдельная страница, как в vkminiapp) ---------- */

function openTimeline(scope) {
  state.timelineScope = scope === 'past' ? 'past' : 'upcoming';
  showTab('timeline');
}

function renderTimelineView() {
  const isPast = state.timelineScope === 'past';
  const events = isPast ? state.past : state.upcoming;
  $$('#tl-pills .tl-pill').forEach(b =>
    b.classList.toggle('is-active', b.dataset.tlScope === state.timelineScope));
  const empty = $('#timeline-empty');
  const box = $('#concert-container');
  if (!events.length) {
    box.innerHTML = '';
    if (empty) {
      empty.style.display = '';
      const t = $('#timeline-empty-text');
      if (t) t.textContent = isPast ? 'Прошедших концертов пока нет' : 'Предстоящих концертов пока нет';
    }
    return;
  }
  if (empty) empty.style.display = 'none';

  const todayISO = state.todayISO;
  const tmr = parseISO(todayISO); tmr.setDate(tmr.getDate() + 1);
  const tmrISO = toISO(tmr);
  const curYear = parseISO(todayISO).getFullYear();

  const groups = {};
  events.forEach(c => { (groups[c.date] = groups[c.date] || []).push(c); });
  // Прошедшие — от нового к старому (даты по убыванию).
  const dates = Object.keys(groups).sort();
  if (isPast) dates.reverse();

  box.innerHTML = dates.map(date => {
    const isToday = date === todayISO, isTomorrow = date === tmrISO;
    const d = parseISO(date);
    const label = isToday ? 'Сегодня'
      : isTomorrow ? 'Завтра'
      : `${WD_SHORT[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== curYear ? ' ' + d.getFullYear() : ''}`;
    const rows = groups[date]
      .slice()
      .sort((a, b) => {
        const d = String(a.time || '99:99').localeCompare(String(b.time || '99:99'));
        return isPast ? -d : d;
      })
      .map(c => {
        // Площадку не показываем — приложение и есть одна площадка.
        const meta = [c.tags?.[0]?.name, c.price ? `${c.price} руб.` : ''].filter(Boolean).join(' › ');
        return `<div class="schedule-event" data-slug="${esc(c.slug || '')}">
          <span class="schedule-time">${esc((c.time || '').slice(0, 5))}</span>
          <span class="schedule-title">${esc(c.title)}${c.is_cancelled ? ' <span class="venue-flag venue-flag--off">отменён</span>' : ''}</span>
          <span class="schedule-details">${esc(meta)}</span>
        </div>`;
      }).join('');
    return `<div class="schedule-day" data-date="${esc(date)}">
      <div class="schedule-day-title"><i class="fa-solid fa-calendar"></i> ${esc(label)}</div>
      <div class="schedule-day-events">${rows}</div>
    </div>`;
  }).join('');

  box.querySelectorAll('.schedule-event').forEach(row => {
    const slug = row.dataset.slug;
    if (!slug) return;
    const open = () => openDetail(slug);
    row.addEventListener('click', open);
    row.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
  });
}

$$('#tl-pills .tl-pill').forEach(b =>
  b.addEventListener('click', () => openTimeline(b.dataset.tlScope)));

function renderMapNext() {
  const wrap = $('#map-next');
  const list = $('#map-next-list');
  if (!wrap || !list) return;
  const next = state.upcoming.slice(0, 5);
  if (!next.length) { wrap.style.display = 'none'; return; }
  wrap.style.display = '';
  list.innerHTML = next.map(c => {
    const d = parseISO(c.date);
    const dd = d ? `<b>${d.getDate()}</b>${MONTHS[d.getMonth()].slice(0, 3)}` : '';
    const price = c.price ? `${c.price} руб.` : '';
    return `<div class="venue-map-next__row" data-slug="${esc(c.slug || '')}" role="button" tabindex="0">
      <div class="venue-map-next__date">${dd}</div>
      <div style="flex:1;min-width:0">
        <div class="venue-map-next__title">${esc(c.title)}</div>
        <div class="venue-map-next__meta">${esc([c.time ? String(c.time).slice(0,5) : '', price].filter(Boolean).join(' · '))}</div>
      </div>
      <i class="fas fa-chevron-right" style="color:#ccc"></i>
    </div>`;
  }).join('');
  list.querySelectorAll('.venue-map-next__row').forEach(row => {
    const slug = row.dataset.slug;
    if (!slug) return;
    const open = () => openDetail(slug);
    row.addEventListener('click', open);
    row.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
  });
}

/* ---------- площадка / карта / «о клубе» ---------- */

function vkLink(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^(club|public|event)\d+$/i.test(s)) return 'https://vk.com/' + s;
  return '';
}

function renderAbout() {
  const v = state.venue;
  const box = $('#venue-about');
  if (!box) return;
  if (!v) { box.innerHTML = '<div class="venue-empty"><i class="fas fa-circle-info"></i><p>Не удалось загрузить информацию.</p></div>'; return; }
  const avatar = v.avatar
    ? `<img class="venue-about__avatar" src="${esc(v.avatar)}" alt="${esc(v.name)}">`
    : `<div class="venue-about__avatar venue-about__avatar--empty"><i class="fas fa-music"></i></div>`;
  const vk = vkLink(v.link);
  box.innerHTML = `
    <div class="venue-about__head">${avatar}
      <div>
        <h1 class="venue-about__name">${esc(v.name)}</h1>
        <div class="venue-about__addr">${esc(v.address || '')}</div>
      </div>
    </div>
    <div class="venue-about__actions">
      ${v.phone ? `<a class="venue-about__btn venue-about__btn--phone" href="tel:${esc(v.phone.replace(/[^\d+]/g, ''))}"><i class="fas fa-phone"></i> Позвонить</a>` : ''}
      ${v.lat != null ? `<a class="venue-about__btn venue-about__btn--route" href="https://yandex.ru/maps/?rtext=~${v.lat},${v.lng}&rtt=auto" target="_blank" rel="noopener"><i class="fas fa-diamond-turn-right"></i> Маршрут</a>` : ''}
      ${vk ? `<a class="venue-about__btn venue-about__btn--vk" href="${esc(vk)}" target="_blank" rel="noopener"><i class="fab fa-vk"></i> ВКонтакте</a>` : ''}
    </div>
    ${v.description ? `<div class="venue-about__desc">${linkify(v.description)}</div>` : ''}`;
}

let mapInited = false;
function initVenueMap() {
  if (mapInited || !state.venue || state.venue.lat == null) return;
  mapInited = true;
  if (window.VenueMap) window.VenueMap.init(state.venue);
}

async function loadVenue() {
  const resp = await apiCached(`/app/${ENTITY_SLUG}/`);
  if (resp.ok && resp.data) {
    state.venue = resp.data;
    // Тема — серверная (miniapp_theme у place), единая для всех
    // пользователей; localStorage — только кэш для первой отрисовки.
    if (resp.data.miniapp_theme) applyTheme(resp.data.miniapp_theme);
    // Настройки витрины едины для всех — берём с сервера, не из localStorage.
    if (resp.data.name_mode) setNameMode(resp.data.name_mode, true);
    const clean = s => String(s || '').replace(/[«»"]/g, '').trim();
    document.title = `${clean(resp.data.name) || VENUE_NAME} — афиша — VK Mini App`;
    applyVenueTitle();
    // Логотип сущности в шапке (у place может не быть avatar — тогда
    // остаётся иконка-афиша из шапки).
    if (resp.data.avatar) {
      const logo = $('.pl-logo__img');
      if (logo) { logo.src = resp.data.avatar; logo.alt = resp.data.name || ''; }
    }
    // Карта имеет смысл только у площадки: у исполнителя/лейбла
    // координат нет — прячем блок целиком.
    const mapWrap = $('#afisha-map');
    if (mapWrap) mapWrap.style.display = (resp.data.type === 'place') ? '' : 'none';
    // Кнопка «Площадка» в админке — по типу сущности.
    const editBtn = $('#btn-edit-place');
    if (editBtn) {
      const typeLabels = { place: 'Площадка', band: 'Исполнитель', label: 'Лейбл' };
      const label = typeLabels[resp.data.type] || 'Сущность';
      const icon = editBtn.querySelector('i');
      editBtn.innerHTML = `${icon ? icon.outerHTML : '<i class="fas fa-place-of-worship"></i>'} ${label}`;
    }
  }
  renderAbout();
  initVenueMap();
  return resp;
}

/* Название в шапке: полное (name) или краткое (short_name). Настройка
   серверная (name_mode у сущности) — единая для всех посетителей;
   переключатель в панели менеджера сохраняет её, остальные только видят. */
function venueDisplayName() {
  const v = state.venue;
  if (!v) return VENUE_NAME;
  if (state.nameMode === 'short' && v.short_name) return v.short_name;
  return v.name || VENUE_NAME;
}
function applyVenueTitle() {
  const el = $('#header-venue-title');
  if (el) el.textContent = venueDisplayName();
}
function setNameMode(mode, fromServer) {
  state.nameMode = mode === 'short' ? 'short' : 'full';
  $$('[data-name-mode]').forEach(b =>
    b.classList.toggle('is-active', b.dataset.nameMode === state.nameMode));
  applyVenueTitle();
  if (fromServer || !state.isManager) return;
  api(`/app/${ENTITY_SLUG}/manage/entity/`, {
    method: 'PATCH', body: { name_mode: state.nameMode },
  }).then(resp => {
    if (resp.ok && resp.data) state.venue = resp.data;
    else toast('Не удалось сохранить режим названия');
  });
}
$$('[data-name-mode]').forEach(b =>
  b.addEventListener('click', () => setNameMode(b.dataset.nameMode)));

/* ---------- сторисы витрины ---------- */

/* Сторис витрины — как на сайте: тайлы-карточки с подписью поверх
   картинки и полноценный просмотрщик (assets/js/stories.js — порт
   сайта; тайминги, свайпы, коллажи и учёта просмотров — те же). */
async function loadStories() {
  const resp = await api(`/app/${ENTITY_SLUG}/stories/`);
  state.stories = (resp.ok && resp.data && resp.data.stories) || [];
  renderStoriesRow();
}
function storyTileMedia(st) {
  // Коллаж из нескольких картинок, как у сайта (до 4 + счётчик «+N»).
  const imgs = (st.images || []).filter(Boolean).slice(0, 4);
  if (imgs.length > 1) {
    return '<span class="feed-story__collage">' + imgs.map(u =>
      `<img src="${esc(u)}" alt="" class="feed-story__collage-img" loading="lazy" decoding="async">`).join('') +
      ((st.images || []).length > 4 ? `<span class="feed-story__collage-more">+${(st.images || []).length - 4}</span>` : '') +
      '</span>';
  }
  const cover = st.image || imgs[0] || '';
  return cover
    ? `<img src="${esc(cover)}" alt="" class="feed-story__img" loading="lazy" decoding="async">`
    : '';
}
function renderStoriesRow() {
  const mount = $('#stories-mount'), wrap = $('#stories-wrap');
  if (!mount || !wrap) return;
  const sts = state.stories || [];
  if (!sts.length) { wrap.style.display = 'none'; mount.innerHTML = ''; return; }
  wrap.style.display = '';
  mount.innerHTML =
    '<div class="horizontal-slider feed-stories" id="feed-stories-slider">' +
      '<div class="horizontal-slider-row feed-stories-row">' +
      sts.map((st, i) => `
        <a href="#/event/${encodeURIComponent(st.event_slug || '')}/" class="feed-story" data-story-index="${i}" data-story-key="${esc(st.story_key || '')}" style="--story-bg: ${esc(st.bg_color || '#f0f0f0')};">
          ${storyTileMedia(st)}
          <span class="feed-story__shade"></span>
          <span class="feed-story__badge feed-story__badge--${esc(st.badge_type || 'added')}"><i class="fa-solid ${esc(st.icon || 'fa-plus')}"></i></span>
          <span class="feed-story__text">${esc(st.title || st.badge_text || '')}</span>
        </a>`).join('') +
      '</div>' +
    '</div>' +
    // JSON для модуля-просмотрщика (тот же формат, что на сайте).
    '<script id="feed-stories-data" type="application/json">' +
      JSON.stringify(sts).replace(/<\//g, '<\\/') + '</scr' + 'ipt>';
  // Просмотрщик перечитывает JSON из DOM (event из feed-stories.js).
  document.dispatchEvent(new Event('permlive:page-loaded'));
}

/* Интеграция с сайтом: stories.js дёргает эти хуки.
   permTrackView — просмотр концерта (общий Concert.views_total);
   PL_STORIES_NAV — тап в центр сторис: концерты открываем внутри
   приложения, релизы — во внешнем браузере. */
window.PL_STORIES_APP = true;
window.PL_STORIES_NAV = function (st) {
  if (st && st.event_slug) openDetail(st.event_slug);
  else if (st && st.url) window.open(st.url, '_blank');
};
window.permTrackView = function (concertId) {
  try {
    const origin = API_BASE.replace(/\/api\/v1.*$/, '');
    const vk = (typeof window.PlViewerKey === 'function') ? window.PlViewerKey() : deviceId().replace(/-/g, '');
    fetch(origin + '/api/concert-view/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({ concert_id: concertId, viewer_key: vk })
    }).catch(() => {});
  } catch (e) { /* счётчик не критичен */ }
};

let bandSel = [];          // [{id,name}]; id=0 — новая группа (по имени)
let tagSel = [];           // [{id,name}] — только существующие теги из справочника

// Заведение: ввод части названия -> список заведений города, выбор — slug.
async function wirePlaceCombo(c) {
  const inp = $('#event-place'), list = $('#place-list');
  if (!inp) return;
  const cityEl = document.querySelector('#event-form [name="city"]');
  let items = [];
  const paint = () => {
    const q = (inp.value || '').trim().toLowerCase();
    const hits = q ? items.filter(p => (p.name || '').toLowerCase().includes(q)) : items;
    list.innerHTML = hits.map(p =>
      `<div class="cb-item" data-slug="${esc(p.slug)}" data-name="${esc(p.name)}">${esc(p.name)}</div>`
    ).join('') || `<div class="cb-empty">${items.length ? 'не найдено' : 'в этом городе нет заведений'}</div>`;
    list.classList.add('is-open');
  };
  const load = async () => {
    items = await ensurePlaces(cityEl ? cityEl.value : '');
    // редактируемый концерт: показать название площадки из её slug
    const keep = c && c.place_slug;
    if (keep && !inp.dataset.value) {
      const p = items.find(x => x.slug === keep);
      if (p) { inp.value = p.name; inp.dataset.value = keep; }
    }
    inp.dataset.ready = '1';
  };
  inp.addEventListener('focus', () => paint());
  inp.addEventListener('input', () => { inp.dataset.value = ''; paint(); });
  list.addEventListener('mousedown', e => {
    const it = e.target.closest('.cb-item');
    if (!it) return;
    e.preventDefault();
    inp.value = it.dataset.name;
    inp.dataset.value = it.dataset.slug;
    list.classList.remove('is-open');
  });
  inp.addEventListener('blur', () => setTimeout(() => list.classList.remove('is-open'), 120));
  if (cityEl) cityEl.addEventListener('change', () => {
    inp.dataset.value = ''; inp.value = '';   // город сменили — площадка неактуальна
    load();
  });
  load();
}

// Исполнители: поиск по ВСЕМУ каталогу групп (/manage/bands/) + чипсы
// выбранных + возможность ввести новую группу (band_names на сервере).
function wireBandCombo(c) {
  const inp = $('#event-band-input'), list = $('#band-list'), chips = $('#band-chips');
  if (!inp) return;
  const names = (c && c.band_names) || [];
  bandSel = ((c && c.band_ids) || []).map((id, i) => ({ id, name: names[i] || '' }))
    .filter(b => b.name);
  const render = () => {
    chips.innerHTML = bandSel.map((b, i) =>
      `<span class="chip">${esc(b.name)}${b.id === 0 ? ' <small>(новая)</small>' : ''}` +
      `<button type="button" data-chip="${i}" aria-label="Убрать">×</button></span>`).join('');
  };
  render();
  chips.addEventListener('click', e => {
    const btn = e.target.closest('[data-chip]');
    if (!btn) return;
    bandSel.splice(+btn.dataset.chip, 1);
    render();
  });
  const paint = async () => {
    const q = (inp.value || '').trim();
    if (!q) { list.classList.remove('is-open'); return; }
    const resp = await api(`/app/${ENTITY_SLUG}/manage/bands/?q=${encodeURIComponent(q)}`);
    const hits = (resp.ok && resp.data && resp.data.results) || [];
    const have = new Set(bandSel.map(b => b.id));
    list.innerHTML = hits.filter(h => !have.has(h.id)).map(h =>
      `<div class="cb-item" data-id="${h.id}" data-name="${esc(h.name)}">${esc(h.name)}</div>`
    ).join('') || `<div class="cb-empty">в каталоге не найдено — Enter добавит новую</div>`;
    list.classList.add('is-open');
  };
  let t = null;
  inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(paint, 250); });
  list.addEventListener('mousedown', e => {
    const it = e.target.closest('.cb-item');
    if (!it) return;
    e.preventDefault();
    bandSel.push({ id: +it.dataset.id, name: it.dataset.name });
    inp.value = ''; render(); list.classList.remove('is-open');
  });
  inp.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const name = (inp.value || '').trim();
    if (!name || bandSel.some(b => b.name.toLowerCase() === name.toLowerCase())) return;
    bandSel.push({ id: 0, name });
    inp.value = ''; render(); list.classList.remove('is-open');
  });
  inp.addEventListener('blur', () => setTimeout(() => list.classList.remove('is-open'), 120));
}

function wireTagCombo(c) {
  const inp = $('#event-tag-input'), list = $('#tag-list'), chips = $('#tag-chips');
  if (!inp) return;
  const names = (c && c.tag_names) || [];
  tagSel = ((c && c.tag_ids) || []).map((id, i) => ({ id, name: names[i] || '' }))
    .filter(t => t.name);
  const render = () => {
    chips.innerHTML = tagSel.map((t, i) =>
      `<span class="chip">${esc(t.name)}` +
      `<button type="button" data-chip="${i}" aria-label="Убрать">×</button></span>`).join('');
  };
  render();
  chips.addEventListener('click', e => {
    const btn = e.target.closest('[data-chip]');
    if (!btn) return;
    tagSel.splice(+btn.dataset.chip, 1);
    render();
  });
  // В списке только существующие теги: новые из мини-аппа не заводим —
  // в справочнике плодятся дубли («рок»/«Rock»/«РОК»). Enter ставит
  // подсвеченный (или первый) вариант, неизвестное имя не проходит.
  let items = [];
  const setActive = i => {
    items.forEach((el, k) => el.classList.toggle('is-active', k === i));
    if (items[i]) items[i].scrollIntoView({ block: 'nearest' });
  };
  const paint = async () => {
    const q = (inp.value || '').trim();
    const resp = await api(`/app/${ENTITY_SLUG}/manage/tags/?q=${encodeURIComponent(q)}`);
    const hits = (resp.ok && resp.data && resp.data.results) || [];
    const have = new Set(tagSel.map(t => t.id || t.name.toLowerCase()));
    items = hits.filter(h => !have.has(h.id) && !have.has(h.name.toLowerCase()))
      .map(h => {
        const el = document.createElement('div');
        el.className = 'cb-item';
        el.dataset.id = h.id;
        el.dataset.name = h.name;
        el.textContent = h.name;
        return el;
      });
    list.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'cb-empty';
      empty.textContent = q ? 'такого тега в справочнике нет — выберите из списка'
        : 'в справочнике пока нет тегов';
      list.appendChild(empty);
    } else {
      items.forEach(el => list.appendChild(el));
      setActive(0);
    }
    list.classList.add('is-open');
  };
  let t = null;
  inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(paint, 200); });
  // Пустой ввод = сразу список ходовых тегов, без обязательного запроса.
  inp.addEventListener('focus', () => { clearTimeout(t); paint(); });
  list.addEventListener('mousedown', e => {
    const it = e.target.closest('.cb-item');
    if (!it) return;
    e.preventDefault();
    tagSel.push({ id: +it.dataset.id, name: it.dataset.name });
    inp.value = ''; items = []; render(); list.classList.remove('is-open');
  });
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      const cur = items.findIndex(el => el.classList.contains('is-active'));
      const next = e.key === 'ArrowDown'
        ? Math.min(cur + 1, items.length - 1) : Math.max(cur - 1, 0);
      setActive(next);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!list.classList.contains('is-open')) return;
    const pick = list.querySelector('.cb-item.is-active') || items[0];
    if (!pick) { toast('Такого тега нет — выберите из списка'); return; }
    tagSel.push({ id: +pick.dataset.id, name: pick.dataset.name });
    inp.value = ''; items = []; render(); list.classList.remove('is-open');
  });
  inp.addEventListener('blur', () => setTimeout(() => list.classList.remove('is-open'), 120));
}

/* ---------- админка ---------- */

function adminToken() { return state.token; }

async function checkManager() {
  if (!state.token) { state.isManager = false; updateHeaderAuth(); return false; }
  const resp = await api(`/app/${ENTITY_SLUG}/manage/events/`);
  state.isManager = resp.ok;
  // Ник не стираем при 403: сайт-логин валиден, просто нет прав на
  // управление — в шапке пусть остаётся имя. Чистим только при 401
  // (протухший/невалидный токен).
  if (resp.status === 401) {
    state.username = '';
    state.token = '';
    localStorage.removeItem(USERNAME_KEY);
    localStorage.removeItem(TOKEN_KEY);
  }
  updateHeaderAuth();
  return state.isManager;
}

/* Шапка: ссылку на управление показываем ТОЛЬКО админам витрины
   (владелец сервиса или назначенные в vk_admins этой витрины).
   Проверка — автоматическая, по VK-пользователю (sign launch-params),
   без формы входа. */
function updateHeaderAuth() {
  const link = $('#header-login-link');
  const tabBtn = $('#tabbar-login-btn');
  const isAdmin = !!state.isAdmin;
  if (link) link.style.display = isAdmin ? '' : 'none';
  if (tabBtn) tabBtn.style.display = isAdmin ? '' : 'none';
  if (!isAdmin) return;
  const name = state.username || 'Админ';
  const span = link && link.querySelector('span');
  const icon = link && link.querySelector('i');
  if (span) span.textContent = name;
  if (icon) icon.className = 'fa-solid fa-user';
  if (link) link.title = 'Управление витриной';
  if (tabBtn) {
    const tspan = tabBtn.querySelector('span');
    const ticon = tabBtn.querySelector('i');
    if (tspan) tspan.textContent = name;
    if (ticon) ticon.className = 'fa-solid fa-user';
  }
}

let _vkCheck = null;
/* Проверка «я админ?» по текущему VK-пользователю (vk_user_id из
   launch-параметров): сервер сравнивает его с админами витрины
   (суперюзер/staff сайта по привязанному VK, vk_admins, владелец) и
   сразу выдаёт токен. Никакого входа/OAuth/кнопок нет. */
function vkCheckAdmin() {
  if (state.isAdmin && state.token) return Promise.resolve(true);
  if (_vkCheck) return _vkCheck;
  _vkCheck = (async () => {
    try {
      if (!state.vkUserId && !(state.vkParams && state.vkParams.vk_user_id)) return false;
      // noauth: протухший токен из localStorage не должен ломать проверку.
      const resp = await api(`/app/${ENTITY_SLUG}/whoami/`, {
        method: 'POST', noauth: true,
        body: { vk_user_id: state.vkUserId || state.vkParams?.vk_user_id,
                vk_params: state.vkParams || {} },
      });
      if (resp.ok && resp.data && resp.data.is_admin && resp.data.token) {
        state.isAdmin = true;
        state.isSuperuser = !!resp.data.is_superuser;
        state.isManager = true;
        state.token = resp.data.token;
        state.username = resp.data.username || 'Админ';
        try {
          localStorage.setItem(TOKEN_KEY, state.token);
          localStorage.setItem(USERNAME_KEY, state.username);
        } catch (e) {}
      } else {
        state.isAdmin = false;
        state.isSuperuser = false;
        state.isManager = false;
      }
      updateHeaderAuth();
      if (state.tab === 'login') {
        showAdminState();
        if (state.isAdmin) { syncShortNameField(); loadAdminEvents(); }
      }
      return state.isAdmin;
    } catch (e) {
      return false;
    } finally {
      _vkCheck = null;
    }
  })();
  return _vkCheck;
}

function showAdminState() {
  const panel = $('#admin-panel'), denied = $('#admin-denied');
  const login = $('#admin-login');
  if (login) login.style.display = 'none';
  const isAdmin = !!(state.isAdmin && state.token);
  if (panel) panel.style.display = isAdmin ? '' : 'none';
  if (denied) denied.style.display = isAdmin ? 'none' : '';
}

async function renderAdmin() {
  await vkCheckAdmin();
  showAdminState();
  if (state.isAdmin) { syncShortNameField(); loadAdminEvents(); }
}
/* Исполнителям/лейблам краткое название даёт сам менеджер (у площадки
   своё поле в карточке). Сохраняется на сущности — для всех посетителей. */
function syncShortNameField() {
  const wrap = $('#short-name-wrap'), inp = $('#input-short-name');
  if (!wrap || !inp) return;
  const isPlace = entityType() === 'place';
  wrap.style.display = isPlace ? 'none' : '';
  if (!isPlace) inp.value = (state.venue && state.venue.short_name) || '';
}
$('#input-short-name')?.addEventListener('change', async () => {
  const v = $('#input-short-name').value.trim();
  const resp = await api(`/app/${ENTITY_SLUG}/manage/entity/`, {
    method: 'PATCH', body: { short_name: v },
  });
  if (resp.ok && resp.data) {
    state.venue = resp.data; applyVenueTitle();
    toast('Краткое название сохранено');
  } else toast('Не удалось сохранить название');
});

function entityType(){ return (state.venue && state.venue.type) || 'place'; }

function fmtAdminMeta(c) {
  const parts = [fmtDayShort(c.date), c.time ? String(c.time).slice(0, 5) : '', fmtPrice(c)];
  // У band/label-витрин город не выводится из площадки — показываем явно.
  if (entityType() !== 'place' && c.city_name) parts.push(c.city_name);
  return parts.filter(Boolean).join(' · ');
}

/* Список концертов в админке: infinite scroll по 15 штук,
   название кликабельно — открывает публичную деталку. */
const ADMIN_CHUNK = 15;
let adminEventsAll = [];
let adminShown = 0;
let adminScrollBound = false;

function adminEventRowHTML(c) {
  const slug = c.slug || '';
  const isPast = c.date && c.date < state.todayISO;
  // Прошедшие: редактировать нельзя, удалять — только суперюзеру.
  // Предстоящие — как раньше: правка и удаление админу витрины.
  const canEdit = !isPast;
  const canDelete = !isPast || !!state.isSuperuser;
  const hasBtns = canEdit || canDelete;
  // Неопубликованные публичная деталка не отдаёт — клик ведёт в форму.
  const unpublished = c.is_published === false;
  const openable = slug && !unpublished;
  return `
    <div class="venue-admin-event${openable ? ' venue-admin-event--link' : unpublished ? ' venue-admin-event--draft' : ''}" data-id="${c.id}"${slug ? ` data-slug="${esc(slug)}"` : ''}${unpublished ? ' data-unpublished="1"' : ''}${openable ? ' tabindex="0" role="link"' : ''}>
      ${c.image ? `<img class="venue-admin-event__thumb" src="${esc(c.image)}" alt="">` : '<div class="venue-admin-event__thumb"><i class="fas fa-music"></i></div>'}
      <div class="venue-admin-event__info">
        <p class="venue-admin-event__title">${esc(c.title)}</p>
        <div class="venue-admin-event__meta">${esc(fmtAdminMeta(c))}</div>
        <div class="venue-admin-event__flags">
          ${c.is_published ? '' : '<span class="venue-flag venue-flag--off">Не опубликовано</span>'}
          ${c.is_cancelled ? '<span class="venue-flag venue-flag--off">Отменён</span>' : ''}
        </div>
      </div>
      ${hasBtns ? `<div class="venue-admin-event__btns">
        ${canEdit ? `<button type="button" class="venue-icon-btn" data-edit="${c.id}" aria-label="Редактировать"><i class="fas fa-pen"></i></button>` : ''}
        ${canDelete ? `<button type="button" class="venue-icon-btn venue-icon-btn--danger" data-del="${c.id}" aria-label="Удалить"><i class="fas fa-trash"></i></button>` : ''}
      </div>` : ''}
    </div>`;
}

function bindAdminRows(box) {
  box.querySelectorAll('.venue-admin-event--link, .venue-admin-event--draft').forEach(row => {
    if (row.dataset.bound) return;
    row.dataset.bound = '1';
    const open = e => {
      // Клики по кнопкам строки (редактировать/удалить) не открывают деталку.
      if (e && e.target && e.target.closest && e.target.closest('.venue-admin-event__btns')) return;
      // Неопубликованный — публичной страницы нет, открываем форму
      // (там же галочка «Опубликовано»).
      if (row.dataset.unpublished) { openEventForm(Number(row.dataset.id)); return; }
      if (row.dataset.slug) openDetail(row.dataset.slug);
    };
    row.addEventListener('click', open);
    row.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
  });
  box.querySelectorAll('[data-edit]').forEach(b =>
    b.addEventListener('click', () => openEventForm(Number(b.dataset.edit))));
  box.querySelectorAll('[data-del]').forEach(b =>
    b.addEventListener('click', () => deleteEvent(Number(b.dataset.del))));
}

function renderAdminChunk() {
  const box = $('#admin-events');
  const slice = adminEventsAll.slice(adminShown, adminShown + ADMIN_CHUNK);
  if (!slice.length) return;
  adminShown += slice.length;
  box.insertAdjacentHTML('beforeend', slice.map(adminEventRowHTML).join(''));
  bindAdminRows(box);
}

function onAdminScroll() {
  if (state.tab !== 'login' || adminShown >= adminEventsAll.length) return;
  const panel = $('#admin-panel');
  if (!panel || panel.style.display === 'none') return;
  if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 600) {
    renderAdminChunk();
  }
}

async function loadAdminEvents() {
  const box = $('#admin-events');
  const resp = await api(`/app/${ENTITY_SLUG}/manage/events/`);
  if (!resp.ok) { box.innerHTML = '<div class="venue-empty"><p>Не удалось загрузить список.</p></div>'; return; }
  if (resp.data && typeof resp.data.is_superuser === 'boolean') {
    state.isSuperuser = resp.data.is_superuser;
  }
  const events = resp.data.results || [];
  formEvents = events;
  adminEventsAll = events;
  adminShown = 0;
  box.innerHTML = '';
  if (!events.length) {
    box.innerHTML = '<div class="venue-empty"><i class="fas fa-calendar-plus"></i><p>Концертов пока нет — добавьте первый.</p></div>';
    return;
  }
  renderAdminChunk();
  if (!adminScrollBound) {
    adminScrollBound = true;
    window.addEventListener('scroll', onAdminScroll, { passive: true });
  }
}

/* --- удаление --- */

async function deleteEvent(id) {
  if (!confirm('Удалить концерт? Действие необратимо.')) return;
  const resp = await api(`/app/${ENTITY_SLUG}/manage/events/${id}/`, { method: 'DELETE' });
  if (resp.ok) {
    toast(resp.data?.unpublished ? 'Скрыт с публикации' : 'Концерт удалён');
    clearDataCache();
    await Promise.all([loadAdminEvents(), loadAfisha(), loadVenue(), loadStories()]);
  } else if (resp.data && resp.data.error === 'past_delete_forbidden') {
    toast('Прошедшие концерты может удалять только суперюзер');
  } else {
    toast('Ошибка удаления');
  }
}

/* --- форма концерта --- */

let formEvents = [];
let citiesCache = null;

// Справочник городов — общий /api/cities/ сайта (slug+name), кешируем.
async function ensureCities() {
  if (citiesCache) return citiesCache;
  citiesCache = [];
  try {
    const resp = await fetch(API_BASE + '/api/cities/');
    const data = resp.ok ? await resp.json() : {};
    citiesCache = (data.cities || []).map(c => ({
      slug: c.slug, name: c.full_name || c.name || c.slug,
    }));
  } catch (e) { /* без городов форма просто не покажет селект */ }
  return citiesCache;
}

// Площадки по городу — селект «Заведение» в форме band/label.
// В городе бывает больше 200 заведений (Москва — 1700+), а API отдаёт
// максимум 200 за страницу — догружаем все страницы по has_more.
const placesByCity = {};
async function ensurePlaces(citySlug) {
  if (!citySlug) return [];
  if (placesByCity[citySlug]) return placesByCity[citySlug];
  let list = [];
  try {
    let offset = 0;
    for (let page = 0; page < 50; page++) {
      const r = await fetch(API_BASE + '/api/v1/places?city=' +
        encodeURIComponent(citySlug) + '&limit=200&offset=' + offset);
      if (!r.ok) break;
      const data = await r.json();
      const chunk = data.results || [];
      list = list.concat(chunk);
      if (!data.has_more || !chunk.length) break;
      offset += chunk.length;
    }
  } catch (e) { /* без заведений селект останется пустым */ }
  placesByCity[citySlug] = list;
  return list;
}

// Автозаполнение из источника: бэкенд (homepage/vk_source.py) тянет пост
// или встречу VK, как только менеджер ввёл ссылку (debounce + загрузка
// pills). Пустые поля заполняем, заполненные не трогаем; описание
// доезжает с VK-разметкой [club1|..] — сайт отрендерит её сам.
let _parseTimer = null, _parseLast = '', _parsedVals = {};
function normalizePlaceName(v) {
  return String(v || '').toLowerCase().replace(/ё/g, 'е')
    .replace(/[«»"'`]/g, '').replace(/\s+/g, ' ').trim();
}
async function applyParsedPlace(d) {
  const inp = $('#event-place');
  if (!inp || !d || !d.place_name) return true;
  const cityEl = document.querySelector('#event-form [name="city"]');
  const items = await ensurePlaces(cityEl ? cityEl.value : '');
  const want = normalizePlaceName(d.place_name);
  if (!want) return true;
  const hit = items.find(p => normalizePlaceName(p.name) === want)
    || items.find(p => normalizePlaceName(p.short_name) === want)
    || items.find(p => {
      const n = normalizePlaceName(p.name);
      return n && (n.includes(want) || want.includes(n));
    });
  if (hit) {
    inp.value = hit.name;
    inp.dataset.value = hit.slug;
    inp.dataset.ready = '1';
    return true;
  }
  return false;
}
function fillParsedSource(d) {
  const set = (name, val) => {
    if (val === null || val === undefined || val === '') return;
    const el = document.querySelector(`#event-form [name="${name}"]`);
    if (!el) return;
    // Заполняем пустое; вставили ДРУГУЮ ссылку — перезаполняем и то,
    // что подставил предыдущий парсинг (ручные правки остаются как есть).
    if (!el.value || (name in _parsedVals && el.value === _parsedVals[name])) {
      el.value = val;
      _parsedVals[name] = val;
    }
  };
  set('title', d.title);
  set('date', d.date);
  set('time', d.time);
  set('price', d.price);
  set('price_max', d.price_max);
  set('description', d.description);
  set('image', d.image);
  set('tickets', d.tickets);
  // Город и заведение из адреса встречи VK: город меняем только если он
  // есть в селекте; заведение подбираем по справочнику площадок (если
  // точного совпадения нет — подскажем выбрать вручную).
  if (d.city) {
    const cityEl = document.querySelector('#event-form [name="city"]');
    if (cityEl && Array.from(cityEl.options).some(o => o.value === d.city)
        && (!cityEl.value || (('city' in _parsedVals) && cityEl.value === _parsedVals.city))) {
      cityEl.value = d.city;
      _parsedVals.city = d.city;
      cityEl.dispatchEvent(new Event('change'));
    }
  }
  if (d.place_name && entityType() !== 'place') {
    applyParsedPlace(d).then(ok => {
      if (ok) return;
      const note = $('#parse-note');
      if (note && note.style.display !== 'none') {
        note.textContent += ` Площадка «${d.place_name}» не найдена в справочнике — выберите вручную.`;
      }
    }).catch(() => {});
  }
}
function autoParseSource(url) {
  const input = $('#event-form [name="source_url"]');
  const note = $('#parse-note');
  if (!input || input.value.trim() !== url) return;
  PillsLoader.show();
  api(`/app/${ENTITY_SLUG}/manage/parse/`, { method: 'POST', body: { url } })
    .then(resp => {
      PillsLoader.hide();
      if (!input.isConnected || input.value.trim() !== url) return;
      if (note) {
        note.style.display = '';
        note.textContent = resp.ok ? 'Подставлено из источника — проверьте поля.'
          : ((resp.data && (resp.data.detail || resp.data.error))
            || 'Не удалось разобрать ссылку — заполните поля сами.');
      }
      if (!resp.ok) { _parseLast = ''; return; }
      fillParsedSource(resp.data || {});
    })
    .catch(() => { PillsLoader.hide(); _parseLast = ''; });
}
function wireSourceAutoParse() {
  const input = $('#event-form [name="source_url"]');
  if (!input) return;
  _parseLast = '';
  _parsedVals = {};
  input.addEventListener('input', () => {
    clearTimeout(_parseTimer);
    const url = input.value.trim();
    if (!url || url === _parseLast) return;
    _parseTimer = setTimeout(() => {
      _parseLast = url;
      autoParseSource(url);
    }, 600);
  });
}

// Форма концерта — отдельная страница (#view-eventform), как просили.
async function openEventForm(id) {
  const c = id ? formEvents.find(e => e.id === id) : null;
  const vtype = entityType();
  // У band/label концерты могут быть в разных городах — даём выбор.
  // У place город подставляется из площадки, поле не нужно.
  let cityField = '';
  if (vtype !== 'place') {
    const cities = await ensureCities();
    // Новый концерт группы/лейбла — город по умолчанию из карточки сущности.
    const cur = (c && c.city_slug) || (!c && state.venue && state.venue.city_slug) || '';
    const opts = cities.map(ct =>
      `<option value="${esc(ct.slug)}" ${ct.slug === cur ? 'selected' : ''}>${esc(ct.name)}</option>`
    ).join('');
    cityField = `<label>Город<select name="city"><option value="">— не указан —</option>${opts}</select></label>`;
  }
  // Заведение — только для band/label: у place-витрины оно уже известно
  // из сущности. Список подгружается по выбранному городу.
  let placeField = '';
  if (vtype !== 'place') {
    placeField = '<label class="cb">Заведение' +
      '<input type="text" name="place" id="event-place" class="cb-input" ' +
      'placeholder="Начните вводить название" autocomplete="off">' +
      '<div class="cb-list" id="place-list"></div></label>';
  }
  // Концерт лейбла виден в афише, только если у него есть исполнитель
  // из лейбла — даём выбрать группы (state.venue.bands из info-payload).
  const bandField = `<fieldset class="venue-form-fieldset"><legend>Исполнители</legend>
    <div class="cb"><input type="text" id="event-band-input" class="cb-input"
      placeholder="Начните вводить название — можно добавить новую группу" autocomplete="off">
      <div class="cb-list" id="band-list"></div></div>
    <div class="chips" id="band-chips"></div>
    <p class="venue-hint">Выберите группу из списка или введите новое название — оно создастся при сохранении.</p>
  </fieldset>`;
  const tagField = `<fieldset class="venue-form-fieldset"><legend>Теги</legend>
    <div class="cb"><input type="text" id="event-tag-input" class="cb-input"
      placeholder="Начните вводить тег или откройте список" autocomplete="off">
      <div class="cb-list" id="tag-list"></div></div>
    <div class="chips" id="tag-chips"></div>
    <p class="venue-hint">Только существующие жанры/теги из списка: новые создаёт редактор на сайте, иначе справочник тонет в дублях.</p>
  </fieldset>`;
  $('#event-form-page').innerHTML = `
    <h2 class="section-title"><span>${c ? 'Редактировать концерт' : 'Новый концерт'}</span></h2>
    <form id="event-form" class="venue-form">
      <label>Источник VK: ссылка или имя страницы<input type="text" name="source_url" placeholder="https://vk.com/wall-29932250_1524, vk.ru/club123 или scarred_essence" autocomplete="off" inputmode="url"></label>
      <p class="venue-hint" id="parse-note" style="display:none"></p>
      <label>Название<input type="text" name="title" required maxlength="100" value="${esc(c?.title || '')}"></label>
      <div class="venue-form-row">
        <label>Дата<input type="date" name="date" required value="${esc(c?.date || '')}"></label>
        <label>Время<input type="time" name="time" value="${esc((c?.time || '').slice(0, 5))}"></label>
      </div>
      <div class="venue-form-row">
        <label>Цена, ₽<input type="number" name="price" min="0" max="65535" value="${c?.price ?? ''}"></label>
        <label>Цена до, ₽<input type="number" name="price_max" min="0" max="65535" value="${c?.price_max ?? ''}"></label>
      </div>
      ${cityField}
      ${placeField}
      ${bandField}
      ${tagField}
      <label>Описание<textarea name="description">${esc(c?.description || '')}</textarea></label>
      <label>Картинка (URL)<input type="text" name="image" value="${esc(c?.image_raw || '')}" placeholder="https://…"></label>
      <label>Ссылка на билеты<input type="text" name="tickets" value="${esc(c?.tickets_raw || '')}" placeholder="https://…"></label>
      <label class="venue-form-check"><input type="checkbox" name="is_published" ${!c || c.is_published ? 'checked' : ''}> Опубликовано</label>
      <label class="venue-form-check"><input type="checkbox" name="is_cancelled" ${c?.is_cancelled ? 'checked' : ''}> Отменён</label>
      <p class="venue-form-error" id="event-form-error" style="display:none"></p>
      <button type="submit" class="pl-btn">${c ? 'Сохранить' : 'Создать'}</button>
    </form>`;
  showTab('eventform');
  $('#event-form').addEventListener('submit', ev => submitEventForm(ev, c?.id || null));
  wireSourceAutoParse();
  if (vtype !== 'place') wirePlaceCombo(c);
  wireBandCombo(c);
  wireTagCombo(c);
}

async function submitEventForm(ev, id) {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const body = {
    title: f.get('title'),
    date: f.get('date'),
    time: f.get('time'),
    price: f.get('price') === '' ? null : Number(f.get('price')),
    price_max: f.get('price_max') === '' ? null : Number(f.get('price_max')),
    description: f.get('description'),
    image: f.get('image'),
    tickets: f.get('tickets'),
    is_published: f.get('is_published') === 'on',
    is_cancelled: f.get('is_cancelled') === 'on',
  };
  const vtype = entityType();
  if (vtype !== 'place') {
    body.city = f.get('city') || '';
    // Площадку шлём, только когда список заведений успел загрузиться:
    // иначе несработавший комбобокс сбросил бы привязку у редактируемого.
    const sel = $('#event-place');
    if (sel && sel.dataset.ready) body.place = sel.dataset.value || '';
  }
  body.band_ids = bandSel.filter(b => b.id > 0).map(b => b.id);
  body.band_names = bandSel.filter(b => b.id === 0).map(b => b.name);
  body.tag_ids = tagSel.filter(t => t.id > 0).map(t => t.id);
  const resp = await api(
    `/app/${ENTITY_SLUG}/manage/events/${id ? id + '/' : ''}`,
    { method: id ? 'PATCH' : 'POST', body });
  const errEl = $('#event-form-error');
  if (!resp.ok) {
    const fields = resp.data?.fields || {};
    errEl.textContent = Object.values(fields).join(' ') || 'Ошибка сохранения';
    errEl.style.display = '';
    return;
  }
  showTab('login');
  toast(id ? 'Сохранено' : 'Концерт создан');
  clearDataCache();
  await Promise.all([loadAdminEvents(), loadAfisha(), loadVenue(), loadStories()]);
}

/* --- форма площадки --- */

function openPlaceForm() {
  const v = state.venue || {};
  const type = v.type || 'place';
  // Поля зависят от типа сущности: у площадки — адрес/координаты,
  // у исполнителя и лейбла — только описание и ссылки.
  const isPlace = type === 'place';
  const isLabel = type === 'label';
  const fields = isPlace ? `
      <label>Краткое название (для шапки)<input type="text" name="short_name" maxlength="30" value="${esc(v.short_name || '')}"></label>
      <label>Адрес<input type="text" name="address" value="${esc(v.address || '')}"></label>
      <label>Телефон<input type="text" name="phone" value="${esc(v.phone || '')}"></label>
      <label>Ссылка (VK/сайт)<input type="text" name="link" value="${esc(v.link || '')}"></label>
      <label>Аватар (URL)<input type="text" name="avatar" value="${esc(v.avatar || '')}"></label>
      <label>Координаты<input type="text" name="coordinates" value="${esc(v.lat != null ? v.lat + ', ' + v.lng : '')}" placeholder="58.011485, 56.181168"></label>
      <label>Описание<textarea name="description">${esc(v.description || '')}</textarea></label>`
    : isLabel ? `
      <label>Ссылка на сообщество VK<input type="text" name="link" value="${esc(v.link || '')}" placeholder="club123456 или vk.com/…"></label>
      <label>Описание<textarea name="description">${esc(v.description || '')}</textarea></label>`
    : `
      <label>Ссылка (VK/сайт)<input type="text" name="link" value="${esc(v.link || '')}"></label>
      <label>Аватар (URL)<input type="text" name="avatar" value="${esc(v.avatar || '')}"></label>
      <label>Описание<textarea name="description">${esc(v.description || '')}</textarea></label>`;
  const overlay = $('#place-form-overlay'), sheet = $('#place-form-sheet');
  $('#place-form-content').innerHTML = `
    <h3 class="venue-sheet-title">Информация</h3>
    <form id="place-form" class="venue-form">
      <label>Название<input type="text" name="name_display" value="${esc(v.name || '')}" disabled></label>
      ${fields}
      <p class="venue-form-error" id="place-form-error" style="display:none"></p>
      <button type="submit" class="pl-btn">Сохранить</button>
    </form>`;
  overlay.classList.add('sheet-overlay--show');
  sheet.classList.add('sheet--open');
  $('#place-form').addEventListener('submit', submitPlaceForm);
}

async function submitPlaceForm(ev) {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const type = (state.venue && state.venue.type) || 'place';
  const body = type === 'place' ? {
    address: f.get('address'),
    phone: f.get('phone'),
    link: f.get('link'),
    avatar: f.get('avatar'),
    short_name: f.get('short_name'),
    coordinates: f.get('coordinates'),
    description: f.get('description'),
  } : type === 'label' ? {
    link: f.get('link'),
    description: f.get('description'),
  } : {
    link: f.get('link'),
    avatar: f.get('avatar'),
    description: f.get('description'),
  };
  const resp = await api(`/app/${ENTITY_SLUG}/manage/entity/`, { method: 'PATCH', body });
  const errEl = $('#place-form-error');
  if (!resp.ok) {
    const fields = resp.data?.fields || {};
    errEl.textContent = Object.values(fields).join(' ') || 'Ошибка сохранения';
    errEl.style.display = '';
    return;
  }
  if (resp.data) { state.venue = resp.data; applyVenueTitle(); }
  clearDataCache();
  closeFormSheets();
  mapInited = false;
  toast('Сохранено');
  renderAbout();
}

function closeFormSheets() {
  $('#place-form-overlay')?.classList.remove('sheet-overlay--show');
  $('#place-form-sheet')?.classList.remove('sheet--open');
}
$$('[data-close-form]').forEach(b => b.addEventListener('click', closeFormSheets));
$('#place-form-overlay')?.addEventListener('click', closeFormSheets);
$('#btn-eventform-back')?.addEventListener('click', () => showTab('login'));

$('#btn-add-event')?.addEventListener('click', async () => {
  const resp = await api(`/app/${ENTITY_SLUG}/manage/events/`);
  formEvents = resp.ok ? (resp.data.results || []) : [];
  openEventForm(null);
});
$('#btn-edit-place')?.addEventListener('click', openPlaceForm);

async function adminLogout() {
  if (state.token) {
    try { await api('/auth/logout', { method: 'POST' }); } catch (e) {}
  }
  state.token = '';
  state.username = '';
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USERNAME_KEY);
  state.isManager = false;
  updateHeaderAuth();
  renderAdmin();
}
$('#btn-admin-logout')?.addEventListener('click', adminLogout);
$('#btn-admin-logout2')?.addEventListener('click', adminLogout);

/* Вход в управление — только через ВКонтакте: имени/пароля не просим.
   Права назначает админ витрины (vk_admins в админке permlive): сервер
   проверяет vk_token из VK Bridge через users.get (подделать нельзя) и
   сверяет id с vk_admins. Снаружи ВК — OAuth через сайт: возврат на
   приложение с ?oauth_code= (см. consumeOauthCode). */
const DEVICE_KEY = 'zhivoe_device_id';
const OAUTH_TRIED_KEY = 'pl_oauth_tried';
function deviceId() {
  let d = '';
  try { d = localStorage.getItem(DEVICE_KEY) || ''; } catch (e) {}
  if (!d) {
    d = (crypto.randomUUID ? crypto.randomUUID()
      : Date.now() + '-' + Math.random().toString(36).slice(2));
    try { localStorage.setItem(DEVICE_KEY, d); } catch (e) {}
  }
  return d;
}

async function vkAuthToken() {
  if (!bridge) return '';
  let apiId = Number(_urlParams.get('vk_app_id')) || 0;
  if (!apiId && state.vkParams && state.vkParams.vk_app_id) apiId = Number(state.vkParams.vk_app_id);
  if (!apiId) {
    try {
      const lp = await bridge.send('VKWebAppGetLaunchParams');
      apiId = Number(lp && lp.vk_app_id) || 0;
    } catch (e) {}
  }
  if (!apiId) return '';
  try {
    // Параметр события VK Bridge — именно app_id (apiId он игнорирует,
    // и токен не выдаётся).
    const auth = await bridge.send('VKWebAppGetAuthToken', { app_id: apiId, scope: '' });
    return (auth && auth.access_token) || '';
  } catch (e) {
    return '';
  }
}

async function vkLogin() {
  const errEl = $('#admin-login-error');
  const fail = msg => {
    PillsLoader.hide();
    if (errEl) { errEl.textContent = msg; errEl.style.display = ''; }
  };
  if (errEl) errEl.style.display = 'none';
  let apiId = Number(_urlParams.get('vk_app_id')) || 0;
  if (!apiId && state.vkParams && state.vkParams.vk_app_id) apiId = Number(state.vkParams.vk_app_id);
  if (!apiId && bridge) {
    try {
      const lp = await bridge.send('VKWebAppGetLaunchParams');
      apiId = Number(lp && lp.vk_app_id) || 0;
    } catch (e) {}
  }
  if (bridge && apiId) {
    PillsLoader.show();
    const vkToken = await vkAuthToken();
    if (!vkToken) return fail('Не удалось получить разрешение ВКонтакте');
    const resp = await api(`/app/${ENTITY_SLUG}/vk_login/`, {
      method: 'POST', body: { vk_token: vkToken },
    });
    PillsLoader.hide();
    if (!resp.ok || !(resp.data && resp.data.token)) {
      const code = resp.data && (resp.data.error || resp.data.detail);
      return fail(code === 'not_manager'
        ? 'Этот аккаунт ВКонтакте не назначен администратором витрины.'
        : 'Не удалось войти через ВКонтакте, попробуйте позже.');
    }
    state.token = resp.data.token;
    state.username = resp.data.username || 'ВКонтакте';
    try {
      localStorage.setItem(TOKEN_KEY, state.token);
      localStorage.setItem(USERNAME_KEY, state.username);
    } catch (e) {}
    await renderAdmin();
    return;
  }
  // Не внутри ВК (браузер): логин ВК через сайт, обратно — с кодом.
  location.href = API + '/auth/app_oauth/start?device_id=' + encodeURIComponent(deviceId());
}
$('#btn-vk-login')?.addEventListener('click', vkLogin);

/* Возврат с сайта после OAuth: ?oauth_code= меняем на DRF-токен. */
async function consumeOauthCode() {
  const code = _urlParams.get('oauth_code');
  if (!code) return;
  try {
    _urlParams.delete('oauth_code');
    history.replaceState({}, '', location.pathname +
      (location.search ? '?' + _urlParams.toString() : '') + location.hash);
  } catch (e) {}
  try {
    const resp = await fetch(API + '/auth/oauth/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ code, device_id: deviceId() }),
    });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data && data.token) {
      state.token = data.token;
      state.username = data.username || 'ВКонтакте';
      localStorage.setItem(TOKEN_KEY, state.token);
      localStorage.setItem(USERNAME_KEY, state.username);
    }
  } catch (e) {}
}

/* ================================================================
   Детальная страница концерта — порт из vkminiapp_new/app.js
   (renderDetail, офферы, промокоды, linkify). Данные — легаси
   site API /api/concert/<slug>/, как в мини-аппе.
   ================================================================ */

function fetchJSON(url){
  PillsLoader.show();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT);
  return fetch(url, {headers:{'X-Requested-With':'XMLHttpRequest'}, signal: ctrl.signal})
    .then(r => r.ok ? r.json() : null)
    .catch(() => null)
    .finally(() => { clearTimeout(timer); PillsLoader.hide(); });
}

function hashColor(str){
  let h=0; for(let i=0;i<str.length;i++) h=(h*31 + str.charCodeAt(i))>>>0;
  const pastels=['#e8d5c4','#d5e8c4','#c4d5e8','#e8c4d5','#d8c4e8','#c4e8d5','#f0d5b8','#c8e0f0'];
  return pastels[h % pastels.length];
}
function optimizeMiniImage(url){
  if(!url || typeof url!=='string') return url;
  try{
    if(url.includes('vkuserphoto.ru') || url.includes('userapi.com')){
      if(url.match(/cs=\d+x\d+/)) return url.replace(/cs=\d+x\d+/, 'cs=200x200');
      const sep = url.includes('?') ? '&' : '?';
      return url + sep + 'cs=200x200';
    }
    if(url.includes('cdn.qtickets.tech')) return url;
    if(url.includes('ponominalu.ru/media/i/')) return url.replace(/\/media\/i\/\d+x\d+\//, '/media/i/400x300/');
    if(url.includes('live.mts.ru/image/')) return url;
    if(url.includes('mycdn.me') && url.includes('size=')) return url.replace(/size=[^&]+/, 'size=200x200');
  }catch(e){}
  return url;
}
function extractSlug(urlOrSlug){
  if(!urlOrSlug) return '';
  if(String(urlOrSlug).includes('/')){
    const m=String(urlOrSlug).match(/\/event\/([^\/\?#]+)/);
    if(m) return m[1];
    const parts=String(urlOrSlug).split('/').filter(Boolean);
    return parts[parts.length-1]||'';
  }
  return String(urlOrSlug);
}
function plural(n, one, few, many){
  n = Math.abs(Number(n)) || 0;
  const d10 = n % 10, d100 = n % 100;
  if(d10 === 1 && d100 !== 11) return one;
  if(d10 >= 2 && d10 <= 4 && (d100 < 10 || d100 >= 20)) return few;
  return many;
}
function shortMonthRu(dateObj){
  const m=['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'];
  return m[dateObj.getMonth()];
}
function fmtWeekday(d){ return WD_SHORT[d.getDay()]; }
function fmtDay(d){ return `${d.getDate()} ${MONTHS[d.getMonth()]}`; }
function fmtHeaderDate(d){
  if(toISO(d)===state.todayISO) return 'Сегодня';
  const today=parseISO(state.todayISO); const tmr=new Date(today); tmr.setDate(today.getDate()+1);
  if(toISO(d)===toISO(tmr)) return 'Завтра';
  return `${fmtWeekday(d)}, ${fmtDay(d)}`;
}
function fmtShortDate(d){
  if(toISO(d)===state.todayISO) return 'Сегодня';
  const today=parseISO(state.todayISO); const tmr=new Date(today); tmr.setDate(today.getDate()+1);
  if(toISO(d)===toISO(tmr)) return 'Завтра';
  return `${d.getDate()} ${shortMonthRu(d)}`;
}
function fmtUpcomingDate(d, timeStr){
  if(toISO(d)===state.todayISO) return timeStr ? timeStr.slice(0,5) : 'Сегодня';
  const tmr=new Date(parseISO(state.todayISO)); tmr.setDate(tmr.getDate()+1);
  if(toISO(d)===toISO(tmr)) return 'Завтра';
  return fmtShortDate(d);
}
function sessionMetaText(c){
  const n = Number(c && c.session_count || 0);
  if(!n || n < 2) return '';
  const pc = Number(c.session_places_count || 0);
  const sess = n + ' ' + plural(n, 'сеанс', 'сеанса', 'сеансов');
  if(c.session_cross_place && pc > 1) return ' · ' + sess + ' в ' + pc + ' ' + plural(pc, 'месте', 'местах', 'местах');
  return ' · ' + sess;
}
function siteUrl(path){ return API_BASE + path; }
function siteEventUrl(slug){ return siteUrl('/event/'+encodeURIComponent(slug)+'/'); }
function cityQuery(){ return 'city=perm'; }
function normalizePrice(v){
  if (v === '' || v == null) return '';
  const n = Number(v);
  return isFinite(n) ? n : v;
}
// Координаты карточки v1-API приходят как place.lat/lng — detail ждёт
// строку «lat, lon» для кнопки «Маршрут».
function placeCoordsString(place){
  if(!place) return '';
  if(place.coordinates) return place.coordinates;
  if(place.lat!=null && place.lng!=null) return `${place.lat}, ${place.lng}`;
  return '';
}
function normalizeApiConcert(c){
  const slug = c.slug || extractSlug(c.url||c.link||'');
  const placeName = c.place?.name || c.place_name || '';
  const bg = c.bg_color || c.place?.bg_color || hashColor(slug||placeName||String(c.id));
  const img = c.main_image || c.image || c.images?.[0]?.url || '';
  const place = c.place ? {...c.place} : {name:placeName, coordinates:'', address:c.address||''};
  if(!place.coordinates) place.coordinates = placeCoordsString(place);
  if(!place.slug && c.place?.slug) place.slug=c.place.slug;
  const offers = Array.isArray(c.platform_offers) ? c.platform_offers
    : (Array.isArray(c.ticket_offers) ? c.ticket_offers : []);
  const bestOffer = offers.find(o=>o && o.is_min) || offers[0] || null;
  return {
    id:c.id, title:c.title||c.name||'Без названия', slug, date:(c.date||'').slice(0,10), time:(c.time||'19:00').slice(0,5),
    place, place_name: placeName,
    bg_color: bg, main_image: img, images: c.images||[], price: normalizePrice(c.price),
    ticket_vendor: c.ticket_vendor || '',
    cached_rating: String(c.cached_rating||c.rating||c.display_rating||'3.0'), display_rating: String(c.display_rating||c.rating||c.cached_rating||'3.0'),
    reviews_count: Number(c.reviews_count||0), reviews_avg: (c.reviews_avg==null?null:parseFloat(c.reviews_avg)),
    is_paid: !!c.is_paid, tickets:c.tickets||'', link:c.link||c.source_link||'',
    is_sold_out: !!c.is_sold_out, is_cancelled: !!c.is_cancelled,
    is_pushkin_card: !!c.is_pushkin_card,
    likes_total: Number(c.likes_total||0),
    date_added: c.date_added||null, views_total: Number(c.views_total||0),
    ticket_brand: c.ticket_brand|| (bestOffer ? bestOffer.brand : '') || '',
    ticket_url: c.ticket_url|| (bestOffer ? bestOffer.url : '') || c.tickets || '',
    ticket_price: c.ticket_price!=null? Number(c.ticket_price): (bestOffer && bestOffer.price!=null? Number(bestOffer.price): null),
    offer_brands: Array.isArray(c.offer_brands) && c.offer_brands.length ? c.offer_brands
      : [...new Set(offers.map(o=>o && o.brand).filter(Boolean))],
    platform_offers: offers,
    price_checked_at: c.price_checked_at||'',
    old_price: c.old_price!=null? Number(c.old_price): null,
    new_price: c.new_price!=null? Number(c.new_price): null,
    drop_rub: c.drop_rub!=null? Number(c.drop_rub): null,
    session_count: Number(c.session_count||0),
    session_places_count: Number(c.session_places_count||0),
    session_cross_place: !!c.session_cross_place,
    city_id: c.city_id ?? null, city_slug: c.city_slug || '', city_name: c.city_name || '',
    band_ids: Array.isArray(c.band_ids) ? c.band_ids : [],
    other_sessions: (Array.isArray(c.other_sessions)? c.other_sessions : []).map(s=>({
      slug: s.slug||'', date: (s.date||'').slice(0,10), time: (s.time||'').slice(0,5),
      place_name: s.place_name||''
    })),
    other_sessions_cross_place: !!c.other_sessions_cross_place,
    tags: c.tags||[], description:c.description||'', description_html: c.description_html||'', bands: c.bands||[], similar: (c.similar||[]).map(normalizeApiConcertLight),
    yandex_promocodes: c.yandex_promocodes||[], yandex_promo_ad_marking: c.yandex_promo_ad_marking||'',
    pushkin_promo_link: c.pushkin_promo_link||'', pushkin_ad_marking: c.pushkin_ad_marking||''
  };
}
function normalizeApiConcertLight(c){
  const slug = c.slug || extractSlug(c.url||c.link||'');
  const placeName = c.place?.name || c.place_name || '';
  const bg = c.bg_color || c.place?.bg_color || hashColor(slug||placeName||String(c.id));
  const img = c.main_image || c.image || '';
  const offers = Array.isArray(c.ticket_offers)? c.ticket_offers : (Array.isArray(c.platform_offers)? c.platform_offers : []);
  const bestOffer = offers.find(o=>o && o.is_min) || offers[0] || null;
  const place = c.place ? {...c.place} : {name:placeName, coordinates:''};
  if(!place.coordinates) place.coordinates = placeCoordsString(place);
  return {
    id:c.id, title:c.title||c.name||'Без названия', slug, date:(c.date||'').slice(0,10), time:(c.time||'19:00').slice(0,5),
    place, place_name: placeName,
    bg_color: bg, main_image: img, price: normalizePrice(c.price),
    ticket_vendor: c.ticket_vendor || '',
    cached_rating: String(c.cached_rating||c.rating||c.display_rating||'3.0'), display_rating: String(c.display_rating||c.rating||c.cached_rating||'3.0'),
    is_paid: !!c.is_paid, tickets:c.tickets||'', tags: c.tags||[], description:c.description||'',
    is_sold_out: !!c.is_sold_out, is_cancelled: !!c.is_cancelled,
    is_published: c.is_published !== false,
    is_pushkin_card: !!c.is_pushkin_card,
    likes_total: Number(c.likes_total||0),
    date_added: c.date_added||null, views_total: Number(c.views_total||0),
    ticket_brand: c.ticket_brand|| (bestOffer ? bestOffer.brand : '') || '',
    ticket_url: c.ticket_url|| (bestOffer ? bestOffer.url : '') || c.tickets || '',
    ticket_price: c.ticket_price!=null? Number(c.ticket_price): (bestOffer && bestOffer.price!=null? Number(bestOffer.price): null),
    offer_brands: Array.isArray(c.offer_brands) && c.offer_brands.length ? c.offer_brands
      : [...new Set(offers.map(o=>o && o.brand).filter(Boolean))],
    session_count: Number(c.session_count||0),
    session_places_count: Number(c.session_places_count||0),
    session_cross_place: !!c.session_cross_place,
    city_id: c.city_id ?? null, city_slug: c.city_slug || '', city_name: c.city_name || '',
    band_ids: Array.isArray(c.band_ids) ? c.band_ids : []
  };
}

/* --- карточки слайдеров (порт cardHTML из vkminiapp_new) --- */

const CARD_BRAND_LOGO = {
  mts:'mts.webp', yandex:'yandex_afisha.svg', afisha:'afisha.svg',
  kassir:'kassir.svg', ticketland:'ticketland.svg', qtickets:'qtickets.svg',
  tbank:'tbank.svg'
};
function cardBrandLogo(brand, cls){
  const f = CARD_BRAND_LOGO[brand];
  return f ? `<img src="./assets/img/${f}" alt="" class="${cls}">` : '<i class="fa-solid fa-ticket"></i>';
}
function cardBadgesHTML(c){
  let out='';
  // «Распродано» как понятия нет — статус только «опубликовано/нет».
  // Публичная афиша черновики не отдаёт, поэтому бейдж виден лишь там,
  // где is_published явно false.
  if(c.is_published === false)
    out += '<div class="card-badge sold-out-badge" title="Концерт не опубликован"><i class="fa-solid fa-eye-slash"></i> Не опубликовано</div>';
  if(c.is_pushkin_card)
    out += '<div class="card-badge pushkin-badge" title="Можно оплатить Пушкинской картой"><i class="fa-solid fa-ticket"></i> Пушкинская карта</div>';
  return out;
}
function ticketVendor(url){
  const u = String(url||'').toLowerCase();
  const m = /erid=([^&\s]+)/.exec(u);
  if(u.includes('tbank-online.com')) return 'tbank';
  if(u.includes('afisha.ru') || u.includes('yyczo.com')) return 'afisha';
  if(u.includes('vxrlm.com') || u.includes('kassir.ru')) return 'kassir';
  if(u.includes('ficca2021.com')) return 'ticketland';
  if(u.includes('afisha.yandex.ru') || (m && /^\d/.test(m[1]))) return 'yandex';
  if(u.includes('cake.permlive.ru/go')) return 'mts';
  if(u.includes('ticketland.ru')) return 'ticketland';
  if(u.includes('qtickets')) return 'qtickets';
  return 'default';
}
function buyBtnLabel(price, offers, brand){
  const list = (offers||[]).filter(o=>o && Number(o.price)>0);
  const byBrand = brand ? list.find(o=>o.brand===brand) : null;
  if(byBrand) return 'Купить от ' + Number(byBrand.price).toLocaleString('ru-RU') + ' руб.';
  if(list.length){
    const min = Math.min.apply(null, list.map(o=>Number(o.price)));
    return 'Купить от ' + min.toLocaleString('ru-RU') + ' руб.';
  }
  if(Number(price)>0) return 'Купить от ' + Number(price).toLocaleString('ru-RU') + ' руб.';
  return 'Купить билеты';
}
function ticketBtnHTML(tickets, price, vendor, cid, offers){
  let v = vendor || ticketVendor(tickets);
  const priced = (offers||[]).filter(o=>o && Number(o.price)>0 && o.url);
  if(priced.length){
    const _prio = {ticketland:0, mts:1, yandex:2, tbank:3, afisha:4, kassir:5};
    const _pr = b => (_prio[b] != null ? _prio[b] : 9);
    // 22.12.2026: Ticketland/MTS всегда выше Т-Афиши — при наличии семьи
    // в ценованных офферах tbank не участвует в конкурсе за кнопку
    // (его строка в плашке цен остаётся — там честное сравнение).
    const _fam = priced.some(o=>o.brand==='ticketland'||o.brand==='mts');
    const _cand = _fam ? priced.filter(o=>o.brand!=='tbank') : priced;
    const ch = _cand.reduce((a,o)=> (Number(o.price)<Number(a.price)
      || (Number(o.price)===Number(a.price) && _pr(o.brand) < _pr(a.brand))) ? o : a, _cand[0]);
    v = ch.brand;
    tickets = ch.url;
  }
  const label = esc(buyBtnLabel(price, offers, v));
  let html;
  if(v==='yandex') html = `<a class="detail-ticket detail-ticket--yandex" href="${esc(tickets)}" target="_blank" rel="noopener"><img src="./assets/img/yandex_afisha.svg" alt="Яндекс Афиша"><span>${label}</span></a>`;
  else if(v==='mts') html = `<a class="detail-ticket detail-ticket--mts" href="${esc(tickets)}" target="_blank" rel="noopener"><img src="./assets/img/mts.webp" alt="МТС Live"><span>${label}</span></a>`;
  else if(v==='ticketland') html = `<a class="detail-ticket detail-ticket--ticketland" href="${esc(tickets)}" target="_blank" rel="noopener"><img src="./assets/img/ticketland.svg" alt="Ticketland"><span>${label}</span></a>`;
  else if(v==='afisha') html = `<a class="detail-ticket detail-ticket--afisha" href="${esc(tickets)}" target="_blank" rel="noopener"><img src="./assets/img/afisha.svg" alt="Афиша"><span>${label}</span></a>`;
  else if(v==='kassir') html = `<a class="detail-ticket detail-ticket--kassir" href="${esc(tickets)}" target="_blank" rel="noopener"><img src="./assets/img/kassir.svg" alt="KASSIR.RU"><span>${label}</span></a>`;
  else if(v==='tbank') html = `<a class="detail-ticket detail-ticket--tbank" href="${esc(tickets)}" target="_blank" rel="noopener"><img src="./assets/img/tbank.svg" alt="Т-Афиша"><span>${label}</span></a>`;
  else if(v==='qtickets') html = `<a class="detail-ticket detail-ticket--qtickets" href="${esc(tickets)}" target="_blank" rel="noopener"><img src="./assets/img/qtickets.svg" alt="Qtickets"><span>${label}</span></a>`;
  else html = `<a class="detail-ticket" href="${esc(tickets)}" target="_blank" rel="noopener"><i class="fas fa-ticket"></i><span>${label}</span></a>`;
  if(cid){
    html = html.replace(/class="detail-ticket([^"]*)"/,
      'class="detail-ticket$1 js-ticket-ping" data-concert-id="' + esc(String(cid)) +
      '" data-ticket-source="' + TICKET_CLICK_SOURCE + '"');
  }
  return html;
}
function cardBuyChipHTML(c){
  if(c.is_cancelled) return '';
  const brand = c.ticket_brand || '';
  const url = c.ticket_url || c.tickets || '';
  if(!url) return '';
  const effPrice = (c.ticket_price!=null && Number(c.ticket_price)>0) ? Number(c.ticket_price) : c.price;
  let label;
  if(effPrice) label=`Купить от ${effPrice} руб.`;
  else label='Купить билет';
  if(c.old_price && effPrice && c.old_price>effPrice)
    label = `<s class="card-buy-chip-old">${esc(String(c.old_price))} руб.</s> ${esc(String(effPrice))} руб.`;
  if(brand==='yandex')
    return `<span class="card-buy-chip card-buy-chip--yandex">${cardBrandLogo(brand,'card-buy-chip-logo')}${label}</span>`;
  const jsUrl = String(url).replace(/\\/g,'\\\\').replace(/'/g,"\\'");
  return `<span class="card-buy-chip card-buy-chip--${esc(brand||'default')}" role="link" tabindex="0" data-concert-id="${esc(String(c.id))}" data-ticket-source="card" onclick="event.preventDefault();event.stopPropagation();window.open('${jsUrl}','_blank','noopener')" onkeydown="if(event.key==='Enter'){event.preventDefault();event.stopPropagation();window.open('${jsUrl}','_blank','noopener')}">${cardBrandLogo(brand,'card-buy-chip-logo')}${label}</span>`;
}
function cardOfferChipsHTML(c){
  const brands = Array.isArray(c.offer_brands) ? c.offer_brands : [];
  if(brands.length<2) return '';
  return `<span class="card-offer-chips" aria-hidden="true">${brands.map(b=>`<span class="card-offer-chip card-offer-chip--${esc(b)}">${cardBrandLogo(b,'')}</span>`).join('')}</span>`;
}
function cardHTML(c, opts={}){
  const isTop10 = !!opts.rank;
  const rank=opts.rank? `<div class="card-rank">${opts.rank}</div>`:'';
  const ratingVal = c.display_rating||c.cached_rating||'';
  const ratingNum = parseFloat(c.cached_rating||0);
  let ratingBadge='';
  if(ratingVal && ratingNum>=4) ratingBadge = `<div class="card-rating-badge ${ratingNum>=5?'featured':''}"><i class="fa-solid fa-star"></i> ${esc(ratingVal)}</div>`;
  let priceTag = isExplicitFree(c)? 'бесплатно' : (c.price? `${c.price}руб.`: '');
  let tagHtml='';
  if(!isTop10){
    if(c.tags && c.tags.length){
      const first = esc(c.tags[0].name);
      if(c.tags.length>1) tagHtml = `<span class="tag">${first} <span class="tag-count">+${c.tags.length-1}</span></span>`;
      else tagHtml = `<span class="tag">${first}</span>`;
    }
  }
  // У витрины заведения название площадки на карточке не показываем —
  // и так понятно, где концерт. У исполнителя/лейбла концерты идут по
  // разным площадкам и городам: кратко название заведения + город.
  const venueType = (state.venue && state.venue.type) || 'place';
  const placeShort = c.place?.short_name || c.place?.name || c.place_name || '';
  const venueLine = venueType !== 'place'
    ? [placeShort, c.city_name || ''].filter(Boolean).join(' · ')
    : '';
  const bg = c.bg_color || hashColor(c.slug||venue||String(c.id));
  const imgUrl = c.main_image ? optimizeMiniImage(c.main_image) : '';
  const img = imgUrl? `<img class="card-img" src="${esc(imgUrl)}" alt="${esc(c.title)}" loading="lazy" decoding="async">` : `<div class="card-img-placeholder"></div>`;
  const slug = c.slug || extractSlug(c.url||'');
  const href = slug ? `#/event/${esc(slug)}/` : '#';
  const dObj = parseISO(c.date);
  // Краткая дата: «3 янв» (+ время, если есть).
  let dateText='';
  if(dObj && !isNaN(dObj)){
    dateText = `${dObj.getDate()} ${shortMonthRu(dObj)}`;
    if(c.time) dateText += ' ' + String(c.time).slice(0,5);
  }
  const heart = state.hasAccount
    ? `<span class="card-like${state.likedIds[c.id]?' liked':''}" data-id="${c.id}" role="button" aria-label="Лайк"><i class="fa-solid fa-fire"></i>${Number(c.likes_total||0)?`<span class="card-like-count">${c.likes_total}</span>`:''}</span>`
    : '';
  const badges = cardBadgesHTML(c);
  const buyChip = cardBuyChipHTML(c);
  const offerChips = cardOfferChipsHTML(c);
  return `<a class="concert-card" href="${href}" data-slug="${esc(slug)}" data-id="${c.id}" style="--card-bg-color:${esc(bg)}">
    <div class="card-img-wrapper">${img}${rank}${ratingBadge}${badges}${heart}${offerChips}${buyChip}</div>
    <div class="card-info">
      <h3 class="card-title">${esc(c.title)}</h3>
      <div class="card-meta">${esc(dateText)}${venueLine ? ' · ' + esc(venueLine) : ''}${sessionMetaText(c)}${priceTag? ' · '+priceTag:''}</div>
      <div class="card-footer"><div class="card-tags">${tagHtml}</div></div>
    </div>
  </a>`;
}

/* --- linkify (порт extras.py urlize для описаний) --- */
function linkify(s){
  s = decodeEntities(s).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let t = esc(s);
  t = t.replace(/\[<a[^>]*href="https?:\/\/vk\.(?:com|ru)\/(event|club|id|public)(\d+)[^"]*"[^>]*>https?:\/\/vk\.[^|]+\|([^<]+)<\/a>\s*([^\]]*)\]/g,
    function(m, type, id, t1, t2){ return `<a href="https://vk.com/${type}${id}" target="_blank" rel="noopener">${(t1+' '+t2).trim()}</a>`; });
  t = t.replace(/\[<a[^>]*href="https?:\/\/vk\.(?:com|ru)\/([a-zA-Z0-9_.]+)[^"]*"[^>]*>https?:\/\/vk\.[^|]+\|([^<]+)<\/a>\s*([^\]]*)\]/g,
    function(m, user, t1, t2){ return `<a href="https://vk.com/${user}" target="_blank" rel="noopener">${(t1+' '+t2).trim()}</a>`; });
  t = t.replace(/\[https?:\/\/vk\.me\/([^|\]]+)\|(.+?)\]/g, '<a href="https://vk.me/$1" target="_blank" rel="noopener">$2</a>');
  t = t.replace(/\[vk\.me\/([^|\]]+)\|(.+?)\]/g, '<a href="https://vk.me/$1" target="_blank" rel="noopener">$2</a>');
  t = t.replace(/\[https?:\/\/vk\.(?:com|ru)\/(event|club|id|public)(\d+)\|(.+?)\]/g, '<a href="https://vk.com/$1$2" target="_blank" rel="noopener">$3</a>');
  t = t.replace(/\[https?:\/\/vk\.(?:com|ru)\/([a-zA-Z0-9_.]+)\|(.+?)\]/g, '<a href="https://vk.com/$1" target="_blank" rel="noopener">$2</a>');
  t = t.replace(/\[https?:\/\/vk\.(?:com|ru)\/(wall-?\d+_\d+)\|(.+?)\]/g, '<a href="https://vk.com/$1" target="_blank" rel="noopener">$2</a>');
  t = t.replace(/\[https?:\/\/vk\.(?:com|ru)\/([^|\]]+)\|(.+?)\]/g, '<a href="https://vk.com/$1" target="_blank" rel="noopener">$2</a>');
  t = t.replace(/\[(event|club|id|public)(\d+?)\|(.+?)\]/g, '<a href="https://vk.com/$1$2" target="_blank" rel="noopener">$3</a>');
  t = t.replace(/\[\s*((?:https?:\/\/|mailto:|www\.)[^|\]\s<>"'`]+)\s*\|\s*([^|\]\[]+?)\s*\]/g,
    function(m, target, label){
      if (/^www\./i.test(target)) target = 'https://' + target;
      return `<a href="${target}" target="_blank" rel="noopener">${label}</a>`;
    });
  t = t.replace(/\[\s*((?:www\.)?[a-zA-Z0-9][-a-zA-Z0-9]*(?:\.[a-zA-Z0-9][-a-zA-Z0-9]*)*\.[a-zA-Z]{2,}(?:\/[^|\]\s<>"'`]*)?)\s*\|\s*([^|\]\[]+?)\s*\]/g,
    function(m, target, label){
      if (!/^https?:\/\//i.test(target)) target = 'https://' + target;
      return `<a href="${target}" target="_blank" rel="noopener">${label}</a>`;
    });
  t = t.replace(/\[([a-zA-Z0-9_.]+)\|(.+?)\]/g, '<a href="https://vk.com/$1" target="_blank" rel="noopener">$2</a>');
  const held = [];
  t = t.replace(/<a\s[^>]*>.*?<\/a>/gi, function(m){ held.push(m); return `\u0000${held.length-1}\u0000`; });
  t = t.replace(/https?:\/\/[^\s<>"|\[\]]+/g, function(url){
    return `<a href="${url}" target="_blank" rel="noopener">${url.replace(/^https?:\/\//, '')}</a>`;
  });
  t = t.replace(/<a\s[^>]*>.*?<\/a>/gi, function(m){ held.push(m); return `\u0000${held.length-1}\u0000`; });
  t = t.replace(/(^|[^a-zA-Z0-9._%+\-/])((?:mailto:)?[a-zA-Z0-9._%+-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*\.[a-zA-Z]{2,})/gi,
    function(m, pre, address){
      const shown = address.replace(/^mailto:/i, '');
      held.push(`<a href="mailto:${shown}" target="_blank" rel="noopener">${shown}</a>`);
      return pre + `\u0000${held.length-1}\u0000`;
    });
  t = t.replace(/\b[a-zA-Z0-9][-a-zA-Z0-9]*(?:\.[a-zA-Z0-9][-a-zA-Z0-9]*)*\.[a-zA-Z]{2,}(?:\/[^\s<>"'|\[\]]*)?/g, '<a href="https://$&" target="_blank" rel="noopener">$&</a>');
  t = t.replace(/\u0000(\d+)\u0000/g, function(m, i){ return held[+i]; });
  return t.replace(/\n/g, '<br>');
}

/* --- «Где купить билет» / промокоды / Пушкинская карта (порт) --- */

function yandexPromosHTML(c){
  const promos = c.yandex_promocodes || [];
  if(!promos.length) return '';
  const items = promos.map((p,i)=>{
    const cond = `при заказе от ${p.min_price} руб.${p.new_only ? ' · только для новых пользователей' : ' · для всех пользователей'}`;
    return `<div class="vk-po-promo${i?' vk-po-promo--sep':''}" data-link="${esc(p.referral_link||'')}" data-ad="${esc(p.ad_marking||'')}" onclick="copyVkPromo(this.querySelector('.vk-promo-code'))">`
      + `<div class="vk-po-promo-info"><span class="vk-po-promo-discount">${esc(p.discount_text||'')}</span> `
      + `<span class="vk-po-promo-cond">${esc(cond)}</span></div>`
      + `<div class="vk-po-promo-actions">`
      + `<button type="button" class="vk-promo-code" data-code="${esc(p.code||'')}" onclick="event.stopPropagation();copyVkPromo(this)">`
      + `<span class="vk-promo-code-text">${esc(p.code||'')}</span> <i class="fa-solid fa-copy"></i></button>`
      + `</div>`
      + `</div>`;
  }).join('');
  return `<div class="vk-po-promos">`
    + `<p class="vk-po-note" style="margin:.2rem 0 .3rem">Промокоды нужно вводить в мобильном приложении Яндекс Афиша:</p>`
    + items
    + `</div>`;
}
function offerPriceText(o){
  if(!o || !(Number(o.price)>0)) return '';
  return 'от ' + Number(o.price).toLocaleString('ru-RU')
    + (o.price_max && Number(o.price_max)>Number(o.price) ? ' до ' + Number(o.price_max).toLocaleString('ru-RU') : '')
    + ' руб.';
}
function offerBuyHTML(o, brand, hasPromos){
  const priceText = offerPriceText(o);
  if(brand==='yandex' && hasPromos){
    return `<a class="vk-po-buy mpromo-apply mpromo-apply--off" data-price-text="${esc(priceText)}" title="Сначала скопируйте промокод">Скопируйте промокод</a>`
      + `<span class="vk-po-adv mpromo-detail-adv" hidden></span>`;
  }
  return `<a class="vk-po-buy" href="${esc(o.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(priceText || 'Выбрать билеты')} <i class="fas fa-arrow-right"></i></a>`
    + (o.adv? `<span class="vk-po-adv">${esc(o.adv)}</span>`:'');
}
function offersUpdatedLabel(iso, count){
  if(!iso) return '';
  var d = new Date(iso);
  if(isNaN(d.getTime())) return '';
  var now = new Date();
  var subj = count === 1 ? 'Цена обновлена' : 'Цены обновлены';
  function pluralRu(n, one, few, many){
    n = Math.abs(Math.round(n));
    if(n % 10 === 1 && n % 100 !== 11) return one;
    if(n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) return few;
    return many;
  }
  var deltaMin = Math.floor((now - d) / 60000);
  if(deltaMin < 10) return subj + ' только что';
  if(deltaMin < 60) return subj + ' ' + deltaMin + ' ' + pluralRu(deltaMin, 'минуту', 'минуты', 'минут') + ' назад';
  var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var dd = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  var diffDays = Math.round((today - dd) / 864e5);
  if(diffDays === 0 && deltaMin < 240){
    var h = Math.floor(deltaMin / 60);
    return subj + ' ' + h + ' ' + pluralRu(h, 'час', 'часа', 'часов') + ' назад';
  }
  var MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  var day = diffDays === 0 ? 'сегодня' : (diffDays === 1 ? 'вчера' : d.getDate() + ' ' + MON[d.getMonth()] + (d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : ''));
  var hh = ('0' + d.getHours()).slice(-2), mm = ('0' + d.getMinutes()).slice(-2);
  return subj + ' ' + day + ' в ' + hh + ':' + mm;
}
window.refreshMiniOffers = function(btn){
  var slug = btn && btn.dataset ? btn.dataset.slug : '';
  var c = slug ? state.detailCache[slug] : null;
  if(!slug || !c || btn.disabled) return;
  btn.disabled = true;
  btn.classList.add('is-spinning');
  fetchJSON(`${API_BASE}/api/concert/${encodeURIComponent(slug)}/offers/?${cityQuery()}`)
    .then(function(oj){
      if(oj && Array.isArray(oj.offers)){
        c.platform_offers = oj.offers;
        if(oj.price_checked_at) c.price_checked_at = oj.price_checked_at;
        if(oj.is_sold_out!==undefined) c.is_sold_out = !!oj.is_sold_out;
        if(oj.is_cancelled!==undefined) c.is_cancelled = !!oj.is_cancelled;
        if(state.detailSlug===slug) renderDetail(c, true);
      }
    }).catch(function(){}).finally(function(){
      btn.disabled = false;
      btn.classList.remove('is-spinning');
    });
};
function platformOffersHTML(c){
  const offers = (c.platform_offers||[]).filter(o=>o && o.url);
  const promos = yandexPromosHTML(c);
  const hasPromos = (c.yandex_promocodes||[]).length>0;
  if(!offers.length){
    return promos ? `<div class="vk-po-box"><h3>Промокоды Яндекс Афиши</h3>${promos}<a class="vk-po-buy mpromo-apply mpromo-apply--off" title="Сначала скопируйте промокод">Скопируйте промокод</a><span class="vk-po-adv mpromo-detail-adv" hidden></span></div>` : '';
  }
  const upd = offersUpdatedLabel(c.price_checked_at, offers.length);
  const note = (upd ? upd + ' · ' : '') + 'Мы не берем комиссию с покупки';
  const rowList = [];
  offers.forEach(o=>{
    const brand = o.brand || 'default';
    rowList.push(`<div class="vk-po-row" data-brand="${esc(brand)}">`
      + `<span class="vk-po-logo">${cardBrandLogo(brand,'')}</span>`
      + `<a class="vk-po-name" href="${esc(o.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(o.platform||o.name||'Билеты')}</a>`
      + offerBuyHTML(o, brand, hasPromos)
      + `</div>`);
  });
  if(promos){
    const yi = offers.findIndex(o=>o.brand==='yandex');
    if(yi >= 0) rowList.splice(yi + 1, 0, promos);
    else rowList.push(promos);
  }
  return `<div class="vk-po-box"><h3>Где купить билет${offers.length>1?' ('+offers.length+')':''}</h3>`
    + `<p class="vk-po-note vk-po-note--head"><button type="button" class="vk-po-refresh" data-slug="${esc(c.slug||'')}" onclick="refreshMiniOffers(this)" title="Обновить цены" aria-label="Обновить цены"><i class="fas fa-rotate-right"></i></button><span>${esc(note)}</span></p>`
    + `<div class="vk-po-table">${rowList.join('')}</div>`
    + `</div>`;
}
window.copyVkPromo = function(btn){
  const code = btn.getAttribute('data-code') || '';
  document.querySelectorAll('.vk-promo-code').forEach(other=>{
    if(other!==btn){
      other.classList.remove('copied');
      const t = other.querySelector('.vk-promo-code-text');
      if(t) t.textContent = other.getAttribute('data-code') || '';
    }
  });
  const label = btn.querySelector('.vk-promo-code-text');
  const done = ()=>{
    btn.classList.add('copied'); if(label) label.textContent = 'Скопировано!';
    try{
      const row = btn.closest('.vk-po-promo,.vk-promo-item');
      const box = btn.closest('.vk-po-box,.vk-promo-box') || document;
      const apply = box.querySelector('.mpromo-apply');
      if(apply && row){
        const link = row.getAttribute('data-link')||'';
        if(link){
          apply.setAttribute('href', link);
          apply.classList.remove('mpromo-apply--off');
          apply.removeAttribute('title');
          apply.textContent = apply.getAttribute('data-price-text') || 'Применить промокод на Яндекс Афиша';
        }
        const adv = box.querySelector('.mpromo-detail-adv');
        if(adv){
          adv.textContent = (code ? 'Промокод ' + code + ' · ' : '') + (row.getAttribute('data-ad')||'');
          adv.hidden = false;
        }
      }
    }catch(e){}
  };
  const execFallback = ()=>{
    const ta = document.createElement('textarea');
    ta.value = code; ta.setAttribute('readonly','');
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    try{ document.execCommand('copy'); }catch(e){}
    document.body.removeChild(ta); done();
  };
  const bridgeCopy = ()=>{
    try{
      if(typeof bridge !== 'undefined' && bridge && bridge.send){
        bridge.send('VKWebAppCopyText', {text: code}).then(done).catch(execFallback);
      } else execFallback();
    }catch(e){ execFallback(); }
  };
  try{
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(code).then(done).catch(bridgeCopy);
    } else bridgeCopy();
  }catch(e){ bridgeCopy(); }
};
function pushkinHTML(c){
  if(!c.is_pushkin_card) return '';
  return `<div class="vk-pushkin-box"><h3>Оплата Пушкинской картой</h3>`
    + `<p class="vk-pushkin-sub">Этот концерт можно оплатить Пушкинской картой при покупке билетов в Ticketland</p>`
    + (c.pushkin_promo_link ? `<a class="vk-pushkin-link" href="${esc(c.pushkin_promo_link)}" target="_blank" rel="noopener">Мероприятия по Пушкинской карте</a>` : '')
    + (c.pushkin_ad_marking ? `<p class="vk-pushkin-ad">${esc(c.pushkin_ad_marking)}</p>` : '')
    + `</div>`;
}

/* --- open/close/fetch/render детали --- */

function pingMiniView(concertId){
  try{
    concertId = Number(concertId);
    if(!concertId) return;
    const payload={concert_id: concertId};
    if(state.vkUserId) payload.vk_user_id=state.vkUserId;
    if(state.vkParams) payload.vk_params=state.vkParams;
    fetch(API_BASE+'/api/vk/view/', {
      method:'POST',
      headers:{'Content-Type':'application/json', 'X-Requested-With':'XMLHttpRequest'},
      body: JSON.stringify(payload)
    }).catch(()=>{});
  }catch(e){}
}
function detailFromCache(slug){
  return allEvents().find(c=>c.slug===slug) || state.detailCache[slug] || null;
}
async function fetchDetail(slug){
  if(state.detailCache[slug] && state.detailCache[slug]._full) return state.detailCache[slug];
  let url = `${API_BASE}/api/concert/${encodeURIComponent(slug)}/?${cityQuery()}`;
  if(state.vkUserId) url += `&vk_user_id=${encodeURIComponent(state.vkUserId)}`;
  const j = await fetchJSON(url);
  if(j && j.slug){
    const c = normalizeApiConcert(j);
    fetchJSON(`${API_BASE}/api/concert/${encodeURIComponent(slug)}/offers/?${cityQuery()}`)
      .then(function(oj){
        if(oj && Array.isArray(oj.offers)){
          c.platform_offers = oj.offers;
          c.price_checked_at = oj.price_checked_at || '';
          if(oj.is_sold_out!==undefined) c.is_sold_out = !!oj.is_sold_out;
          if(oj.is_cancelled!==undefined) c.is_cancelled = !!oj.is_cancelled;
          if(state.detailCache[slug]===c && state.detailSlug===slug) renderDetail(c, true);
        }
      }).catch(function(){});
    c._full = true;
    if(j.is_liked) state.likedIds[c.id]=true;
    state.detailCache[slug]=c;
    return c;
  }
  return null;
}
function detailEl(){ return $('#detail-content'); }
async function openDetail(slug, push=true){
  slug = (slug||'').replace(/\/+$/,'');
  if(!slug) return;
  if(!state.detailSlug){
    state.prevView = currentTab();
    try{ state.prevScroll = window.scrollY; }catch(e){ state.prevScroll=0; }
  }
  state.detailSlug = slug;
  $$('.view').forEach(v => v.classList.remove('view--active'));
  $('#view-detail').classList.add('view--active');
  $$('.pl-tabbar__btn').forEach(b => { b.classList.remove('pl-tabbar__btn--active'); b.setAttribute('aria-selected','false'); });
  window.scrollTo({top:0});
  const cached = detailFromCache(slug);
  renderDetail(cached, false);
  if(push){
    try{ history.pushState({detail:slug}, '', `#/event/${slug}/`); }catch(e){ location.hash=`#/event/${slug}/`; }
  }
  try{ bridge && bridge.send('VKWebAppSetViewSettings',{status_bar_style:'light', action_bar_color:'#ffffff'}); }catch(e){}
  const full = await fetchDetail(slug);
  if(state.detailSlug!==slug) return;
  if(full) renderDetail(full, true);
  else if(!cached){
    const el = detailEl();
    if(el) el.innerHTML = `<button class="detail__back" id="detail-back"><i class="fa-solid fa-arrow-left"></i> Назад</button><div class="detail__skeleton">Не удалось загрузить концерт.<br><a href="${esc(siteEventUrl(slug))}" target="_blank" rel="noopener">Открыть на сайте</a></div>`;
    wireDetailBack();
  }
  pingMiniView((full && full.id) || (cached && cached.id));
  wireDetailBack();
}
function currentTab(){
  const b = document.querySelector('.pl-tabbar__btn.pl-tabbar__btn--active');
  return b ? b.dataset.tab : 'afisha';
}
function closeDetail(push=true){
  state.detailSlug = null;
  $('#view-detail')?.classList.remove('view--active');
  const back = state.prevView && state.prevView!=='detail' ? state.prevView : 'afisha';
  if(push){
    try{ history.pushState({tab:back}, '', location.pathname + location.search); }catch(e){}
  }
  showTab(back);
  if(state.prevScroll!=null){ requestAnimationFrame(()=> window.scrollTo({top: state.prevScroll||0, behavior:'auto'})); }
}
function wireDetailBack(){
  const b = document.getElementById('detail-back');
  if(b && !b._wired){ b._wired=true; b.onclick=()=>{ try{ history.back(); }catch(e){ closeDetail(); } setTimeout(()=>{ if(state.detailSlug) closeDetail(); }, 300); }; }
}
function renderDetail(c, isFull){
  const el = detailEl();
  if(!el) return;
  if(!c){
    el.innerHTML = `<button class="detail__back" id="detail-back"><i class="fa-solid fa-arrow-left"></i> Назад</button><div class="detail__skeleton">Загрузка…</div>`;
    wireDetailBack();
    return;
  }
  const dObj = c.date ? parseISO(c.date) : null;
  const datePart = dObj ? `${fmtHeaderDate(dObj)}${c.time? ' в '+c.time.slice(0,5):''}` : '';
  // В витрине площадки название заведения в деталке не нужно.
  const venuePart = entityType() === 'place' ? '' : (c.place_name||c.place?.name||'');
  const imgUrl = c.main_image || '';
  const isPastEvent = c.date && c.date < state.todayISO;
  const heroImg = imgUrl ? `<img class="detail__img${isPastEvent?' detail__img--past':''}" src="${esc(imgUrl)}" alt="${esc(c.title)}">` : `<div class="detail__img detail__img--placeholder"></div>`;
  const badge = `<div class="detail__views-badge"><i class="fa-solid fa-eye"></i> ${Number(c.views_total||0).toLocaleString('ru-RU')}</div>`
    + (isPastEvent ? `<div class="detail__past-badge"><i class="fa-solid fa-clock-rotate-left"></i> Концерт прошёл</div>` : '');
  const heart = state.hasAccount
    ? `<button class="detail__like${state.likedIds[c.id]?' liked':''}" data-id="${c.id}" aria-label="Лайк"><i class="fa-solid fa-fire"></i>${Number(c.likes_total||0)?`<span class="card-like-count">${c.likes_total}</span>`:''}</button>` : '';
  const tags = (c.tags||[]).map((t,i)=>`<span class="detail-tag" data-type="${esc((t.type||'other').toLowerCase())}" data-index="${i%4}">${esc(t.name)}</span>`).join('');
  const coords = c.place?.coordinates || '';
  const routeHref = coords ? `https://yandex.ru/maps/?rtext=~${esc(coords)}` : '';
  const tickets = c.tickets || '';
  // Цена в «крошках» не нужна, если есть кнопка покупки — она её уже показывает.
  const pricePart = tickets ? '' : (isExplicitFree(c) ? ' › Бесплатно' : (c.price ? ` › от ${c.price}руб.` : ''));
  const infoStr = [datePart||'Дата уточняется', venuePart||''].filter(Boolean).join(' › ') + pricePart;
  // description_html приходит уже отрендеренным с сайта (vk_urlize →
  // enhanced_urlize → linebreaks — все шаблонные теги); fallback — linkify.
  const descHTML = c.description_html || (c.description ? linkify(c.description) : '');
  const bands = (c.bands||[]).filter(b=>b && b.name);
  const bandsHTML = bands.length ? `<div class="detail__performers"><h3>Исполнители</h3><div class="detail__performers-row">${bands.map(b=>{
    const av = b.avatar ? `<img src="${esc(b.avatar)}" alt="${esc(b.name)}" loading="lazy">` : `<span class="detail__performer-ph"><i class="fas fa-music"></i></span>`;
    const href = b.slug ? esc(siteUrl('/artists/'+b.slug+'/')) : '#';
    return `<a class="detail__performer${b.bg_color? ' detail__performer--colored':''}" ${b.bg_color? `style="background-color:${esc(b.bg_color)}"`:''} href="${href}" target="_blank" rel="noopener"><span class="detail__performer-av">${av}</span><span class="detail__performer-info"><span class="detail__performer-name">${esc(b.name)}</span>${b.music_style? `<span class="detail__performer-style">${esc(b.music_style)}</span>`:''}</span></a>`;
  }).join('')}</div></div>` : '';
  const others = (c.other_sessions||[]).filter(s=>s.slug && s.slug!==c.slug);
  let othersHTML = '';
  if(others.length){
    const sessLink = s => `<a class="detail-session-link" href="#/event/${esc(s.slug)}/">${esc(fmtShortDate(parseISO(s.date||state.todayISO)))} ${esc((s.time||'').slice(0,5))}</a>`;
    const sep = '<span class="detail-session-sep">·</span>';
    if(c.other_sessions_cross_place){
      const groups = {}, order = [];
      others.forEach(s=>{
        const p = s.place_name || 'Другое';
        if(!groups[p]){ groups[p]=[]; order.push(p); }
        groups[p].push(s);
      });
      othersHTML = `<div class="detail__sessions"><h3>Другие сеансы</h3>`
        + order.map(p=>`<div class="detail-sessions-group"><div class="detail-sessions-place">${esc(p)}</div><div class="detail-sessions-times">${groups[p].map(sessLink).join(sep)}</div></div>`).join('')
        + `</div>`;
    } else {
      othersHTML = `<div class="detail__sessions"><h3>Другие сеансы</h3><div class="detail-sessions-times">${others.map(sessLink).join(sep)}</div></div>`;
    }
  }
  el.innerHTML = `
    <button class="detail__back" id="detail-back"><i class="fa-solid fa-arrow-left"></i> Назад</button>
    <div class="detail__hero">${heroImg}${badge}${heart}
      <div class="detail__hero-overlay">
        <h1 class="detail__title">${esc(c.title)}</h1>
        <div class="detail__hero-info">${esc(infoStr)}</div>
        ${tags? `<div class="detail__hero-tags">${tags}</div>`:''}
        ${tickets? ticketBtnHTML(tickets, c.price, c.ticket_vendor, c.id, c.platform_offers):''}
      </div>
    </div>
    ${platformOffersHTML(c)}
    ${bandsHTML}
    <div class="detail__actions">
      ${routeHref? `<a class="pl-btn detail-route--yandex" href="${routeHref}" target="_blank" rel="noopener"><i class="fas fa-map-marker-alt"></i> Маршрут</a>`:''}
      <button class="pl-btn pl-btn--secondary" id="detail-map-btn"><i class="fas fa-map"></i> На карте</button>
    </div>
    ${descHTML? `<div class="detail__desc">${descHTML}</div>` : (isFull? '' : `<div class="detail__desc" style="color:#999">Загрузка описания…</div>`)}
    ${othersHTML}
    ${pushkinHTML(c)}
  `;
  wireDetailBack();
  const mapBtn = document.getElementById('detail-map-btn');
  if(mapBtn) mapBtn.onclick=()=>{
    // Одна площадка — карта живёт на главной под слайдерами.
    state.detailSlug = null;
    try{ history.pushState({tab:'afisha'}, '', location.pathname + location.search); }catch(e){}
    showTab('afisha');
    const mapEl = document.getElementById('afisha-map');
    if (mapEl) setTimeout(() => mapEl.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
}

/* --- глобальные перехватчики (порт wire() из vkminiapp_new) --- */

// Пинг кликов по билетам → /api/ticket-click/
document.addEventListener('click', function(e){
  var a = e.target && e.target.closest ? e.target.closest('a.js-ticket-ping[data-concert-id]') : null;
  if(!a) return;
  try{
    if(/permlive\.ru\/[A-Za-z0-9]{6}/.test(a.href || '')) return;
    var body = JSON.stringify({
      concert_id: a.dataset.concertId,
      source: a.dataset.ticketSource || TICKET_CLICK_SOURCE,
      url: a.href || ''
    });
    if(navigator.sendBeacon){
      navigator.sendBeacon(API_BASE + '/api/ticket-click/', new Blob([body], {type:'application/json'}));
    } else {
      fetch(API_BASE + '/api/ticket-click/', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: body, keepalive:true
      }).catch(function(){});
    }
  }catch(err){}
}, true);

// Ссылки #/event/<slug>/ и /event/<slug>/ → деталка
function wireDetailNav(){
  document.addEventListener('click', function(e){
    try{
      if(e.target && e.target.closest && e.target.closest('.card-like, .sheet-like, .detail__like')) return;
    }catch(err){}
    const a = e.target && e.target.closest ? e.target.closest('a[href*="/event/"]') : null;
    if(!a) return;
    if(a.target==='_blank') return;
    const href = a.getAttribute('href')||'';
    const slug = extractSlug(href);
    if(!slug) return;
    e.preventDefault();
    e.stopPropagation();
    openDetail(slug);
  });
  document.addEventListener('keydown', e=>{
    if(e.key==='Escape' && state.detailSlug) closeDetail();
  });
  window.addEventListener('popstate', e=>{
    if(e.state && e.state.detail){ openDetail(e.state.detail, false); return; }
    if(state.detailSlug){ closeDetail(false); return; }
  });
  window.addEventListener('hashchange', ()=>{
    const m = location.hash.match(/^#\/event\/([^\/]+)\/?$/);
    if(m && m[1] && m[1]!==state.detailSlug) openDetail(m[1], false);
    else if(!m && state.detailSlug) closeDetail(false);
  });
}

/* ================================================================
   Лайки — порт из vkminiapp_new: vk_user_id из launch-params,
   /api/vk/recommendations/ → hasAccount + liked_ids, /api/vk/like/.
   ================================================================ */

async function initVkAccount(){
  try{
    let vkId=null, vkParams=null;
    const urlParams=new URLSearchParams(location.search);
    vkId=urlParams.get('vk_user_id')||urlParams.get('vk_user-id')||urlParams.get('uid');
    if(bridge){
      try{
        const lp=await bridge.send('VKWebAppGetLaunchParams');
        if(lp && typeof lp==='object'){
          vkParams=lp;
          if(lp.vk_user_id) vkId=String(lp.vk_user_id);
        }
      }catch(e){}
      if(!vkId){
        try{
          const u=await bridge.send('VKWebAppGetUserInfo');
          if(u && u.id) vkId=String(u.id);
        }catch(e){}
      }
    }
    if(!vkId) return;
    state.vkUserId=vkId;
    state.vkParams=vkParams;
    // Права проверяем сразу (без входа): админ увидит вкладку управления.
    vkCheckAdmin();
    // Текущий VK-пользователь → привязанный аккаунт сайта (SocialAccount):
    // как в общем vkminiapp_new, но через эндпоинт витрины (секрета
    // VK-приложения 54976423 на сервере нет, подпись параметров не сойдётся).
    const rec=await api(`/app/${ENTITY_SLUG}/vk_account/`, {
      method: 'POST', noauth: true, body: { vk_user_id: vkId },
    });
    const recData=(rec && rec.ok && rec.data) || {};
    state.hasAccount=!!recData.has_user;
    if(Array.isArray(recData.liked_ids)){
      state.likedIds={};
      for(const lid of recData.liked_ids) state.likedIds[lid]=true;
    }
    try{ document.body.classList.toggle('vk-no-account', !state.hasAccount); }catch(e){}
    // Сердечки на карточках дорисовываем только для привязанного аккаунта.
    if(state.hasAccount) renderAfishaSliders();
  }catch(e){ console.warn('vk account init failed', e); }
}

/* Hero на главной: если сегодня есть концерт — большая карточка
   перед слайдерами (первый по времени). Клик → страница события. */
function renderAfishaHero() {
  const box = $('#afisha-hero');
  if (!box) return;
  const today = state.upcoming
    .filter(c => c.date === state.todayISO)
    .sort((a, b) => String(a.time || '99:99').localeCompare(String(b.time || '99:99')));
  if (!today.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  const c = today[0];
  const imgUrl = c.main_image ? optimizeMiniImage(c.main_image) : '';
  const img = imgUrl
    ? `<img class="venue-hero__img" src="${esc(imgUrl)}" alt="${esc(c.title)}">`
    : `<div class="venue-hero__img venue-hero__img--ph"></div>`;
  const meta = [
    c.time ? String(c.time).slice(0, 5) : '',
    isExplicitFree(c) ? 'бесплатно' : (c.price ? `от ${c.price} руб.` : ''),
  ].filter(Boolean).join(' · ');
  box.innerHTML = `<a class="venue-hero" href="#/event/${esc(c.slug || '')}/" data-slug="${esc(c.slug || '')}">
    ${img}
    <div class="venue-hero__overlay">
      <span class="venue-hero__badge"><i class="fa-solid fa-bolt"></i> Сегодня</span>
      <h2 class="venue-hero__title">${esc(c.title)}</h2>
      ${meta ? `<div class="venue-hero__meta">${esc(meta)}</div>` : ''}
      <span class="venue-hero__cta">Подробнее <i class="fa-solid fa-arrow-right"></i></span>
    </div>
  </a>`;
  box.style.display = '';
}

function renderAfishaSliders(){
  const hasMoreUp = state.upcoming.length > SLIDER_LIMIT;
  const hasMorePast = state.past.length > SLIDER_LIMIT;
  renderSlider('upcoming-row', state.upcoming.slice(0, SLIDER_LIMIT), {
    mode: 'upcoming', hasMore: hasMoreUp, total: state.upcoming.length,
    badgeId: 'upcoming-badge', onSeeAll: () => openTimeline('upcoming'),
  });
  renderSlider('past-row', state.past.slice(0, SLIDER_LIMIT), {
    mode: 'past', hasMore: hasMorePast, total: state.past.length,
    badgeId: 'past-badge', onSeeAll: () => openTimeline('past'),
  });
}

async function toggleLike(concertId, btn){
  concertId = Number(concertId);
  if(!concertId || !state.vkUserId) return;
  if(btn){ btn.style.pointerEvents='none'; }
  try{
    const r = await fetch(API+'/app/'+ENTITY_SLUG+'/like/', {
      method:'POST',
      headers:{'Content-Type':'application/json', 'X-Requested-With':'XMLHttpRequest'},
      body: JSON.stringify({vk_user_id: state.vkUserId, concert_id: concertId})
    });
    const j = await r.json().catch(()=>null);
    if(!j || !j.success){
      toast((j && j.error==='Аккаунт не привязан') ? 'Войдите на сайте, чтобы ставить лайки' : 'Не удалось поставить лайк');
      return;
    }
    if(j.liked) state.likedIds[concertId]=true; else delete state.likedIds[concertId];
    // обновляем все сердечки этого концерта на странице
    document.querySelectorAll(`.card-like[data-id="${concertId}"], .detail__like[data-id="${concertId}"]`).forEach(function(b){
      b.classList.toggle('liked', !!j.liked);
      b.style.pointerEvents='';
      let cntEl = b.querySelector('.card-like-count');
      if(j.count>0){
        if(!cntEl){ cntEl=document.createElement('span'); cntEl.className='card-like-count'; b.appendChild(cntEl); }
        cntEl.textContent=j.count;
      } else if(cntEl){ cntEl.remove(); }
      cardLikeBurstFx(b, !!j.liked);
    });
    for(const k of Object.keys(state.detailCache||{})){
      const dc=state.detailCache[k];
      if(dc && Number(dc.id)===concertId){ dc.display_rating=j.rating; dc.cached_rating=j.rating; }
    }
    // бейдж рейтинга в карточках
    document.querySelectorAll(`.concert-card[data-id="${concertId}"]`).forEach(function(card){
      const badge = card.querySelector('.card-rating-badge, .card-rating');
      if(badge){
        badge.innerHTML = `<i class="fa-solid fa-star"></i> ${esc(j.rating)}`;
        if(badge.classList.contains('card-rating-badge')) badge.classList.toggle('featured', parseFloat(j.rating)>=5);
      }
    });
  }catch(e){
    toast('Нет соединения, попробуйте позже');
  }finally{
    if(btn){ btn.style.pointerEvents=''; }
  }
}

// Анимация лайка — зеркало site card-like.like-burst + частицы-искры.
function cardLikeBurstFx(btn, liked){
  if(!btn) return;
  btn.classList.remove('like-burst','like-fade');
  void btn.offsetWidth;
  btn.classList.add(liked?'like-burst':'like-fade');
  setTimeout(()=>btn.classList.remove('like-burst','like-fade'),450);
  if(!liked) return;
  for(let i=0;i<6;i++){
    const p=document.createElement('span');
    p.className='like-particle';
    const ang=(Math.PI*2*i)/6 + Math.random()*.6;
    const dist=14+Math.random()*10;
    p.style.setProperty('--px', Math.cos(ang)*dist+'px');
    p.style.setProperty('--py', Math.sin(ang)*dist+'px');
    p.style.background = i%2 ? '#ff5a1f' : '#ffc107';
    btn.appendChild(p);
    setTimeout(()=>p.remove(),650);
  }
}

// Клики по сердечкам (карточки + деталка) — перехват до перехода по ссылке.
document.addEventListener('click', function(e){
  const b = e.target && e.target.closest ? e.target.closest('.card-like, .detail__like') : null;
  if(!b) return;
  e.preventDefault();
  e.stopPropagation();
  toggleLike(b.dataset.id, b);
}, true);

/* ---------- запуск из сообщества: витрина по умолчанию ---------- */

// VK добавляет id сообщества к параметрам запуска при открытии из
// меню/раздела/шортката паблика (иногда в search, иногда после #) —
// собираем из обоих, имена встречаются разные.
function launchGroup() {
  const names = ['group_id', 'gid', 'club_id', 'from_group'];
  const qs = [
    location.search.slice(1),
    (location.hash.split('?')[1] || ''),
  ];
  for (const q of qs) {
    const sp = new URLSearchParams(q);
    for (const n of names) {
      const v = (sp.get(n) || '').trim();
      if (v) return v;
    }
  }
  return '';
}

// Дефолт публики сильнее прошлого выбора в localStorage (пользователь
// открыл приложение из конкретного паблика — показываем его витрину),
// но явный ?entity= и принудительный ?choose=1 перебивают. В
// localStorage не пишем: извне публикации должен остаться прежний выбор.
async function applyGroupDefault() {
  if (_urlEntity || _urlParams.get('choose')) return;
  const group = launchGroup();
  if (!group) return;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const resp = await fetch(
      `${API}/app/by_group/?group=${encodeURIComponent(group)}`,
      { headers: { 'Accept': 'application/json' }, signal: ctrl.signal });
    if (!resp.ok) return; // бэкенд без ручки или публика не настроена
    const data = await resp.json().catch(() => null);
    if (data && data.slug) {
      ENTITY_SLUG = data.slug;
      ENTITY_CHOSEN = true;
    }
  } catch (e) {
    /* тишина: нет связи — работаем по localStorage/пикеру */
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- выбор сущности (площадка / исполнитель / лейбл) ---------- */

const ENTITY_TYPE_LABELS = { place: 'Площадки', band: 'Исполнители', label: 'Лейблы' };

async function showEntityPicker() {
  const box = $('#entity-picker');
  if (!box) return;
  PillsLoader.show();
  const resp = await api('/app/catalog/');
  PillsLoader.hide();
  const items = (resp.ok && resp.data && resp.data.results) || [];
  if (!items.length) {
    box.innerHTML = '<h2 class="section-title"><span>Что показываем?</span></h2>' +
      '<p class="venue-hint">Пока нет доступных площадок, исполнителей и лейблов.</p>';
  } else {
    const order = ['place', 'band', 'label'];
    box.innerHTML = '<h2 class="section-title"><span>Что показываем?</span></h2>' +
      '<p class="venue-hint">Выберите площадку, исполнителя или лейбл — приложение покажет его афишу.</p>' +
      order.map(t => {
        const list = items.filter(i => i.type === t);
        if (!list.length) return '';
        return `<h3 class="entity-picker__type">${esc(ENTITY_TYPE_LABELS[t] || t)}</h3>` +
          list.map(i => `<button type="button" class="entity-picker__item" data-slug="${esc(i.slug)}">
            ${i.avatar ? `<img class="entity-picker__img" src="${esc(i.avatar)}" alt="" loading="lazy">` : '<i class="fa-solid fa-music entity-picker__ph"></i>'}
            <span class="entity-picker__name">${esc(i.name)}</span>
            <i class="fa-solid fa-chevron-right entity-picker__go"></i>
          </button>`).join('');
      }).join('');
    box.querySelectorAll('.entity-picker__item').forEach(b =>
      b.addEventListener('click', () => {
        try { localStorage.setItem(ENTITY_KEY, b.dataset.slug); } catch (e) {}
        location.reload();
      }));
  }
  $$('.view').forEach(v => v.classList.remove('view--active'));
  const view = $('#view-picker');
  if (view) view.classList.add('view--active');
}

/* ---------- недоступная витрина (несуществующий/неоплаченный слаг) ---------- */

// Слаг задаётся в адресе приложения (?entity=<slug> — слаг из админки
// «Мини-приложения»), выбор в пикере таким пользователям не показываем:
// либо витрина сразу открылась, либо вот этот экран (404 — слага нет
// в базе, 403 — выключено или не оплачено).
function showEntityError(status) {
  const box = $('#entity-picker');
  if (!box) return;
  const msg = status === 404
    ? 'Витрина с таким адресом не найдена.'
    : status === 403
      ? 'Эта витрина выключена или закончилась оплата приложения.'
      : 'Не удалось открыть витрину — проверьте соединение и попробуйте ещё раз.';
  box.innerHTML =
    '<h2 class="section-title"><span>' + (status === 403 ? 'Недоступно' : 'Не найдено') + '</span></h2>' +
    '<p class="venue-hint">' + msg + '</p>' +
    '<p><button type="button" class="pl-btn" id="err-choose">Выбрать другую витрину</button></p>';
  const btn = $('#err-choose');
  if (btn) btn.addEventListener('click', () => {
    try { localStorage.removeItem(ENTITY_KEY); } catch (e) {}
    location.href = location.origin + location.pathname + '?choose=1';
  });
  // Навигация по пустым вкладкам на ошибке только мешает.
  const bar = $('.pl-tabbar');
  if (bar) bar.style.display = 'none';
  const nav = $('#header-nav');
  if (nav) nav.style.display = 'none';
  $$('.view').forEach(v => v.classList.remove('view--active'));
  const view = $('#view-picker');
  if (view) view.classList.add('view--active');
}

/* ---------- init ---------- */

(async function init() {
  applyTheme(state.theme);
  setNameMode(state.nameMode);
  wireDetailNav();
  // Ник из кэша — сразу, не дожидаясь checkManager (он может висеть).
  updateHeaderAuth();
  // Вход через сайт (OAuth): ?oauth_code= меняем на токен до проверок прав.
  await consumeOauthCode();
  // Дефолт из публики запуска (пока не выбрано вручную через ?entity=).
  await applyGroupDefault();
  // Пикер сущности: первый запуск без выбора или принудительно ?choose=1.
  if (!ENTITY_CHOSEN || _urlParams.get('choose')) {
    await showEntityPicker();
    if (!ENTITY_CHOSEN) return;
  }
  // Токен от сайта (OAuth) или сохранённый ранее: проверяем права.
  if (state.token) {
    state.isAdmin = await checkManager();
    if (state.isAdmin) {
      try { sessionStorage.removeItem(OAUTH_TRIED_KEY); } catch (e) {}
    }
    updateHeaderAuth();
  }
  const venueResp = await loadVenue();
  // Явный слаг, которого нет в базе (404) или который неоплачен/выключен
  // (403) — не пустая страница, а понятный экран ошибки.
  if (venueResp && !venueResp.ok && (venueResp.status === 404 ||
      venueResp.status === 403 || venueResp.status === 0)) {
    showEntityError(venueResp.status);
    return;
  }
  await loadAfisha();
  loadStories();
  // VK-инициализацию не ждём: вне клиента VK bridge.send может висеть.
  // initVkAccount сам проверит права админа (vkCheckAdmin / whoami).
  initVkAccount();
  // Диплинки: #/event/<slug>/ — деталка, #/timeline|#/about|#/login — вкладки.
  const m = location.hash.match(/^#\/event\/([^\/]+)\/?$/);
  if (m && m[1]) { openDetail(m[1], false); }
  else {
    const t = location.hash.match(/^#\/(timeline|about|login)\/?$/);
    if (t) showTab(t[1]);
  }
})();
