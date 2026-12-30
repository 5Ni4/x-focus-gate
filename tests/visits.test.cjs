const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the worker's actual listeners with a controllable clock and storage.
function browser() {
  const local = {};
  const session = {};
  const events = {};
  const event = name => ({ addListener(fn) { events[name] = fn; } });
  const store = data => ({
    async get(key) { return structuredClone({ [key]: data[key] }); },
    async set(changes) { Object.assign(data, structuredClone(changes)); },
    async remove(key) { delete data[key]; }
  });
  let now = new Date(2026, 11, 31, 23, 59);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  }
  const chrome = {
    storage: { local: store(local), session: store(session), onChanged: event("settings") },
    runtime: { onMessage: event("message") },
    tabs: {
      onUpdated: event("navigate"),
      onRemoved: event("remove"),
      async remove(ids) { ids.forEach(id => events.remove(id, { isWindowClosing: false })); }
    }
  };
  function restartWorker() {
    const context = vm.createContext({ chrome, Date: Clock, console });
    for (const name of ["stats.js", "visits.js"]) {
      vm.runInContext(readFileSync(path.join(__dirname, "..", name), "utf8"), context);
    }
    events.automatic = vm.runInContext("XFocusVisits.closeAutomatically", context);
  }
  restartWorker();
  return {
    local, session, events, restartWorker,
    advance(days) { now.setDate(now.getDate() + days); },
    send(id, visit) {
      return new Promise(resolve => events.message({ visit }, { tab: { id } }, resolve));
    },
    async flush() { await new Promise(resolve => setImmediate(resolve)); }
  };
}

test("an unsolved visit survives worker suspension and midnight, then expires after seven days", async () => {
  const b = browser();
  await b.send(1, "open");
  b.restartWorker();
  b.advance(1);
  await b.send(1, "open");
  b.events.remove(1, {});
  await b.send(2, "open");
  assert.deepEqual(b.local.dailyStats, {
    "2026-12-31": { attempts: 1, turnbacks: 1 },
    "2027-01-01": { attempts: 1, turnbacks: 0 }
  });
  b.advance(6);
  await b.send(3, "open");
  assert.deepEqual(Object.keys(b.local.dailyStats), ["2027-01-01", "2027-01-07"]);
});

test("simultaneous tabs, reloads, leaving X and closing the same tab", async () => {
  const b = browser();
  await Promise.all([1, 1, 2, 3, 4, 5].map(id => b.send(id, "open")));
  b.events.navigate(1, { status: "loading" }, { url: "https://x.com/home" });
  await b.send(1, "solved");
  b.events.navigate(2, { status: "complete" }, {});
  await b.events.automatic([3]);
  b.events.remove(4, { isWindowClosing: true });
  for (const id of [1, 2, 5]) b.events.remove(id, {});
  await b.flush();
  assert.deepEqual(b.local.dailyStats, { "2026-12-31": { attempts: 5, turnbacks: 2 } });
  assert.deepEqual(b.session.visits, {});
});

test("going to login or turning off the gate cancels the pending decision", async () => {
  const b = browser();
  await b.send(1, "open");
  await b.send(1, "cancel");
  b.events.remove(1, {});
  await b.send(2, "open");
  b.events.settings({ enabled: { newValue: false } }, "local");
  b.events.remove(2, {});
  await b.flush();
  assert.deepEqual(b.local.dailyStats, { "2026-12-31": { attempts: 2, turnbacks: 0 } });
  assert.deepEqual(b.session, {});
});
