(function () {
  "use strict";

  // The installed worker serves its own core.js, even while an update waits.
  // Its dictionary and translations may also predate accent practice.
  const core = globalThis.WORD_SEARCH_CORE;
  const key = new URLSearchParams(location.hash.slice(1)).get("p");
  const lang = core?.decodePuzzleConfig(key)?.lang || "ca";
  if (core?.spellingVersion?.(true) === 4) {
    const target = new URL(lang === "ca" ? "./index.html" : `./${lang}.html`, location.href);
    target.hash = location.hash;
    location.replace(target.href);
    return;
  }

  const t = {
    ca: {
      title: "Sopa de lletres amb accents",
      checking: "Estem preparant l’actualització per jugar amb accents…",
      ready: "L’actualització està preparada. Quan hagis acabat, tanca totes les pestanyes i finestres de l’aplicació, inclosa aquesta, i torna a obrir l’enllaç de la mestra.",
      error: "Cal actualitzar l’aplicació per veure els accents. Comprova la connexió i torna-ho a provar.",
      retry: "Tornar-ho a provar",
    },
    es: {
      title: "Sopa de letras con tildes",
      checking: "Estamos preparando la actualización para jugar con tildes…",
      ready: "La actualización está preparada. Cuando hayas terminado, cierra todas las pestañas y ventanas de la aplicación, incluida esta, y vuelve a abrir el enlace de tu profe.",
      error: "Hay que actualizar la aplicación para ver las tildes. Comprueba la conexión e inténtalo de nuevo.",
      retry: "Volver a intentarlo",
    },
    en: {
      title: "Word search with accent marks",
      checking: "Preparing an update for accent practice…",
      ready: "The update is ready. When you finish, close all tabs and windows for this app, including this one. Then reopen your teacher’s link.",
      error: "This app needs an update to show accent marks. Check your connection and try again.",
      retry: "Try again",
    },
  }[lang];
  document.documentElement.lang = lang;
  document.title = t.title;
  document.querySelector("#accent-title").textContent = t.title;
  const status = document.querySelector("#accent-status");
  const retry = document.querySelector("#accent-retry");
  retry.textContent = t.retry;
  retry.addEventListener("click", () => location.reload());
  window.addEventListener("hashchange", () => location.reload());

  async function checkUpdate() {
    status.textContent = t.checking;
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration && !registration.waiting && !registration.installing) await registration.update();
      const worker = registration?.waiting || registration?.installing;
      if (worker) {
        const showState = () => {
          if (worker.state === "installed") status.textContent = t.ready;
          if (worker.state === "activated") location.reload();
          if (worker.state === "redundant") {
            status.textContent = t.error;
            retry.hidden = false;
          }
        };
        worker.addEventListener("statechange", showState);
        showState();
        return;
      }
    } catch { /* Leave the shared link and the active class intact. */ }
    status.textContent = t.error;
    retry.hidden = false;
  }
  void checkUpdate();
})();
