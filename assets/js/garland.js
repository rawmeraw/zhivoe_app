(function () {
    'use strict';

    // Гирлянда под хедером мини-аппа: сезон 24 декабря — 10 января
    // (Asia/Yekaterinburg, UTC+5 без перехода на летнее время) — как
    // garland_season на сайте. Вне сезона ничего не делает.
    // В сезоне: html.pl-season (показывает гирлянду + сдвигает контент
    // на --garland-h), логотип меняется на ёлку.
    // loading-состояние берём из перехвата window.fetch: пока есть
    // незавершённые запросы — .is-loading (бегущая волна), иначе
    // выбранный режим простоя; гирлянда при этом не пропадает.
    //
    // Как на сайте: клик по гирлянде переключает режим простоя
    // (всполохи / волна / шаг / дождь), выбор и выключение — в
    // localStorage; ×-кнопка справа убирает гирлянду в простое
    // (при загрузке она всё равно показывается как лоадер).

    var STORAGE_KEY = 'pl_garland_off';
    var MODE_KEY = 'pl_garland_mode';
    var SEG_W = 144;
    var COLORS = 5;

    var MODES = [
        { cls: '', label: 'всполохи' },
        { cls: 'pl-garland--wave', label: 'волна' },
        { cls: 'pl-garland--step', label: 'шаг' },
        { cls: 'pl-garland--rain', label: 'дождь' }
    ];

    var WIRE_D = 'M0 5 C 18 5 54 15 72 15 C 90 15 126 5 144 5';
    var LAMP_X = [16, 42, 72, 102, 128];
    var LAMP_Y = [6.5, 11.1, 15, 11.1, 6.5];
    var DEFS =
        '<defs><radialGradient id="pl-garland-glow">' +
        '<stop offset="0" stop-color="currentColor" stop-opacity="0.75"></stop>' +
        '<stop offset="0.45" stop-color="currentColor" stop-opacity="0.28"></stop>' +
        '<stop offset="1" stop-color="currentColor" stop-opacity="0"></stop>' +
        '</radialGradient></defs>';

    function inSeason() {
        var d = new Date(Date.now() + 5 * 3600 * 1000);
        var m = d.getUTCMonth();
        var day = d.getUTCDate();
        return (m === 11 && day >= 24) || (m === 0 && day <= 10);
    }

    if (!inSeason()) return;

    function readStore(key) {
        try { return window.localStorage.getItem(key); } catch (e) { return null; }
    }

    function writeStore(key, value) {
        try { window.localStorage.setItem(key, value); } catch (e) {}
    }

    // Детерминированный «рандом» — рисунок не прыгает при пересборке.
    function hash(i) {
        var x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
        return x - Math.floor(x);
    }

    document.documentElement.classList.add('pl-season');

    // Логотип — ёлка в круге (та же картинка, что на сайте)
    try {
        var logos = document.querySelectorAll('.pl-logo__img');
        for (var i = 0; i < logos.length; i++) logos[i].src = './assets/img/logo-ny.png';
    } catch (e) { console.warn('garland logo', e); }

    function init() {
        var root = document.getElementById('pl-garland');
        if (!root) return;

        var lights = document.createElement('div');
        lights.className = 'pl-garland__lights';
        root.appendChild(lights);

        var toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'pl-garland-toggle';
        document.body.appendChild(toggle);

        // Гирлянда интерактивна (клик — режимы), снимаем aria-hidden
        root.removeAttribute('aria-hidden');
        root.setAttribute('role', 'button');
        root.setAttribute('tabindex', '0');

        var isOff = readStore(STORAGE_KEY) === '1';
        var mode = parseInt(readStore(MODE_KEY), 10);
        if (!(mode >= 0 && mode < MODES.length)) mode = 0;
        var loading = false;
        var pending = 0;
        var hideTimer = null;
        var segCount = 0;

        function build() {
            var width = window.innerWidth || document.documentElement.clientWidth || 390;
            var count = Math.max(1, Math.ceil(width / SEG_W) + 1);
            if (count === segCount) return;
            segCount = count;
            var parts = [];
            var lampIndex = 0;
            var colorIndex = 0;
            var total = count * LAMP_X.length;
            for (var s = 0; s < count; s++) {
                var lamps = [];
                for (var l = 0; l < LAMP_X.length; l++) {
                    var color = (colorIndex++ % COLORS) + 1;
                    var dur = (9 + hash(lampIndex) * 5).toFixed(2);
                    var delay = (-hash(lampIndex + 100) * dur).toFixed(2);
                    var pos = total > 1 ? (lampIndex / (total - 1)).toFixed(4) : 0;
                    var cy = LAMP_Y[l] + 4.4;
                    lamps.push(
                        '<g class="pl-garland__lamp" style="color:var(--pl-garland-' + color + ')' +
                        ';--pl-garland-pos:' + pos + ';--pl-garland-dur:' + dur + 's;--pl-garland-delay:' + delay + 's">' +
                        '<rect class="pl-garland__cap" x="' + (LAMP_X[l] - 1.5) + '" y="' + (LAMP_Y[l] - 0.6) + '" width="3" height="2.4" rx="0.8"></rect>' +
                        '<circle class="pl-garland__halo" cx="' + LAMP_X[l] + '" cy="' + cy + '" r="8"></circle>' +
                        '<circle class="pl-garland__bulb" cx="' + LAMP_X[l] + '" cy="' + cy + '" r="3.4"></circle>' +
                        '<circle class="pl-garland__veil" cx="' + LAMP_X[l] + '" cy="' + cy + '" r="3.4"></circle>' +
                        '</g>'
                    );
                    lampIndex++;
                }
                parts.push(
                    '<svg class="pl-garland__seg" viewBox="0 0 144 26" xmlns="http://www.w3.org/2000/svg" focusable="false">' +
                    (s === 0 ? DEFS : '') +
                    '<path class="pl-garland__wire" d="' + WIRE_D + '"></path>' +
                    lamps.join('') +
                    '</svg>'
                );
            }
            lights.innerHTML = parts.join('');
        }

        function apply() {
            var hideIdle = isOff && !loading;
            root.classList.toggle('is-loading', loading);
            root.classList.toggle('is-off', hideIdle);
            root.hidden = hideIdle;

            for (var i = 0; i < MODES.length; i++) {
                if (MODES[i].cls) root.classList.toggle(MODES[i].cls, i === mode);
            }

            toggle.hidden = loading;
            toggle.classList.toggle('is-off', isOff);
            var label = isOff ? 'Включить гирлянду' : 'Выключить гирлянду';
            toggle.setAttribute('aria-label', label);
            toggle.title = label;
            toggle.setAttribute('aria-pressed', isOff ? 'true' : 'false');
            toggle.textContent = isOff ? '✦' : '×';

            var modeLabel = 'Режим гирлянды: ' + MODES[mode].label + ' — нажмите, чтобы сменить';
            root.setAttribute('aria-label', modeLabel);
            root.title = modeLabel;
        }

        function cycleMode() {
            mode = (mode + 1) % MODES.length;
            writeStore(MODE_KEY, String(mode));
            apply();
        }

        root.addEventListener('click', cycleMode);
        root.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                cycleMode();
            }
        });

        toggle.addEventListener('click', function (e) {
            // × не должен заодно переключать режим
            e.stopPropagation();
            isOff = !isOff;
            writeStore(STORAGE_KEY, isOff ? '1' : '0');
            apply();
        });

        function setLoading(on) {
            if (on) {
                if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
                loading = true;
                apply();
            } else {
                // короткая задержка: цепочка быстрых запросов не стробит
                if (hideTimer) clearTimeout(hideTimer);
                hideTimer = setTimeout(function () {
                    hideTimer = null;
                    loading = false;
                    apply();
                }, 220);
            }
        }

        var api = {
            show: function () { pending++; setLoading(true); },
            hide: function () { pending = Math.max(0, pending - 1); if (!pending) setLoading(false); }
        };
        window.PlGarland = api;

        // Перехватываем fetch: любые запросы приложения включают бегущую волну
        var nativeFetch = window.fetch;
        if (typeof nativeFetch === 'function') {
            window.fetch = function () {
                api.show();
                var p;
                try {
                    p = nativeFetch.apply(this, arguments);
                } catch (e) {
                    api.hide();
                    throw e;
                }
                if (p && typeof p.then === 'function') {
                    p.then(function (r) { api.hide(); return r; },
                           function (e) { api.hide(); throw e; });
                } else {
                    api.hide();
                }
                return p;
            };
        }

        build();
        apply();
        window.addEventListener('resize', build);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
