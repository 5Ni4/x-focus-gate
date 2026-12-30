// Only the service worker writes counters. Serialize tab events and messages:
// a close can arrive while another tab's storage write is still pending.
const XFocusVisits = (() => {
  "use strict";
  let queue = Promise.resolve();
  function enqueue(task) {
    queue = queue.then(task).catch(error => console.error("X Focus Gate", error));
    return queue;
  }

  const visits = chrome.storage.session.get("visits").then(data => data.visits || {});
  const autoClosing = new Set();

  async function count(day, field) {
    const { dailyStats = {} } = await chrome.storage.local.get("dailyStats");
    const days = XFocusStats.week();
    if (!days.includes(day)) return;
    for (const key of Object.keys(dailyStats)) {
      if (!days.includes(key)) delete dailyStats[key];
    }
    const totals = dailyStats[day] ??= { attempts: 0, opened: 0, turnbacks: 0 };
    // Older versions did not distinguish a correct answer from an automatic close.
    if (totals.opened == null) {
      totals.opened = 0;
      totals.openedSinceUpdate = true;
    }
    totals[field]++;
    await chrome.storage.local.set({ dailyStats });
  }

  async function update(tabId, event, day) {
    const active = await visits;
    const visit = active[tabId];
    if (event === "open") {
      // One visit survives page reloads and navigation within X.
      if (visit) return;
      active[tabId] = { day, solved: false };
      await count(day, "attempts");
    } else {
      if (!visit) return;
      if (event === "solved") {
        if (visit.solved) return;
        await count(visit.day, "opened");
        visit.solved = true;
      } else {
        delete active[tabId];
        if (event === "leave" && !visit.solved) await count(visit.day, "turnbacks");
      }
    }
    await chrome.storage.session.set({ visits: active });
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const tabId = sender.tab?.id;
    const event = message?.visit;
    if (!Number.isInteger(tabId) || !["open", "solved", "cancel"].includes(event)) return;
    const day = XFocusStats.dayKey();
    enqueue(() => update(tabId, event, day)).then(() => reply());
    return true;
  });

  chrome.tabs.onUpdated.addListener((id, change, tab) => {
    // With only X host access, Chrome omits the URL after leaving X.
    if (change.status !== "complete" && change.status !== "loading") return;
    if (!tab.url || !/^https:\/\/(x|twitter)\.com\//.test(tab.url)) {
      void enqueue(() => update(id, "leave"));
    }
  });

  chrome.tabs.onRemoved.addListener((id, info) => {
    const automatic = autoClosing.delete(id);
    const event = automatic || info.isWindowClosing ? "cancel" : "leave";
    void enqueue(() => update(id, event));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || changes.enabled?.newValue !== false) return;
    void enqueue(async () => {
      const active = await visits;
      for (const id of Object.keys(active)) delete active[id];
      await chrome.storage.session.remove("visits");
    });
  });

  // Automatic window-focus cleanup is not an intentional decision to turn back.
  async function closeAutomatically(ids) {
    for (const id of ids) autoClosing.add(id);
    try {
      await chrome.tabs.remove(ids);
    } catch (error) {
      for (const id of ids) autoClosing.delete(id);
      throw error;
    }
  }

  return { closeAutomatically };
})();
