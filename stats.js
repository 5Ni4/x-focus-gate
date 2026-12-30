// Shared by the service worker, the popup, and X's isolated content script.
const XFocusStats = (() => {
  "use strict";

  function dayKey(offset = 0) {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    const pad = n => String(n).padStart(2, "0");
    return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
  }

  function week() {
    return Array.from({ length: 7 }, (_, i) => dayKey(-i));
  }

  function rate({ attempts, turnbacks }) {
    return attempts > 0 ? Math.round(100 * turnbacks / attempts) + "%" : "–";
  }

  // Leave an unmeasured count blank on days recorded before v1.13.
  function opened({ attempts, opened }) {
    return opened ?? (attempts ? "–" : 0);
  }

  function watch(render) {
    let timer;
    let stats = {};
    function update() {
      const days = week();
      render(days.map(day => ({ day, ...stats[day] })));
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      clearTimeout(timer);
      timer = setTimeout(update, Math.max(100, midnight.getTime() - Date.now()));
    }

    async function refresh() {
      const data = await chrome.storage.local.get("dailyStats");
      stats = data.dailyStats || {};
      update();
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.dailyStats) return;
      stats = changes.dailyStats.newValue || {};
      update();
    });
    // Re-read after a suspended page or a back/forward cache restore.
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void refresh();
    });
    void refresh();
  }

  return { dayKey, week, rate, opened, watch };
})();
