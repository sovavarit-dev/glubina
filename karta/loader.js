// Загружает авторский контент из Yandex Cloud:
//  — в Telegram — по подписи Telegram (karta-api);
//  — на сайте / с ярлыка на телефоне — по сессии, полученной через бота (karta-bot, action "content");
//  — в браузере у Насти — по ключу предпросмотра из ссылки (?key=...).
(async function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  const api = window.KARTA_API, bot = window.KARTA_BOT, botName = window.KARTA_BOT_NAME || "karta_glubini_bot";
  const ls = { get: (k) => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} } };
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

  // ---- сайт без Telegram: вход через бота ----
  if (!inTg && !key && bot) {
    const sess = ls.get("karta-session");
    if (!sess) return showLogin();
    headers["X-Session"] = sess;
    window.KARTA_WEB_USER = { first_name: ls.get("karta-session-name") };
    try {
      const r = await fetch(bot, { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers), body: JSON.stringify({ action: "content" }) });
      if (r.status === 401) { ls.set("karta-session", ""); return showLogin("Вход устарел, войди еще раз."); }
      if (r.status === 403) return showLogin("Приложение пока открыто не всем. Напишем в боте, когда можно будет зайти.");
      if (r.ok) window.CONTENT = await r.json();
    } catch (e) { /* нет сети — остаемся на сохраненном */ }
    window.KARTA_HEADERS = headers;
    return window.startApp();
  }

  window.KARTA_HEADERS = headers; // для проводника
  if (api && Object.keys(headers).length) {
    try {
      const r = await fetch(api, { headers });
      if (r.ok) window.CONTENT = await r.json();
    } catch (e) { /* остаемся на заглушках */ }
  }
  window.startApp();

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
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone;
    const hint = standalone ? "" : ios
      ? "Чтобы открывать с экрана телефона: в Safari нажми «Поделиться» → «На экран Домой»."
      : "Чтобы открывать с экрана телефона: в Chrome нажми ⋮ → «Добавить на главный экран».";
    // вход по коду: 1) выбрать, где получить код (Telegram, скоро MAX); 2) вставить код. Шаг 2 помнится 10 минут.
    let step = 1; try { if (Date.now() - Number(ls.get("karta-code-step") || 0) < 10 * 60000) step = 2; } catch (e) {}
    const tgLink = "https://t.me/" + botName + "?start=vhod";
    const draw = (msg) => {
      app.innerHTML = `<section class="login">
        <img class="login-i" src="img/icon-512.png" alt="">
        <h1>Карта Глубины</h1>
        ${step === 1 ? `<p class="login-t">Вход по коду. Бот пришлет его за секунду, а вход сохранится на этом устройстве. Твои записи из Telegram откроются и здесь.</p>
          ${msg ? `<p class="login-n">${msg}</p>` : ""}
          <button class="login-b" id="ltg">Получить код в Telegram</button>
          <button class="login-b login-b2" disabled>Получить код в MAX · скоро</button>
          <button class="login-l" id="lhave">У меня уже есть код</button>`
        : `<p class="login-t">Вставь код из бота. Он выглядит так: AB3K-9MZQ и действует 10 минут.</p>
          ${msg ? `<p class="login-n">${msg}</p>` : ""}
          <form class="login-c" id="lcf">
            <input class="login-in" id="lcode" placeholder="Код из бота" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="12">
            <button class="login-b" type="submit">Войти</button>
          </form>
          <a class="login-l" id="lagain" href="${tgLink}" target="_blank" rel="noopener">Получить новый код в Telegram</a>
          <button class="login-l" id="lback">Назад</button>`}
        ${hint ? `<p class="login-h">${hint}</p>` : ""}
      </section>`;
      const toStep2 = () => { step = 2; ls.set("karta-code-step", String(Date.now())); draw(); setTimeout(() => { const f = document.getElementById("lcode"); if (f) f.focus(); }, 50); };
      if (step === 1) {
        document.getElementById("ltg").onclick = () => { const w = window.open(tgLink, "_blank"); if (!w) location.href = tgLink; toStep2(); };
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
