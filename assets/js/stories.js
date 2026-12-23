(function() {
    if (window.FeedStoriesInit) return;
    window.FeedStoriesInit = true;

    // Порт модуля сторис сайта под VK мини-апп: API на домене permlive.ru,
    // зритель опознаётся по своему uuid из localStorage (viewer_key в теле —
    // сервер принимает его для анонимов, кросс-доменные cookie не доезжают).
    function siteOrigin() {
        return (window.API_BASE || '').replace(/\/api\/v1.*$/, '') || location.origin;
    }
    function apiAbs(p) { return siteOrigin() + p; }
    function deviceKey() {
        var k = '';
        try { k = localStorage.getItem('zhivoe_viewer_key') || ''; } catch (e) {}
        if (!k || k.length !== 32) {
            k = 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
                var r = Math.random() * 16 | 0;
                return (c === 'x' ? r : (r & 3 | 8)).toString(16);
            });
            try { localStorage.setItem('zhivoe_viewer_key', k); } catch (e) {}
        }
        return k;
    }
    window.PlViewerKey = deviceKey;
    function appBody(obj) {
        obj = obj || {};
        obj.viewer_key = deviceKey();
        return JSON.stringify(obj);
    }

    var dataEl = document.getElementById('feed-stories-data');
    var stories = [];
    if (dataEl) {
        try {
            var parsed = JSON.parse(dataEl.textContent || dataEl.text);
            if (parsed && parsed.length) stories = parsed;
        } catch (e) {}
    }

    function readStoriesFromPage() {
        // Читает свежий JSON со страницы. Тайлы и JSON рендерятся одним
        // шаблоном, поэтому это надёжный источник правды про текущий DOM:
        // если в DOM появилась новая сторис — она есть и здесь.
        // Возвращает null, если блока сторис на странице нет (например,
        // PJAX-переход на страницу события при открытом вьюере).
        var el = document.getElementById('feed-stories-data');
        if (!el) return null;
        try {
            var parsed = JSON.parse(el.textContent || el.text);
            return (parsed && parsed.length) ? parsed : [];
        } catch (e) {
            return [];
        }
    }

    function storiesSignature(list) {
        if (!list || !list.length) return '';
        var parts = [];
        for (var i = 0; i < list.length; i++) {
            parts.push((list[i] && list[i].story_key) || '');
        }
        return parts.join('\n');
    }

    function resetStoriesFromPage() {
        // Полный сброс списка с текущей страницы: серверный порядок +
        // скрытие просмотренных. Вызывается ТОЛЬКО при (пере)загрузке
        // страницы: в течение сессии порядок тайлов фиксирован, чтобы
        // клик всегда открывал ту сторис, по которой тапнули (иначе
        // индекс клика уезжает от массива).
        var fresh = readStoriesFromPage();
        if (fresh === null) { stories = []; return; }
        if (fresh.length) stories = fresh;
        else if (!fresh.length) { stories = []; hideStoriesSlider(); return; }
        pruneViewedStories();
    }
    function resyncStoriesFromPage() {
        // Ленивая самосинхронизация: массив в памяти мог устареть, а DOM —
        // нет (PJAX-навигация при открытом вьюере, пропущенное событие
        // permlive:page-loaded, восстановление из PJAX-кэша). Перечитываем
        // JSON и, если набор ключей изменился, заменяем массив и
        // скрываем просмотренные. Возвращает true, если массив обновлён.
        var fresh = readStoriesFromPage();
        if (fresh === null || !fresh.length) return false;
        if (storiesSignature(fresh) === storiesSignature(stories)) return false;
        stories = fresh;
        pruneViewedStories();
        return true;
    }
    document.addEventListener('permlive:page-loaded', function() {
        if (!overlay) resetStoriesFromPage();
    });

    var STORY_DURATION = 7000;
    var STORY_DURATION_MOBILE = 5000;

    function getStoryDuration() {
        return window.matchMedia('(max-width: 767px)').matches ? STORY_DURATION_MOBILE : STORY_DURATION;
    }
    var SWIPE_THRESHOLD = 50;
    // Порог явного свайпа: меньшие смещения — микродрожание пальца при тапе.
    // preventDefault в touchmove отменяет последующий click на всех мобильных
    // браузерах, поэтому вызываем его только при явном свайпе. Иначе у тапов
    // по крестику/лайку/билетам/деталке гаснет click: вьюер «только листается»
    // (свайпы через touchend и автотаймер при этом живы).
    var TAP_DRAG_THRESHOLD = 30;
    var currentIndex = 0;
    var overlay = null;
    var storyTimer = null;
    var isPaused = false;
    var pausedAt = 0;
    var currentStoryMs = 0;
    var contentEl = null;
    var progressEl = null;
    var prevPeek = null;
    var nextPeek = null;
    var peekEls = [];
    var PEEK_OFFSETS = [-1, 1];
    var originalTheme = null;
    var originalStatusBar = null;
    var scrollLockSaved = null;
    var soundBtn = null;

    var SOUND_OFF_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>';
    var SOUND_ON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';

    function isInteractive(el) {
        return !!(el && (el.closest('.story-viewer-close') || el.closest('.story-viewer-sound') || el.closest('.story-viewer-peek') || el.closest('.story-viewer-like') || el.closest('a')));
    }

    function clickHitsViewerChrome(x, y) {
        // Тап по верхней служебной зоне (прогресс / крестик / звук) не должен
        // листать сторис: на тачскринах промах мимо 38px-кнопки иначе
        // превращается в переход к следующей сторис (тап справа попадает в
        // зону «вперёд»). Сами кнопки обрабатывают свои клики отдельными
        // слушателями — здесь только гасим ложное листание/переход.
        if (!overlay || typeof x !== 'number' || typeof y !== 'number') return false;
        try {
            var els = overlay.querySelectorAll('.story-viewer-close, .story-viewer-sound, .story-viewer-progress');
            for (var i = 0; i < els.length; i++) {
                var r = els[i].getBoundingClientRect();
                if (!r || (r.width === 0 && r.height === 0)) continue;
                var pad = 12;
                if (x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return true;
            }
        } catch (e) {}
        return false;
    }

    function getStoryCookie(name) {
        var cookieValue = null;
        if (document.cookie && document.cookie !== '') {
            var cookies = document.cookie.split(';');
            for (var i = 0; i < cookies.length; i++) {
                var cookie = cookies[i].trim();
                if (cookie.substring(0, name.length + 1) === (name + '=')) {
                    cookieValue = decodeURIComponent(cookie.substring(name.length + 1));
                    break;
                }
            }
        }
        return cookieValue;
    }

    function storyCsrf() {
        var csrf = getStoryCookie('csrftoken');
        if (!csrf) {
            var inp = document.querySelector('[name=csrfmiddlewaretoken]');
            if (inp && inp.value) csrf = inp.value;
        }
        if (!csrf) {
            var meta = document.querySelector('meta[name=csrf-token]');
            if (meta && meta.getAttribute('content')) csrf = meta.getAttribute('content');
        }
        return csrf;
    }

    function formatStoryCount(n) {
        n = parseInt(n, 10);
        if (isNaN(n) || n < 0) return '0';
        if (n < 1000) return String(n);
        return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    }

    function storyVibrate(pattern) {
        try { if ('vibrate' in navigator) navigator.vibrate(pattern); } catch (e) {}
    }

    function createStoryLikeParticles(btn) {
        if (!btn || !btn.isConnected) return;
        var colors = ['#ff6a1a', '#ffb347', '#ffd32a', '#ff5e3a', '#ff9f1a'];
        var rect = btn.getBoundingClientRect();
        var cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
        for (var i = 0; i < 10; i++) {
            (function(i) {
                var p = document.createElement('div');
                p.className = 'story-like-particle';
                p.style.background = colors[i % colors.length];
                p.style.left = cx + 'px';
                p.style.top = cy + 'px';
                var ang = (i / 10) * Math.PI * 2 + Math.random() * 0.5;
                var dist = 26 + Math.random() * 22;
                p.style.setProperty('--tx', Math.cos(ang) * dist + 'px');
                p.style.setProperty('--ty', Math.sin(ang) * dist + 'px');
                document.body.appendChild(p);
                setTimeout(function() { if (p.parentNode) p.parentNode.removeChild(p); }, 650);
            })(i);
        }
    }

    function storyLikeBtnHtml(s) {
        if (window.PL_STORIES_APP) return '<span class="story-viewer-like-spacer"></span>';
        if (!s || !s.like_kind || !s.like_id) return '<span class="story-viewer-like-spacer"></span>';
        var liked = s.is_liked ? ' liked' : '';
        return '<button type="button" class="story-viewer-like' + liked + '" data-story-like="1" aria-pressed="' + (s.is_liked ? 'true' : 'false') + '" aria-label="Нравится"><i class="fa-solid fa-fire"></i></button>';
    }

    function storyViewsHtml(s) {
        var n = (s && typeof s.views_count !== 'undefined') ? s.views_count : 0;
        return '<span class="story-viewer-views"><i class="fa-solid fa-eye"></i><b class="story-viewer-views-n">' + formatStoryCount(n) + '</b></span>';
    }

    function syncPageLikeState(s) {
        if (!s || !s.like_kind || !s.like_id) return;
        try {
            if (s.like_kind === 'concert') {
                var cards = document.querySelectorAll('.card-like[data-concert-id="' + s.like_id + '"]');
                for (var i = 0; i < cards.length; i++) {
                    if (cards[i].closest && cards[i].closest('.story-viewer-overlay')) continue;
                    cards[i].classList.toggle('liked', !!s.is_liked);
                }
            }
            var detailBtn = document.getElementById('like-button');
            if (detailBtn && s.url) {
                var samePath = false;
                try { samePath = new URL(s.url, window.location.origin).pathname === window.location.pathname; } catch (e) {}
                if (samePath) {
                    detailBtn.setAttribute('data-liked', s.is_liked ? 'true' : 'false');
                    var icon = detailBtn.querySelector('i.fa-fire, i.fa-heart');
                    if (icon) {
                        icon.classList.toggle('is_liked', !!s.is_liked);
                        icon.classList.toggle('is_not_liked', !s.is_liked);
                    }
                }
            }
        } catch (e) {}
    }

    function purgeCachesForStory(s) {
        // Точечно: API-кэш + страница объекта лайка (деталка/группа/место).
        // Полный сброс PJAX/SW-кэша убивал мгновенный возврат «назад»
        // на главную (весь кэш страниц сносился из-за одного лайка).
        try {
            if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
                navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_API_CACHE' });
                if (s && s.url) {
                    try {
                        navigator.serviceWorker.controller.postMessage({
                            type: 'CLEAR_PAGE_URL',
                            url: new URL(s.url, window.location.origin).href
                        });
                    } catch (e) {}
                }
            }
        } catch (e) {}
        try {
            if (window.PermlivePjax && typeof window.PermlivePjax.invalidate === 'function') {
                if (s && s.url) window.PermlivePjax.invalidate(s.url);
            }
        } catch (e2) {}
    }

    function syncStoriesJson() {
        // Переписываем #feed-stories-data текущим состоянием памяти:
        // PJAX-снимок страницы сохраняется из DOM, и без этого возврат
        // «назад» восстанавливал JSON до лайка (лайк не виден до перезагрузки).
        try {
            var el = document.getElementById('feed-stories-data');
            if (!el || !stories.length) return;
            var parsed = JSON.parse(el.textContent || el.text);
            if (!parsed || !parsed.length) return;
            var byKey = {};
            stories.forEach(function (it) { if (it && it.story_key) byKey[it.story_key] = it; });
            parsed.forEach(function (it) {
                var cur = (it && it.story_key) ? byKey[it.story_key] : null;
                if (!cur) return;
                if (typeof cur.is_liked !== 'undefined') it.is_liked = !!cur.is_liked;
                if (typeof cur.likes_count !== 'undefined') it.likes_count = cur.likes_count;
                if (typeof cur.views_count !== 'undefined') it.views_count = cur.views_count;
                if (typeof cur.is_attending !== 'undefined') it.is_attending = !!cur.is_attending;
                if (typeof cur.attend_count !== 'undefined') it.attend_count = cur.attend_count;
            });
            el.textContent = JSON.stringify(parsed);
        } catch (e) {}
    }

    function syncStoryActions(s) {
        if (!contentEl || !s) return;
        var btns = contentEl.querySelectorAll('[data-story-like]');
        for (var i = 0; i < btns.length; i++) {
            btns[i].classList.toggle('liked', !!s.is_liked);
            btns[i].setAttribute('aria-pressed', s.is_liked ? 'true' : 'false');
        }
        var nums = contentEl.querySelectorAll('.story-viewer-views-n');
        for (var j = 0; j < nums.length; j++) {
            nums[j].textContent = formatStoryCount(s.views_count || 0);
        }
    }

    var VIEWED_LS_KEY = 'pl_viewed_stories';
    var VIEWED_LS_MAX = 200;

    function getViewedKeys() {
        try {
            var raw = localStorage.getItem(VIEWED_LS_KEY);
            var arr = raw ? JSON.parse(raw) : [];
            return Array.isArray(arr) ? arr : [];
        } catch (e) { return []; }
    }

    function rememberViewedKey(storyKey) {
        if (!storyKey) return;
        try {
            var arr = getViewedKeys();
            if (arr.indexOf(storyKey) === -1) {
                arr.push(storyKey);
                while (arr.length > VIEWED_LS_MAX) arr.shift();
                localStorage.setItem(VIEWED_LS_KEY, JSON.stringify(arr));
            }
        } catch (e) {}
    }

    function isStoryViewed(s, known) {
        // Закреплённые тайлы (оплаченные концерты дня) не прячем:
        // они обязаны висеть весь день, даже если пользователь их смотрел.
        if (s && s.is_pinned) return false;
        return !!((s && s.is_viewed) || (s && s.story_key && known && known[s.story_key]));
    }

    // Флаг «все сторисы просмотрены» по городу: index.html по нему прячет
    // скелетон до первой отрисовки, feed-stories-lazy.js — до ответа fetch.
    // Ставим, когда prune убрал последний тайл (важно для анонимов: сервер
    // отдаёт им общий кэш и сам просмотры не фильтрует).
    var ALL_VIEWED_LS_KEY = 'pl_stories_all_viewed:';
    var ALL_VIEWED_TTL = 12 * 3600 * 1000;

    function storiesCitySlug() {
        try {
            return (typeof window.citySlugOf === 'function' ? (window.citySlugOf() || 'perm') : 'perm');
        } catch (e) { return 'perm'; }
    }

    function allViewedLsKey() {
        return ALL_VIEWED_LS_KEY + storiesCitySlug();
    }

    function markStoriesAllViewed() {
        try { localStorage.setItem(allViewedLsKey(), String(Date.now())); } catch (e) {}
    }

    function clearStoriesAllViewed() {
        try { localStorage.removeItem(allViewedLsKey()); } catch (e) {}
    }

    function hideStoriesSlider() {
        try {
            var wrap = document.querySelector('.feed-stories-section');
            if (wrap) wrap.style.display = 'none';
            var slider = document.getElementById('feed-stories-slider');
            if (slider && slider.parentNode) slider.parentNode.removeChild(slider);
            var dataEl = document.getElementById('feed-stories-data');
            if (dataEl && dataEl.parentNode) dataEl.parentNode.removeChild(dataEl);
        } catch (e) {}
        stories = [];
        markStoriesAllViewed();
    }

    function applyViewedTiles() {
        // Back-compat: раньше помечали просмотренные классом is-viewed.
        // Теперь просмотренные скрываем — делегируем в pruneViewedStories.
        pruneViewedStories();
    }

    function reorderStoriesByViewed() {
        // Back-compat: раньше двигали просмотренные в конец.
        // Теперь просмотренные скрываем (зеркало серверной фильтрации
        // из _enrich_feed_stories для анонимов из общего page-cache).
        pruneViewedStories();
    }

    function pruneViewedStories() {
        // Просмотренные исчезают для текущего пользователя: фильтруем
        // массив и выкидываем тайлы из DOM. Если не осталось ни одной —
        // убираем блок целиком, первым под хедером остаётся календарь.
        // Сопоставление тайлов — по стабильному story_key (+href для
        // дублей ключей), а НЕ по data-story-index.
        try {
            var known = {};
            getViewedKeys().forEach(function(k) { known[k] = true; });
            var unviewed = [];
            var viewedKeys = {};
            stories.forEach(function(s) {
                if (isStoryViewed(s, known)) {
                    if (s && s.story_key) viewedKeys[s.story_key] = true;
                } else {
                    unviewed.push(s);
                }
            });
            // Помечаем память как непросмотренную — сервер уже отфильтровал,
            // дальше работаем только с unviewed.
            stories = unviewed;
            if (unviewed.length) clearStoriesAllViewed();
            var row = document.querySelector('#feed-stories-slider .feed-stories-row');
            if (row) {
                var tiles = row.querySelectorAll('.feed-story');
                tiles.forEach(function(t) {
                    var k = t.getAttribute('data-story-key') || '';
                    if ((k && viewedKeys[k]) || t.classList.contains('is-viewed')) {
                        if (t.parentNode) t.parentNode.removeChild(t);
                    } else {
                        t.classList.remove('is-viewed');
                    }
                });
                // Убираем тайлы, которых нет в массиве (устаревший DOM из
                // PJAX-кэша), и переупорядочиваем остаток под stories.
                var tilesByKey = {};
                row.querySelectorAll('.feed-story').forEach(function(t) {
                    var k2 = t.getAttribute('data-story-key') || '';
                    if (!k2) return;
                    (tilesByKey[k2] = tilesByKey[k2] || []).push(t);
                });
                var kept = [];
                stories.forEach(function(s) {
                    var t = takeTileByKey(tilesByKey, s);
                    if (t) kept.push(t);
                });
                // Лишние тайлы без пары в массиве — выкидываем.
                Object.keys(tilesByKey).forEach(function(k3) {
                    (tilesByKey[k3] || []).forEach(function(t) {
                        if (t.parentNode) t.parentNode.removeChild(t);
                    });
                });
                kept.forEach(function(t, newIdx) {
                    t.setAttribute('data-story-index', String(newIdx));
                    t.classList.remove('is-viewed');
                    row.appendChild(t);
                });
                if (!kept.length && !stories.length) {
                    hideStoriesSlider();
                    return;
                }
            }
            if (!stories.length) {
                hideStoriesSlider();
            }
        } catch (e) {}
    }

    function takeTileByKey(tilesByKey, s) {
        if (!s || !s.story_key) return null;
        var q = tilesByKey[s.story_key];
        if (!q || !q.length) return null;
        if (s.url) {
            for (var i = 0; i < q.length; i++) {
                if (q[i].getAttribute('href') === s.url) return q.splice(i, 1)[0];
            }
        }
        return q.shift();
    }

    function markStoryTileViewed(index, s) {
        // Во время открытого вьюера тайл не трогаем (иначе уедут индексы
        // и листалка откроет чужую сторис). Только запоминаем просмотр —
        // тайл исчезнет при закрытии вьюера в pruneViewedStories.
        if (s) {
            s.is_viewed = true;
            if (s.story_key) rememberViewedKey(s.story_key);
        }
    }

    function registerStoryView(s) {
        if (!s || !s.story_key) return;
        // Сторис о концерте — это тоже просмотр концерта (общий счётчик).
        if (s.like_kind === 'concert' && s.like_id && window.permTrackView) {
            window.permTrackView(s.like_id);
        }
        fetch(apiAbs('/api/stories/view/'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'omit',
            body: appBody({ story_key: s.story_key })
        }).then(function(r) { return r.ok ? r.json() : null; }).then(function(data) {
            if (data && data.success && data.story_key === s.story_key && typeof data.views_count !== 'undefined') {
                s.views_count = data.views_count;
                syncStoryActions(s);
            }
        }).catch(function() {});
    }

    function refreshStoriesState() {
        if (window.PL_STORIES_APP) return;
        if (!stories.length) return;
        var payload = stories.slice(0, 200).map(function(s) {
            return { story_key: s.story_key, like_kind: s.like_kind, like_id: s.like_id };
        }).filter(function(it) { return !!it.story_key; });
        if (!payload.length) return;
        var csrf = storyCsrf();
        fetch('/api/stories/state/', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                'X-CSRFToken': csrf || ''
            },
            credentials: 'same-origin',
            body: JSON.stringify({ stories: payload })
        }).then(function(r) { return r.ok ? r.json() : null; }).then(function(data) {
            if (!data || !data.success || !data.stories) return;
            var changed = false;
            stories.forEach(function(s) {
                var st = data.stories[s.story_key];
                if (!st) return;
                if (typeof st.views_count !== 'undefined' && st.views_count !== s.views_count) { s.views_count = st.views_count; changed = true; }
                if (typeof st.likes_count !== 'undefined' && st.likes_count !== s.likes_count) { s.likes_count = st.likes_count; changed = true; }
                if (typeof st.liked !== 'undefined' && !!st.liked !== !!s.is_liked) { s.is_liked = !!st.liked; changed = true; }
            });
            if (changed) {
                syncStoriesJson();
                if (contentEl && stories[currentIndex]) syncStoryActions(stories[currentIndex]);
            }
        }).catch(function() {});
    }

    function sendStoryLike(s, btn) {
        if (window.PL_STORIES_APP) return;
        if (!s || !s.like_kind || !s.like_id) return;
        if (!window.user_authenticated) {
            try { pauseProgress(); } catch (e) {}
            window.location.href = '/accounts/login/';
            return;
        }
        var csrf = storyCsrf();
        if (!csrf) return;
        btn.disabled = true;
        // Чистим кэши ДО запроса: пока летит POST, пользователь может уйти
        // на деталку — переход не должен взять HTML, отрендеренный до лайка
        // (на медленной сети POST и навигация гоняются). Повторная чистка
        // после ответа закрывает префетчи, стартовавшие после первой.
        purgeCachesForStory(s);
        fetch('/api/stories/like/', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
                'X-CSRFToken': csrf
            },
            credentials: 'same-origin',
            keepalive: true,
            body: JSON.stringify({ story_key: s.story_key, like_kind: s.like_kind, like_id: s.like_id })
        }).then(function(r) {
            if (r.status === 403 || r.status === 401) {
                window.location.href = '/accounts/login/';
                return null;
            }
            return r.ok ? r.json() : null;
        }).then(function(data) {
            btn.disabled = false;
            if (!data || !data.success) return;
            // Одно событие может иметь несколько сторис — обновляем все в памяти,
            // чтобы лайк был виден при листании без перезагрузки.
            stories.forEach(function (it) {
                if (it.like_kind === s.like_kind && it.like_id === s.like_id) {
                    it.is_liked = !!data.liked;
                    if (typeof data.count !== 'undefined') it.likes_count = data.count;
                }
            });
            syncStoryActions(s);
            syncPageLikeState(s);
            syncStoriesJson();
            purgeCachesForStory(s);
            if (data.liked) {
                storyVibrate(25);
                createStoryLikeParticles(btn);
                btn.classList.remove('like-fade');
                btn.classList.add('like-burst');
                setTimeout(function() { btn.classList.remove('like-burst'); }, 400);
            } else {
                storyVibrate(10);
                btn.classList.remove('like-burst');
                btn.classList.add('like-fade');
                setTimeout(function() { btn.classList.remove('like-fade'); }, 300);
            }
        }).catch(function() { btn.disabled = false; });
    }

    function toggleSound() {
        if (!contentEl) return;
        var video = contentEl.querySelector('video.story-viewer-video');
        if (!video) return;
        video.muted = !video.muted;
        if (soundBtn) {
            var on = !video.muted;
            soundBtn.classList.toggle('sound-on', on);
            soundBtn.setAttribute('aria-label', on ? 'Выключить звук' : 'Включить звук');
            soundBtn.innerHTML = on ? SOUND_ON_SVG : SOUND_OFF_SVG;
        }
    }

    function openStoryViewer(index) {
        // Сюда приходит индекс, уже разрешённый по стабильному story_key
        // тайла (см. findStoryIndex в обработчике клика): позиция в массиве
        // обязана указывать именно на ту сторис, по которой тапнули.
        // Доверяем только проверенному индексу — «поиск ключа по индексу
        // в том же массиве» прежней версии всегда находил сам себя и от
        // рассинхрона не защищал.
        currentIndex = Math.max(0, Math.min(index, stories.length - 1));

        var themeMetas = document.querySelectorAll('meta[name="theme-color"]');
        originalTheme = themeMetas.length ? Array.prototype.map.call(themeMetas, function (m) { return m.getAttribute('content'); }).join('|') : null;
        themeMetas.forEach(function (m) { m.setAttribute('content', '#000001'); });
        var statusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
        originalStatusBar = statusBar ? statusBar.getAttribute('content') : null;
        if (statusBar) statusBar.setAttribute('content', 'black');
        try { document.documentElement.style.backgroundColor = '#000001'; document.body.style.backgroundColor = '#000001'; } catch (e) {}

        overlay = document.createElement('div');
        overlay.className = 'story-viewer-overlay active';
        if (stories.length <= 1) overlay.classList.add('single');

        overlay.innerHTML =
            '<div class="story-viewer-progress"></div>' +
            '<button class="story-viewer-close" aria-label="Закрыть"><svg aria-hidden="true" focusable="false" viewBox="0 0 384 512" class="story-viewer-icon"><path d="M342.6 150.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0L192 210.7 86.6 105.4c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3L146.7 256 41.4 361.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0L192 301.3l105.4 105.3c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L237.3 256l105.3-105.4z"/></svg></button>' +
            '<button class="story-viewer-sound" aria-label="Включить звук"></button>' +
            '<div class="story-viewer-card"></div>';

        document.body.appendChild(overlay);
        // Лок страницы под вьюером: html И body (iOS Safari по body
        // overflow:hidden одну страницу не держит — под сторис
        // уезжала главная). Значения восстанавливаем при закрытии.
        try {
            overlay.dataset.prevHtmlOverflow = document.documentElement.style.overflow || '';
            overlay.dataset.prevBodyOverflow = document.body.style.overflow || '';
            document.documentElement.style.overflow = 'hidden';
        } catch (e) {}
        document.body.style.overflow = 'hidden';
        // iOS Safari overflow:hidden на body не держит: страница под
        // вьюером уезжает при свайпе. Классический лок — body fixed
        // на текущем скролле, восстанавливаем при закрытии.
        try {
            var _sy = window.scrollY || 0;
            scrollLockSaved = {
                y: _sy,
                pos: document.body.style.position || '',
                top: document.body.style.top || '',
                width: document.body.style.width || ''
            };
            document.body.style.position = 'fixed';
            document.body.style.top = (-_sy) + 'px';
            document.body.style.width = '100%';
        } catch (e) {}

        progressEl = overlay.querySelector('.story-viewer-progress');
        contentEl = overlay.querySelector('.story-viewer-card');

        peekEls = [];
        if (stories.length > 1) {
            PEEK_OFFSETS.forEach(function(off) {
                var peek = document.createElement('div');
                peek.className = 'story-viewer-peek';
                peek.setAttribute('aria-label', off < 0 ? 'Предыдущая' : 'Следующая');
                peek.addEventListener('click', function(e) {
                    e.stopPropagation();
                    goToStory(off);
                });
                overlay.appendChild(peek);
                peekEls.push(peek);
            });
        }
        prevPeek = peekEls[0] || null;
        nextPeek = peekEls[1] || null;

        var segHtml = '';
        for (var i = 0; i < stories.length; i++) {
            segHtml += '<div class="story-progress-seg"><div class="story-progress-fill" data-idx="' + i + '"></div></div>';
        }
        progressEl.innerHTML = segHtml;

        overlay.querySelector('.story-viewer-close').addEventListener('click', function(e) {
            e.stopPropagation();
            closeStoryViewer();
        });

        soundBtn = overlay.querySelector('.story-viewer-sound');
        if (soundBtn) soundBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            toggleSound();
        });

        overlay.addEventListener('click', function(e) {
            var likeBtn = e.target && e.target.closest ? e.target.closest('.story-viewer-like') : null;
            if (likeBtn && contentEl && contentEl.contains(likeBtn)) {
                e.stopPropagation();
                e.preventDefault();
                sendStoryLike(stories[currentIndex], likeBtn);
                return;
            }
            if (e.target === overlay) { closeStoryViewer(); return; }
            if (isInteractive(e.target)) return;
            var rect = overlay.getBoundingClientRect();
            var x = e.clientX - rect.left;
            if (clickHitsViewerChrome(e.clientX, e.clientY)) return;
            var target = stories[currentIndex].url;
            if (stories.length > 1 && x > rect.width * 3 / 4) {
                goToStory(1);
            } else if (stories.length > 1 && x < rect.width / 4) {
                goToStory(-1);
            } else if (target) {
                if (window.PL_STORIES_NAV) {
                    closeStoryViewer();
                    window.PL_STORIES_NAV(stories[currentIndex]);
                    return;
                }
                window.location.href = target;
            }
        });

        if (stories.length > 1) {
            overlay.addEventListener('touchstart', handleTouchStart, { passive: true });
            overlay.addEventListener('touchmove', handleTouchMove, { passive: false });
            overlay.addEventListener('touchend', handleTouchEnd, { passive: true });
        }

        if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
            overlay.addEventListener('mousedown', handleMouseDown);
            document.addEventListener('mouseup', handleMouseUp);
        }

        document.addEventListener('keydown', handleKeydown);

        document.addEventListener('visibilitychange', handleVisibility);

        renderStory(0);
        refreshStoriesState();

        setTimeout(function() {
            if (stories.length > 1) startCurrentStoryTimer();
        }, 50);
    }

    function closeStoryViewer() {
        if (!overlay) return;
        // Страница под вьюером могла обновиться без перезагрузки массива
        // (PJAX-навигация кнопкой «назад» при открытом вьюере пропускает
        // resetStoriesFromPage): подтягиваем свежий JSON, чтобы следующий
        // клик не открыл чужую сторис. Просмотренное за сессию вьюера
        // исчезает из ленты сразу при закрытии.
        resyncStoriesFromPage();
        pruneViewedStories();
        clearStoryTimer();
        document.removeEventListener('keydown', handleKeydown);
        document.removeEventListener('visibilitychange', handleVisibility);
        if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
            overlay.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('mouseup', handleMouseUp);
        }
        if (stories.length > 1) {
            overlay.removeEventListener('touchstart', handleTouchStart);
            overlay.removeEventListener('touchmove', handleTouchMove);
            overlay.removeEventListener('touchend', handleTouchEnd);
        }
        var ov = overlay;
        overlay = null;
        ov.classList.add('closing');
        try {
            document.documentElement.style.overflow = ov.dataset.prevHtmlOverflow || '';
        } catch (e) {}
        document.body.style.overflow = ov.dataset.prevBodyOverflow || '';
        if (scrollLockSaved) {
            try {
                document.body.style.position = scrollLockSaved.pos;
                document.body.style.top = scrollLockSaved.top;
                document.body.style.width = scrollLockSaved.width;
                window.scrollTo(0, scrollLockSaved.y);
            } catch (e) {}
            scrollLockSaved = null;
        }
        var themeMetas2 = document.querySelectorAll('meta[name="theme-color"]');
        var origParts = (originalTheme || '').split('|');
        themeMetas2.forEach(function (m, i) { m.setAttribute('content', origParts[i] || '#ffffff'); });
        var statusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
        if (statusBar) statusBar.setAttribute('content', originalStatusBar || 'default');
        try { document.documentElement.style.backgroundColor = ''; document.body.style.backgroundColor = ''; } catch (e) {}
        originalTheme = null;
        originalStatusBar = null;
        setTimeout(function() { if (ov.parentNode) ov.parentNode.removeChild(ov); }, 280);
    }

    function clearStoryTimer() {
        if (storyTimer) {
            clearTimeout(storyTimer);
            storyTimer = null;
        }
        isPaused = false;
        pausedAt = 0;
        currentStoryMs = 0;
    }

    function startStoryTimer(duration) {
        clearStoryTimer();
        var ms = duration || getStoryDuration();
        currentStoryMs = ms;
        var fill = progressEl ? progressEl.querySelector('.story-progress-fill[data-idx="' + currentIndex + '"]') : null;
        if (fill) {
            fill.classList.add('active');
            fill.style.transition = 'none';
            fill.style.width = '0%';
            void fill.offsetWidth;
            fill.style.transition = 'width ' + ms + 'ms linear';
            fill.style.width = '100%';
        }
        storyTimer = setTimeout(function() {
            if (currentIndex >= stories.length - 1) {
                closeStoryViewer();
            } else {
                goToStory(1);
            }
        }, ms);
    }

    function startCurrentStoryTimer() {
        var s = stories[currentIndex];
        var video = contentEl ? contentEl.querySelector('video.story-viewer-video') : null;
        if (s && s.video_file && video) {
            var getDur = function () {
                return (typeof video.duration === 'number' && isFinite(video.duration) && video.duration > 0)
                    ? Math.round(video.duration * 1000) : 0;
            };
            var d = getDur();
            if (d > 0) { startStoryTimer(d); return; }

            var started = false;
            var onMeta = function () {
                if (started) return;
                started = true;
                video.removeEventListener('loadedmetadata', onMeta);
                var dd = getDur();
                startStoryTimer(dd > 0 ? dd : getStoryDuration());
            };
            video.addEventListener('loadedmetadata', onMeta);
            setTimeout(function () { if (!started) onMeta(); }, 4000);
            return;
        }
        startStoryTimer();
    }

    function goToStory(delta, animate) {
        if (!overlay) return;
        var next = currentIndex + delta;
        if (next < 0) return;
        if (next >= stories.length) { closeStoryViewer(); return; }

        currentIndex = next;
        renderStory(animate === false ? delta : 0);
        startCurrentStoryTimer();
    }

    // Данные сторис приходят из БД и внешних фидов — экранируем всё,
    // что попадает в innerHTML: текст — через esc(), URL — только
    // http(s)/относительные через safeUrl() (javascript:/data: не пройдут).
    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function safeUrl(u) {
        u = String(u || '').trim();
        if (!u) return '';
        if (/^(https?:)?\/\//i.test(u) || u.charAt(0) === '/') return u;
        return '';
    }

    function storyBadgeIcon(s) {
        var icon = 'fa-plus';
        if (s.badge_type === 'price') icon = 'fa-arrow-down';
        else if (s.badge_type === 'date') icon = 'fa-calendar-days';
        else if (s.badge_type === 'time') icon = 'fa-clock';
        else if (s.badge_type === 'promo') icon = 'fa-crown';
        else if (s.badge_type === 'discount') icon = 'fa-percent';
        else if (s.badge_type === 'cancelled') icon = 'fa-ban';
        else if (s.badge_type === 'heart') icon = 'fa-fire';
        else if (s.badge_type === 'attend') icon = 'fa-user';
        else if (s.badge_type === 'release') icon = 'fa-music';
        if (s.icon) icon = s.icon;
        return icon;
    }

    function escBgUrl(u) {
        // URL внутри CSS url('...'): HTML-сущности здесь не работают —
        // парсер CSS увидит их буквально. Процент-кодируем опасные символы.
        return String(u).replace(/\\/g, '%5C').replace(/'/g, '%27').replace(/"/g, '%22')
            .replace(/</g, '%3C').replace(/>/g, '%3E')
            .replace(/\(/g, '%28').replace(/\)/g, '%29');
    }

    function storyMediaBgHtml(url) {
        if (!url) return '';
        return '<div class="story-viewer-media-bg" style="background-image: url(\'' + escBgUrl(url) + '\')"></div>';
    }

    function storyMediaHtml(s, forPeek) {
        if (!s) return '';

        if (s.images && s.images.length > 1) {
            var collage = storyCollageHtml(s);
            if (collage) return collage;
        }
        if (s.video_file && !forPeek) {
            var coverForVideo = s.image || (s.images && s.images.length ? s.images[0] : '');
            var bg = storyMediaBgHtml(coverForVideo);
            var vf = esc(safeUrl(s.video_file));
            if (!vf) return bg;
            return bg + '<video class="story-viewer-video" autoplay muted playsinline disablepictureinpicture preload="metadata" controlslist="nodownload noplaybackrate">' +
                '<source src="' + vf + '" type="video/mp4"></video>';
        }
        if (s.video_url && !forPeek) {
            var vu = esc(safeUrl(s.video_url));
            if (!vu) return '';
            var coverForIframe = s.image || (s.images && s.images.length ? s.images[0] : '');
            var bg2 = storyMediaBgHtml(coverForIframe);
            return bg2 + '<iframe class="story-viewer-video" src="' + vu + '&amp;autoplay=1&amp;mute=1&amp;muted=1&amp;volume=0&amp;loop=1&amp;controls=0&amp;hd=0" frameborder="0" allow="autoplay" allowfullscreen></iframe>';
        }

        var cover = s.image || (s.images && s.images.length ? s.images[0] : '');
        var cu = esc(safeUrl(cover));
        if (cu) return storyMediaBgHtml(cover) + '<img src="' + cu + '" alt="" class="story-viewer-img">';
        return '';
    }

    function applyTwoImagesOrientation(collage) {
        if (!collage || collage.getAttribute('data-count') !== '2') return;
        var imgs = collage.querySelectorAll('img.story-viewer-collage-img');
        if (imgs.length !== 2) return;
        var ratios = [null, null];
        var done = 0;
        function decide() {
            if (done < 2) return;
            var r0 = ratios[0] != null ? ratios[0] : 1;
            var r1 = ratios[1] != null ? ratios[1] : 1;
            var avg = (r0 + r1) / 2;

            var horizontal = avg > 1.1;
            collage.classList.toggle('is-horizontal', horizontal);
            collage.classList.toggle('is-vertical', !horizontal);
        }
        for (var i = 0; i < 2; i++) {
            (function(idx) {
                var im = imgs[idx];
                function onReady() {
                    var w = im.naturalWidth, h = im.naturalHeight;
                    ratios[idx] = (w && h) ? w / h : 1;
                    done++;
                    decide();
                }
                if (im.complete && im.naturalWidth) {
                    onReady();
                } else {
                    im.addEventListener('load', onReady, { once: true });
                    im.addEventListener('error', function() { ratios[idx] = 1; done++; decide(); }, { once: true });
                    setTimeout(function() { if (ratios[idx] == null) { ratios[idx] = 1; done++; decide(); } }, 2500);
                }
            })(i);
        }
    }

    function storyCollageHtml(s) {
        if (!s || !s.images || !s.images.length) return null;
        var MAX = 12;
        var imgs = [];
        for (var i = 0; i < s.images.length && imgs.length < MAX; i++) {
            var u = safeUrl(s.images[i]);
            if (u) imgs.push(u);
        }
        if (imgs.length < 2) return null;
        var n = imgs.length;
        var more = s.images.length > imgs.length ? s.images.length - imgs.length : 0;
        var moreHtml = more ? '<span class="story-viewer-collage-more">+' + more + '</span>' : '';
        var bgHtml = storyMediaBgHtml(imgs[0]);

        if (n % 2 === 0) {
            var cols, rows;
            if (n === 2) { cols = 2; rows = 1; }
            else if (n === 4) { cols = 2; rows = 2; }
            else if (n === 6) { cols = 3; rows = 2; }
            else if (n === 8) { cols = 4; rows = 2; }
            else { cols = 2; rows = n / 2; }

            var extraCls = n === 2 ? ' is-vertical' : '';
            var html = '<div class="story-viewer-collage collage--grid' + extraCls + '" data-count="' + n + '" style="grid-template-columns:repeat(' + cols + ',1fr);grid-template-rows:repeat(' + rows + ',1fr);gap:3px;background:#000">';
            for (var k = 0; k < n; k++) {
                html += '<img src="' + esc(imgs[k]) + '" alt="" class="story-viewer-collage-img" decoding="async">';
            }
            return bgHtml + html + moreHtml + '</div>';
        }

        var html2 = '<div class="story-viewer-collage collage--with-large" data-count="' + n + '" style="gap:3px;background:#000">';
        html2 += '<img src="' + esc(imgs[0]) + '" alt="" class="story-viewer-collage-img collage-img--large" decoding="async">';
        if (n > 1) {
            html2 += '<div class="collage-thumbnails collage-thumbnails--' + (n-1) + '" style="gap:3px;background:#000">';
            for (var k2 = 1; k2 < n; k2++) {
                html2 += '<img src="' + esc(imgs[k2]) + '" alt="" class="story-viewer-collage-img collage-img--thumb" decoding="async">';
            }
            html2 += '</div>';
        }
        return bgHtml + html2 + moreHtml + '</div>';
    }

    function storyInfoHtml(s, forPeek) {
        var badgesHtml;

        if (s.is_batch) {
            badgesHtml = '<span class="story-viewer-badge story-viewer-badge--added"><i class="fas fa-plus"></i> Добавлены события</span>';
        } else if (s.badges && s.badges.length) {

            if (s.badges.length === 2 && s.badges[0].text === s.badges[1].text && (s.badges[0].text === 'Добавлен концерт' || s.badges[0].text === 'Добавлено событие')) {
                badgesHtml = '<span class="story-viewer-badge story-viewer-badge--added"><i class="fas fa-plus"></i> Добавлены события</span>';
            } else {
                badgesHtml = '<div class="story-viewer-badges">' + s.badges.map(function(b) {
                    return '<span class="story-viewer-badge story-viewer-badge--' + esc(b.type) + '"><i class="fas ' + esc(b.icon || 'fa-plus') + '"></i> ' + esc(b.text) + '</span>';
                }).join('') + '</div>';
            }
        } else {
            badgesHtml = '<span class="story-viewer-badge story-viewer-badge--' + esc(s.badge_type) + '"><i class="fas ' + esc(storyBadgeIcon(s)) + '"></i> ' + esc(s.badge_text) + '</span>';
        }
        var platformHtml = '';
        if (s.platform_links && s.platform_links.length) {
            platformHtml = '<div class="story-viewer-platforms">' + s.platform_links.map(function(pl) {
                var icon = 'fa-solid fa-music';
                if (pl.key === 'vk') icon = 'fa-brands fa-vk';
                else if (pl.key === 'yandex') icon = 'fa-brands fa-yandex';
                else if (pl.key === 'spotify') icon = 'fa-brands fa-spotify';
                else if (pl.key === 'kion') icon = 'fa-solid fa-headphones-simple';
                else if (pl.key === 'apple') icon = 'fa-brands fa-apple';
                var href = esc(safeUrl(pl.url));
                var label = esc(pl.label || pl.key);
                var pkey = esc(pl.key);
                return '<a href="' + href + '" target="_blank" rel="noopener" class="story-viewer-platform story-viewer-platform--' + pkey + '" title="' + label + '" aria-label="' + label + '"><i class="' + icon + '"></i></a>';
            }).join('') + '</div>';
        }
        var usersHtml = '';
        if (s.users && s.users.length) {
            usersHtml = '<div class="story-viewer-users">' + s.users.map(function(u) {
                var ua = esc(safeUrl(u.avatar));
                return '<div class="story-viewer-user"><span class="story-viewer-avatar' + (ua ? '' : ' story-viewer-avatar--placeholder') + '">' +
                    (ua ? '<img src="' + ua + '" alt="">' : '<i class="fas fa-user"></i>') +
                    '</span><span class="story-viewer-user-name"></span></div>';
            }).join('') + '</div>';
        } else if (s.user_name) {
            var ua2 = esc(safeUrl(s.user_avatar));
            usersHtml = '<div class="story-viewer-user"><span class="story-viewer-avatar' + (ua2 ? '' : ' story-viewer-avatar--placeholder') + '">' +
                (ua2 ? '<img src="' + ua2 + '" alt="">' : '<i class="fas fa-user"></i>') +
                '</span><span class="story-viewer-user-name"></span></div>';
        }
        return (forPeek ? '' : '<div class="story-viewer-actions story-viewer-actions--info">' + storyViewsHtml(s) + storyTicketInlineHtml(s) + storyLikeBtnHtml(s) + '</div>') +
            badgesHtml +
            '<h3 class="story-viewer-title"></h3>' +
            '<p class="story-viewer-meta"></p>' +
            '<div class="story-viewer-tags"></div>' +
            platformHtml +
            usersHtml;
    }

    function fillStoryText(el, s) {
        var t = el.querySelector('.story-viewer-title');
        if (t) t.textContent = s.title;
        var m = el.querySelector('.story-viewer-meta');
        if (m) m.textContent = s.meta || '';
        var tagsEl = el.querySelector('.story-viewer-tags');
        if (tagsEl) {
            if (s.tags && s.tags.length) {
                s.tags.forEach(function(tag) {
                    var chip = document.createElement('span');
                    chip.className = 'story-viewer-tag';
                    chip.textContent = tag;
                    tagsEl.appendChild(chip);
                });
            } else {
                tagsEl.style.display = 'none';
            }
        }
        var nameEls = el.querySelectorAll('.story-viewer-user-name');
        if (nameEls.length) {
            if (s.users && s.users.length) {
                s.users.forEach(function(u, idx) {
                    if (nameEls[idx]) nameEls[idx].textContent = u.name;
                });
            } else if (s.user_name) {
                nameEls[0].textContent = s.user_name;
            }
        }
    }

    function storyTicketLabel(s, short) {
        // Короткий текст кнопки: просто «Выбрать билеты», при снижении цены —
        // «<s>старая</s> новая» как в слайдере снижения цен.
        var price = parseInt(s.ticket_price, 10);
        var old = parseInt(s.ticket_price_old, 10);
        function fmt(v) { return v.toLocaleString('ru-RU'); }
        if (old > 0 && price > 0 && old > price) {
            return '<s>' + fmt(old) + ' руб.</s> ' + fmt(price) + ' руб.';
        }
        return 'Выбрать билеты';
    }

    var TICKET_LOGOS = {
        mts: {src: '/static/img/mts.webp', alt: 'MTS Live'},
        yandex: {src: '/static/img/yandex_afisha.svg', alt: 'Яндекс Афиша'},
        afisha: {src: '/static/img/afisha.svg', alt: 'Афиша'},
        ticketland: {src: '/static/img/ticketland.svg', alt: 'Ticketland'},
        kassir: {src: '/static/img/kassir.svg', alt: 'KASSIR.RU'},
        qtickets: {src: '/static/img/qtickets.svg', alt: 'Qtickets'},
        tbank: {src: '/static/img/tbank.svg', alt: 'Т-Афиша'}
    };

    // Яндекс-ссылки монетизируются только промокодами — вместо афиши
    // ведём на детальную страницу концерта, где блок промокодов.
    function storyTicketIsDetail(s) {
        return s.ticket_type === 'yandex' && !!s.url;
    }

    function storyTicketHref(s) {
        return storyTicketIsDetail(s) ? s.url : s.tickets;
    }

    function storyTicketIconHtml(s) {
        var meta = TICKET_LOGOS[s.ticket_type];
        if (meta) {
            return '<img src="' + apiAbs(meta.src) + '" alt="' + meta.alt + '" class="story-viewer-ticket-logo">';
        }
        return '<i class="fa-solid fa-ticket story-viewer-ticket-logo story-viewer-ticket-icon"></i>';
    }

    function storyTicketBtnHtml(s, forPeek) {
        // Брендированная кнопка покупки билетов поверх картинки,
        // внизу по центру — как кнопка в галереях. Бренд — по фактической
        // цели ссылки (ticket_type с сервера: yandex/afisha/ticketland/mts/other).
        // Цвет и логотип — бренд продавца, текст — цена:
        // «Купить билет от <новая цена>». На мобильных скрыта —
        // там вместо неё компактная кнопка в ряду действий.
        if (forPeek) return '';
        if (!s || !s.tickets || !s.ticket_type) return '';
        if (!(parseInt(s.ticket_price, 10) > 0)) return '';
        var href = esc(safeUrl(storyTicketHref(s)));
        if (!href) return '';
        var label = storyTicketLabel(s, false);
        var type = TICKET_LOGOS[s.ticket_type] ? s.ticket_type : 'other';
        return '<a href="' + href + '" target="_blank" rel="noopener sponsored" class="story-viewer-ticket-btn story-viewer-ticket-btn--overlay story-viewer-ticket-btn--' + type + '" data-story-ticket="1">' +
            storyTicketIconHtml(s) +
            '<span>' + label + '</span></a>';
    }

    function storyTicketInlineHtml(s) {
        // Компактная кнопка для смартфонов: встраивается в ряд действий
        // между лайком и просмотрами. Текст короткий: «Купить от <цена>».
        if (!s || !s.tickets || !s.ticket_type) return '';
        if (!(parseInt(s.ticket_price, 10) > 0)) return '';
        var href = esc(safeUrl(storyTicketHref(s)));
        if (!href) return '';
        var label = storyTicketLabel(s, true);
        var type = TICKET_LOGOS[s.ticket_type] ? s.ticket_type : 'other';
        return '<a href="' + href + '" target="_blank" rel="noopener sponsored" class="story-viewer-ticket-btn story-viewer-ticket-btn--inline story-viewer-ticket-btn--' + type + '" data-story-ticket="1">' +
            storyTicketIconHtml(s) + '<span>' + label + '</span></a>';
    }

    function buildStoryMarkup(s, forPeek) {
        return '<div class="story-viewer-media">' +
                storyMediaHtml(s, forPeek) +
                '<span class="story-viewer-media-shade"></span>' +
                (forPeek ? '' : '<div class="story-viewer-actions story-viewer-actions--media">' + storyViewsHtml(s) + storyLikeBtnHtml(s) + '</div>') +
                storyTicketBtnHtml(s, forPeek) +
            '</div>' +
            '<div class="story-viewer-info">' +
                storyInfoHtml(s, forPeek) +
            '</div>';
    }

    function renderPeeks() {
        peekEls.forEach(function(el, i) {
            var off = PEEK_OFFSETS[i];
            var idx = currentIndex + off;
            var story = (idx >= 0 && idx < stories.length) ? stories[idx] : null;
            if (!story) {
                el.classList.add('hidden');
                el.innerHTML = '';
                el.style.transform = '';
                el.style.opacity = '';
                el.style.filter = '';
                return;
            }
            el.classList.remove('hidden');
            el.innerHTML = buildStoryMarkup(story, true);
            fillStoryText(el, story);
            var peekCollage = el.querySelector('.story-viewer-collage[data-count="2"]');
            if (peekCollage) applyTwoImagesOrientation(peekCollage);
            el.style.opacity = '';
            el.style.filter = '';
            positionPeek(el, off);
        });
    }

    function positionPeek(el, off) {
        var card = contentEl;
        var cardW = card ? card.offsetWidth : 460;
        var vw = window.innerWidth;
        var gap = 30;

        var avail = Math.max(0, vw / 2 - cardW / 2 - gap - 16);
        var peekW = Math.min(170, cardW * 0.44, avail);
        var scale = peekW / cardW;

        var slot = cardW / 2 + gap + peekW / 2;
        el.style.transform = 'translate(-50%, -50%) translateX(' + (off * slot) + 'px) scale(' + scale.toFixed(4) + ')';
    }

    function preloadNeighborStories() {
        [-1, 1].forEach(function (off) {
            var ns = stories[currentIndex + off];
            if (!ns) return;
            var srcs = [];
            if (ns.image) srcs.push(ns.image);
            if (ns.images && ns.images.length) srcs.push(ns.images[0]);
            srcs.forEach(function (src) {
                var cu = safeUrl(src);
                if (cu) { var im = new Image(); im.src = cu; }
            });
        });
    }

    function renderStory(direction) {
        var s = stories[currentIndex];
        if (!s) {
            if (progressEl) progressEl.innerHTML = '';
            if (contentEl) contentEl.innerHTML = '<div class="story-viewer-info"><p class="story-viewer-meta">Нет данных</p></div>';
            return;
        }

        if (progressEl) {
            progressEl.querySelectorAll('.story-progress-fill').forEach(function(fill) {
                var idx = parseInt(fill.dataset.idx, 10);
                if (idx < currentIndex) {
                    fill.classList.remove('active');
                    fill.style.transition = 'none';
                    fill.style.width = '100%';
                } else if (idx === currentIndex) {
                    fill.classList.add('active');
                    fill.style.transition = 'none';
                    fill.style.width = '0%';
                } else {
                    fill.classList.remove('active');
                    fill.style.transition = 'none';
                    fill.style.width = '0%';
                }
            });
        }

        if (!contentEl) return;

        if (direction !== 0) {
            contentEl.style.transition = 'none';
            contentEl.style.transform = 'translateX(' + (direction * 100) + '%)';
            contentEl.style.opacity = '0.4';
            requestAnimationFrame(function() {
                contentEl.style.transition = 'transform 0.22s ease-out, opacity 0.22s ease-out';
                contentEl.style.transform = 'translateX(0)';
                contentEl.style.opacity = '1';
            });
        } else {
            contentEl.style.transition = 'none';
            contentEl.style.transform = 'translateX(0)';
            contentEl.style.opacity = '1';
        }

        contentEl.innerHTML = buildStoryMarkup(s, false);
        preloadNeighborStories();

        (function orientMain() {
            var coll = contentEl.querySelector('.story-viewer-collage[data-count="2"]');
            if (coll) applyTwoImagesOrientation(coll);
        })();

        (function classifyMedia() {
            var mEl = contentEl.querySelector('.story-viewer-media');
            if (!mEl) return;
            function applyAspect(w, h, isVideo) {
                mEl.classList.remove('is-vertical', 'is-square', 'is-wide', 'is-vertical-clip');
                if (!w || !h) return;
                var ratio = w / h;

                if (isVideo && h > w * 1.15) {
                    mEl.classList.add('is-vertical-clip');
                    return;
                }
                if (ratio < 0.85) mEl.classList.add('is-vertical');
                else if (ratio > 1.15) mEl.classList.add('is-wide');
                else mEl.classList.add('is-square');
            }
            var img = mEl.querySelector('img.story-viewer-img');
            var vid = mEl.querySelector('video.story-viewer-video');
            var ifr = mEl.querySelector('iframe.story-viewer-video');
            if (mEl.querySelector('.story-viewer-collage')) {

                var cImgs = mEl.querySelectorAll('.story-viewer-collage-img');

                if (cImgs.length >= 3) mEl.classList.add('is-vertical');
                else mEl.classList.add('is-square');
                return;
            }
            if (img) {
                if (img.complete && img.naturalWidth) {
                    applyAspect(img.naturalWidth, img.naturalHeight, false);
                } else {
                    img.addEventListener('load', function onLoad() {
                        img.removeEventListener('load', onLoad);
                        applyAspect(img.naturalWidth, img.naturalHeight, false);
                    });

                }
            } else if (vid) {
                var doVid = function() { applyAspect(vid.videoWidth, vid.videoHeight, true); };
                if (vid.videoWidth) doVid();
                else vid.addEventListener('loadedmetadata', function onMeta() {
                    vid.removeEventListener('loadedmetadata', onMeta);
                    doVid();
                });
            } else if (ifr) {

                mEl.classList.remove('is-vertical', 'is-square', 'is-wide', 'is-vertical-clip');
                mEl.classList.add('is-wide');
            }
        })();

        var mediaEl = contentEl.querySelector('.story-viewer-media');
        mediaEl.style.cursor = 'pointer';
        mediaEl.addEventListener('click', function(e) {
            if (e.target && e.target.closest && (e.target.closest('.story-viewer-like') || e.target.closest('a'))) return;
            e.stopPropagation();
            if (clickHitsViewerChrome(e.clientX, e.clientY)) return;
            var rect = mediaEl.getBoundingClientRect();
            var x = e.clientX - rect.left;
            var w = rect.width;
            if (x > w * 3 / 4) {
                goToStory(1);
            } else if (x < w / 4) {
                goToStory(-1);
            } else {
                window.location.href = s.url;
            }
        });

        var storyVideo = contentEl.querySelector('video.story-viewer-video');
        if (soundBtn) {
            if (storyVideo) {
                storyVideo.muted = true;
                soundBtn.style.display = 'flex';
                soundBtn.classList.remove('sound-on');
                soundBtn.setAttribute('aria-label', 'Включить звук');
                soundBtn.innerHTML = SOUND_OFF_SVG;
            } else {
                soundBtn.style.display = 'none';
            }
        }

        fillStoryText(contentEl, s);

        syncStoryActions(s);
        registerStoryView(s);
        markStoryTileViewed(currentIndex, s);

        renderPeeks();

        var next = stories[currentIndex + 1];
        if (next && next.image) {
            var pre = new Image();
            pre.src = next.image;
        }
        var next2 = stories[currentIndex + 2];
        if (next2 && next2.image) {
            var pre2 = new Image();
            pre2.src = next2.image;
        }
    }

    var touchStartX = 0, touchStartY = 0, touchMoveX = 0, touchMoveY = 0, swipeDirection = null;

    function handleTouchStart(e) {
        touchStartX = e.changedTouches[0].screenX;
        touchStartY = e.changedTouches[0].screenY;
        touchMoveX = 0; touchMoveY = 0;
        swipeDirection = null;

        pauseProgress();
    }

    function handleTouchMove(e) {
        if (!touchStartX) return;
        touchMoveX = e.changedTouches[0].screenX;
        touchMoveY = e.changedTouches[0].screenY;
        var diffX = Math.abs(touchMoveX - touchStartX);
        var diffY = Math.abs(touchMoveY - touchStartY);

        if (!swipeDirection && (diffX > 10 || diffY > 10)) {
            swipeDirection = diffX > diffY ? 'horizontal' : 'vertical';
        }

        if (swipeDirection === 'horizontal') {
            // Страница под вьюером не должна уезжать уже в начале жеста,
            // до порога анимации.
            e.preventDefault();
            if (contentEl) {
                contentEl.style.transition = 'none';
                contentEl.style.transform = 'translateX(' + (touchMoveX - touchStartX) + 'px)';
            }
        } else if (swipeDirection === 'vertical') {
            e.preventDefault();
            if (contentEl) {
                contentEl.style.transition = 'none';
                contentEl.style.transform = 'translateY(' + (touchMoveY - touchStartY) + 'px)';
                contentEl.style.opacity = Math.max(0.3, 1 - (touchMoveY - touchStartY) / 300);
            }
        }
    }

    function handleTouchEnd(e) {
        if (!touchStartX) return;
        var endX = e.changedTouches[0].screenX;
        var endY = e.changedTouches[0].screenY;
        var diffX = touchStartX - endX;
        var diffY = endY - touchStartY;

        if (swipeDirection === 'horizontal' && Math.abs(diffX) > SWIPE_THRESHOLD) {
            var dir = diffX > 0 ? 1 : -1;
            if (contentEl) {
                contentEl.style.transition = 'transform 0.18s ease-out';
                contentEl.style.transform = 'translateX(' + (dir * -100) + '%)';
            }
            setTimeout(function() { goToStory(dir, false); }, 150);
        } else if (swipeDirection === 'vertical' && diffY > SWIPE_THRESHOLD * 1.5) {
            if (contentEl) {
                contentEl.style.transition = 'transform 0.28s ease-out, opacity 0.28s ease-out';
                contentEl.style.transform = 'translateY(100%)';
                contentEl.style.opacity = '0';
            }
            setTimeout(function() { closeStoryViewer(); }, 180);
        } else if (contentEl) {
            contentEl.style.transition = 'transform 0.2s ease-out, opacity 0.2s ease-out';
            contentEl.style.transform = 'translateX(0) translateY(0)';
            contentEl.style.opacity = '1';
            // Продолжаем только несработавший жест (тап/дожатие): после
            // листалки/закрытия таймер выставляет goToStory/closeStoryViewer,
            // конкурирующий resume-таймер здесь запрещён — он двоил переходы.
            resumeProgress();
        }

        touchStartX = 0; touchStartY = 0; touchMoveX = 0; touchMoveY = 0; swipeDirection = null;
    }

    function handleMouseDown() {
        pauseProgress();
    }

    function handleMouseUp() {
        resumeProgress();
    }

    function pauseProgress() {
        if (!overlay || isPaused || stories.length <= 1) return;
        var fill = progressEl ? progressEl.querySelector('.story-progress-fill[data-idx="' + currentIndex + '"]') : null;
        if (!fill) return;
        var pct = fill.getBoundingClientRect().width / fill.parentElement.getBoundingClientRect().width;
        // Сторисов бывает 200+: сегменты прогресса схлопываются в 0 и pct
        // становится NaN/Infinity. Такое значение нельзя запоминать: resume
        // посчитает remaining=NaN и таймер выстрелит мгновенно — каждый тап
        // и свайп будет двоить переходы. В этом случае паузу просто не ставим.
        if (!isFinite(pct)) return;
        isPaused = true;
        pausedAt = pct;
        clearTimeout(storyTimer);
        fill.style.transition = 'none';
        fill.style.width = (pct * 100) + '%';
    }

    function resumeProgress() {
        if (!overlay || !isPaused) return;
        isPaused = false;
        var fill = progressEl ? progressEl.querySelector('.story-progress-fill[data-idx="' + currentIndex + '"]') : null;
        if (!fill) { pausedAt = 0; return; }
        var remaining = Math.max(200, (1 - pausedAt) * (currentStoryMs || getStoryDuration()));
        // Страховка от битого pausedAt (NaN/Infinity): такой таймер стреляет
        // сразу и двоит переходы. См. guard в pauseProgress.
        if (!isFinite(remaining)) { pausedAt = 0; return; }
        pausedAt = 0;
        fill.style.transition = 'width ' + remaining + 'ms linear';
        fill.style.width = '100%';
        storyTimer = setTimeout(function() {
            if (currentIndex >= stories.length - 1) { closeStoryViewer(); } else { goToStory(1); }
        }, remaining);
    }

    function handleVisibility() {
        if (document.hidden) {
            pauseProgress();
        } else {
            resumeProgress();
        }
    }

    function handleKeydown(e) {
        if (!overlay) return;
        if (e.key === 'Escape') { closeStoryViewer(); }
        else if (e.key === 'ArrowLeft') { goToStory(-1); }
        else if (e.key === 'ArrowRight') { goToStory(1); }
    }

    function findStoryIndex(key, tileUrl, fallbackIdx) {
        // Разрешает тайл в позицию массива по стабильному story_key, а не по
        // data-story-index. Индекс хрупок: новая сторис сверху, переупорядочивание
        // просмотренных или PJAX-подмена DOM сдвигают позиции — и клик открывает
        // чужую сторис. Поиск идёт только по уже загруженному массиву,
        // дополнительных запросов (и нагрузки на базу) нет.
        if (key) {
            var first = -1;
            for (var k = 0; k < stories.length; k++) {
                if (stories[k] && stories[k].story_key === key) {
                    if (first < 0) first = k;
                    // На старых закэшированных страницах ключи могли
                    // дублироваться — различаем такие по ссылке тайла.
                    if (!tileUrl || stories[k].url === tileUrl) return k;
                }
            }
            if (first >= 0) return first;
            // Ключ у тайла есть, но в массиве его нет: массив устарел
            // (новая сторис в DOM) или сторис выпала из лимита.
            // Позиционный fallback здесь ЗАПРЕЩЁН — он открывал чужую
            // сторис (ту, что раньше стояла на этом индексе).
            // Возвращаем -1: вызывающий сначала попробует подтянуть свежий
            // JSON со страницы, а если не выйдет — отпустит клик, и браузер
            // перейдёт по ссылке тайла на правильное событие.
            return -1;
        }
        if (typeof fallbackIdx === 'number' && !isNaN(fallbackIdx) &&
            fallbackIdx >= 0 && fallbackIdx < stories.length) return fallbackIdx;
        return -1;
    }

    document.addEventListener('click', function(e) {
        if (!e.target || !e.target.closest) return;
        var tile = e.target.closest('.feed-story');
        if (!tile) return;
        var rawIdx = parseInt(tile.getAttribute('data-story-index'), 10);
        var key = tile.getAttribute('data-story-key') || null;
        var href = tile.getAttribute('href') || null;
        var idx = findStoryIndex(key, href, rawIdx);
        if (idx < 0 && key) {
            // Возможно, массив просто устарел, а свежий JSON уже на
            // странице (рендерится вместе с тайлами): подтягиваем и
            // ищем ещё раз — без единого запроса к серверу.
            if (resyncStoriesFromPage()) idx = findStoryIndex(key, href, rawIdx);
        }
        // Сторис нет в массиве (например, выпала из лимита после обновления
        // данных) — лучше перейти по ссылке тайла, чем открыть чужую сторис.
        if (idx < 0) return;
        e.preventDefault();
        e.stopPropagation();
        openStoryViewer(idx);
    }, true);

    resetStoriesFromPage();
})();
