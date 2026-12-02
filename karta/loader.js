// Загружает авторский контент из Yandex Cloud:
//  — в Telegram — по подписи Telegram (karta-api);
//  — на сайте / с ярлыка на телефоне — по сессии, полученной через бота (karta-bot, action "content");
//  — в браузере у Насти — по ключу предпросмотра из ссылки (?key=...).
(async function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  const api = window.KARTA_API, bot = window.KARTA_BOT, botName = window.KARTA_BOT_NAME || "karta_glubini_bot";
  const ls = { get: (k) => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} } };
  // fetch с ограничением по времени: на медленном мобильном интернете не висим бесконечно
  const tfetch = (url, opt, ms) => { const c = window.AbortController ? new AbortController() : null; const t = c && setTimeout(() => c.abort(), ms || 20000); return fetch(url, Object.assign({}, opt, c ? { signal: c.signal } : {})).finally(() => t && clearTimeout(t)); };
  // копия контента на устройстве (IndexedDB): следующий запуск открывается сразу, свежая версия тянется в фоне
  const cdb = (mode, val) => new Promise((ok) => {
    try {
      const rq = indexedDB.open("karta", 1); setTimeout(() => ok(null), 2500);
      rq.onupgradeneeded = () => rq.result.createObjectStore("kv");
      rq.onerror = () => ok(null);
      rq.onsuccess = () => { try { const tx = rq.result.transaction("kv", mode ? "readwrite" : "readonly"), st = tx.objectStore("kv"); if (mode) { st.put(val, "content"); tx.oncomplete = () => ok(true); tx.onerror = () => ok(null); } else { const g = st.get("content"); g.onsuccess = () => ok(g.result || null); g.onerror = () => ok(null); } } catch (e) { ok(null); } };
    } catch (e) { ok(null); }
  });
  let key = "";
  try {
    const m = location.search.match(/[?&]key=([^&]+)/);
    if (m) { key = decodeURIComponent(m[1]); ls.set("karta-preview-key", key); history.replaceState(null, "", location.pathname + location.hash); }
    else key = ls.get("karta-preview-key");
  } catch (e) {}
  const inTg = !!(tg && tg.initData);
  const headers = {};
  if (inTg) headers["X-Telegram-Init-Data"] = tg.initData;
  if (key) headers["X-Preview-Key"] = key;

  // ---- мини-приложение в MAX: подпись MAX → сессия (каждый запуск, чтобы связка с Telegram подхватывалась сразу) ----
  const mxw = window.WebApp;
  if (!inTg && !key && bot && /[?&]src=max/.test(location.search) && mxw && mxw.initData) {
    window.KARTA_MAX = true;
    try { mxw.ready && mxw.ready(); } catch (e) {}
    try {
      const r = await tfetch(bot, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "max_login", initData: mxw.initData }) }, ls.get("karta-session") ? 8000 : 25000);
      const j = await r.json().catch(() => ({}));
      if (j.session) { ls.set("karta-session", j.session); ls.set("karta-session-name", j.name || ""); }
      else if (r.status === 403) return showLogin("Приложение пока открыто не всем.");
    } catch (e) { /* нет сети – попробуем сохраненную сессию */ }
  }
  // ---- сайт без Telegram: вход через бота ----
  if (!inTg && !key && bot) {
    const sess = ls.get("karta-session");
    if (!sess) return showLogin();
    headers["X-Session"] = sess;
    window.KARTA_WEB_USER = { first_name: ls.get("karta-session-name") };
    window.KARTA_HEADERS = headers;
    return withContent(async function load(ms) {
      const gz = typeof DecompressionStream === "function" && !ls.get("karta-nogz");
      const r = await tfetch(bot, { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers), body: JSON.stringify({ action: "content", gz: gz ? 1 : 0 }) }, ms);
      if (r.status === 401) { ls.set("karta-session", ""); showLogin("Вход устарел, войди еще раз."); return "stop"; }
      if (r.status === 403) { showLogin("Приложение пока открыто не всем. Напишем в боте, когда можно будет зайти."); return "stop"; }
      if (!r.ok) return null;
      // сжатый ответ распаковываем сами (старый сервер или прокси отдадут обычный JSON – его тоже понимаем)
      if (gz && /octet-stream/.test(r.headers.get("Content-Type") || "")) {
        try { return await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).json(); }
        catch (e) { ls.set("karta-nogz", "1"); return load(ms); } // не распаковалось – больше не просим сжатый
      }
      return await r.json();
    });
  }

  window.KARTA_HEADERS = headers; // для проводника
  if (api && Object.keys(headers).length) return withContent(async (ms) => { const r = await tfetch(api, { headers }, ms); return r.ok ? await r.json() : null; });
  window.startApp();

  // контент: есть копия на устройстве – открываем сразу и обновляем ее в фоне; нет – ждем сеть (до 30 с)
  async function withContent(load) {
    const saved = await cdb();
    if (saved && saved.cycles) {
      window.CONTENT = saved;
      try { window.startApp(); } catch (e) { cdb(1, null); window.KARTA_ERR && window.KARTA_ERR(e); return; } // копия испорчена – стираем
      try { const j = await load(60000); if (j && j !== "stop" && j.cycles) cdb(1, j); } catch (e) {}
      return;
    }
    // первый запуск: ждем до 30 с; если сеть медленнее – открываем без авторских текстов, а загрузку не обрываем (до 3 мин):
    // когда тексты придут, сохраняем их и, если человек на главном экране, тихо перезапускаем – появятся символ дня и практики
    let started = false;
    const job = load(180000).then((j) => {
      if (j === "stop" || !(j && j.cycles)) return j;
      if (!started) window.CONTENT = j;
      return cdb(1, j).then(() => { if (started && (!location.hash || location.hash === "#/")) location.reload(); return j; });
    }).catch(() => null);
    const first = await Promise.race([job, new Promise((ok) => setTimeout(() => ok("slow"), 30000))]);
    if (first === "stop") return;
    started = true;
    window.startApp();
  }

  // ---- экран входа ----
  function showLogin(note, skipIntro) {
    const app = document.getElementById("app");
    document.body.classList.add("login-on");
    // первый экран для гостя сайта – «Добро пожаловать на Глубину» с кнопкой «Нырнуть», дальше вход
    let pend = false; try { pend = Date.now() - Number(ls.get("karta-code-step") || 0) < 10 * 60000; } catch (e) {}
    if (!note && !skipIntro && !pend) {
      app.innerHTML = `<section class="login login-intro"><img class="login-i" src="img/icon-512.png" alt=""><h1>Добро пожаловать<br>на Глубину</h1><p class="login-t">Место, где можно встретиться с собой.</p><button class="login-b" id="ldive">Нырнуть</button></section>`;
      document.getElementById("ldive").onclick = () => showLogin("", true);
      return;
    }
    // вход по коду: 1) выбрать, где получить код (Telegram, скоро MAX); 2) вставить код. Шаг 2 помнится 10 минут.
    let step = 1; try { if (Date.now() - Number(ls.get("karta-code-step") || 0) < 10 * 60000) step = 2; } catch (e) {}
    const tgLink = "https://t.me/" + botName + "?start=vhod";
    const draw = (msg) => {
      app.innerHTML = `<section class="login">
        <img class="login-i" src="img/icon-512.png" alt="">
        <h1>Карта Глубины</h1>
        ${step === 1 ? `<p class="login-t">Вход по коду. Бот пришлет его за секунду, а вход сохранится на этом устройстве. Твои записи откроются и здесь.</p>
          ${msg ? `<p class="login-n">${msg}</p>` : ""}
          <button class="login-b" id="ltg">Получить код в Telegram</button>
          <button class="login-b login-b2" id="lmax">Получить код в MAX</button>
          <button class="login-l" id="lhave">У меня уже есть код</button>`
        : `<p class="login-t">Вставь код из бота Telegram или MAX. Он выглядит так: AB3K-9MZQ и действует 10 минут.</p>
          ${msg ? `<p class="login-n">${msg}</p>` : ""}
          <form class="login-c" id="lcf">
            <input class="login-in" id="lcode" placeholder="Код из бота" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12">
            <button class="login-b" type="submit">Войти</button>
          </form>
          <a class="login-l" id="lagain" href="${tgLink}" target="_blank" rel="noopener">Получить новый код в Telegram</a>
          <a class="login-l" href="https://max.ru/${window.KARTA_MAX_BOT || "id402576006541_bot"}?start=vhod" target="_blank" rel="noopener">Получить новый код в MAX</a>
          <button class="login-l" id="lback">Назад</button>`}
      </section>`;
      const toStep2 = () => { step = 2; ls.set("karta-code-step", String(Date.now())); draw(); setTimeout(() => { const f = document.getElementById("lcode"); if (f) f.focus(); }, 50); };
      if (step === 1) {
        document.getElementById("ltg").onclick = () => { const w = window.open(tgLink, "_blank"); if (!w) location.href = tgLink; toStep2(); };
        document.getElementById("lmax").onclick = () => { const ml = "https://max.ru/" + (window.KARTA_MAX_BOT || "id402576006541_bot") + "?start=vhod"; const w = window.open(ml, "_blank"); if (!w) location.href = ml; toStep2(); };
        document.getElementById("lhave").onclick = toStep2;
        return;
      }
      document.getElementById("lback").onclick = () => { step = 1; ls.set("karta-code-step", ""); draw(); };
      document.getElementById("lcf").onsubmit = async (e) => {
        e.preventDefault();
        const code = document.getElementById("lcode").value.trim();
        if (code.replace(/[^A-Za-z0-9]/g, "").length !== 8) return draw("В коде 8 знаков, например AB3K-9MZQ.");
        try {
          const r = await fetch(bot, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "login_code", code }) });
          const j = await r.json();
          if (j.session) { ls.set("karta-session", j.session); ls.set("karta-session-name", j.name || ""); ls.set("karta-code-step", ""); history.replaceState(null, "", location.pathname + "#/"); location.reload(); }
          else draw(j.error === "expired" ? "Код устарел. Получи новый в боте." : j.error === "closed" ? "Приложение пока открыто не всем." : "Код не подошел. Проверь его или получи новый.");
        } catch (err) { draw("Нет связи. Попробуй еще раз."); }
      };
    };
    draw(note);
  }
})();
