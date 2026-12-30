(() => {
  "use strict";

  const DEFAULT_SETTINGS = {
    enabled: true,
    intervalMinutes: 10,
    gateOnOpen: true
  };
  const VALID_INTERVALS = new Set([1, 3, 5, 10, 15]);

  const enabled = document.querySelector("#enabled");
  const intervalMinutes = document.querySelector("#intervalMinutes");
  const openXButton = document.querySelector("#openX");
  const status = document.querySelector("#status");

  XFocusStats.watch((days) => {
    const today = days[0];
    document.querySelector("#attempts").textContent = today.attempts ?? 0;
    document.querySelector("#opened").textContent = XFocusStats.opened(today);
    document.querySelector("#partial").hidden = !today.openedSinceUpdate;
    document.querySelector("#turnbacks").textContent = today.turnbacks ?? 0;
    document.querySelector("#rate").textContent = XFocusStats.rate(today);
    document.querySelector("#fill").style.width = today.attempts ? XFocusStats.rate(today) : "0%";
    document.querySelector("#history").replaceChildren(...days.map((record, index) => {
      const row = document.createElement("tr");
      const date = record.day.slice(5).replace("-", "/");
      const format = value => value == null || value === "–" ? "–" : value + "回";
      const empty = index === 0 ? 0 : null;
      const opened = record.attempts == null ? empty : XFocusStats.opened(record);
      const counts = [format(record.attempts ?? empty), format(opened), format(record.turnbacks ?? empty), XFocusStats.rate(record)];
      for (const value of [date, ...counts]) {
        row.insertCell().textContent = value;
      }
      if (record.openedSinceUpdate) row.cells[2].title = "v1.13への更新後に開いた回数";
      return row;
    }));
  });

  void init();

  function updateIntro() {
    document.querySelector(".intro").textContent = enabled.checked
      ? "TLをのぞく前に1問出題。"
      : "出題と記録はオフです。";
  }

  async function init() {
    const settings = await chrome.storage.local.get(DEFAULT_SETTINGS);
    enabled.checked = settings.enabled !== false;
    updateIntro();
    const storedInterval = Number(settings.intervalMinutes);
    const selectedInterval = VALID_INTERVALS.has(storedInterval)
      ? storedInterval
      : DEFAULT_SETTINGS.intervalMinutes;
    intervalMinutes.value = String(selectedInterval);

    if (selectedInterval !== storedInterval) {
      await save({ intervalMinutes: selectedInterval });
    }

    enabled.addEventListener("change", async () => {
      await save({ enabled: enabled.checked });
      updateIntro();
      showStatus(enabled.checked ? "チェックを有効にしました" : "チェックを無効にしました");
    });

    intervalMinutes.addEventListener("change", async () => {
      await save({ intervalMinutes: Number(intervalMinutes.value) || 0 });
      showStatus("設定を保存しました");
    });

    openXButton.addEventListener("click", () => {
      chrome.tabs.create({ url: "https://x.com/home" });
      window.close();
    });
  }

  async function save(values) {
    await chrome.storage.local.set(values);
  }

  function showStatus(message) {
    status.textContent = message;
    window.setTimeout(() => {
      if (status.textContent === message) status.textContent = "";
    }, 2_500);
  }
})();
