/* Boombot — публичный адрес панели для ссылок на сайте-витрине.
 *
 * ВАЖНО: редактировать этот файл вручную не нужно.
 * 1) Укажите адрес панели в data/config.json -> "panelUrl"
 * 2) Выполните: node tools/sync-panel-url.js
 * 3) Опубликуйте папку site/ (npx surge . boombot.surge.sh)
 *
 * Если panelUrl пустой, ссылки ведут на https://boombot-production-a2806593.up.railway.app (как раньше).
 */
window.MISEVEN_PANEL_URL = "";

(function () {
  var configured = String(window.MISEVEN_PANEL_URL || '').trim().replace(/\/+$/, '');
  var base = configured || 'https://boombot-production-a2806593.up.railway.app';

  window.misevenPanelBase = base;
  window.misevenPanelUrl = function (path) {
    return base + String(path || '').replace(/^\/+/, '/');
  };

  function applyLinks() {
    var nodes = document.querySelectorAll('[data-panel-path]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      el.setAttribute('href', window.misevenPanelUrl(el.getAttribute('data-panel-path')));
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyLinks);
  } else {
    applyLinks();
  }
})();
