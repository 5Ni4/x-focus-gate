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
    events.stats = vm.runInContext("XFocusStats", context);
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
    "2026-12-31": { attempts: 1, opened: 0, turnbacks: 1 },
    "2027-01-01": { attempts: 1, opened: 0, turnbacks: 0 }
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
  const totals = b.local.dailyStats["2026-12-31"];
  assert.deepEqual(totals, { attempts: 5, opened: 1, turnbacks: 2 });
  assert.equal(b.events.stats.rate(totals), "40%");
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
  assert.deepEqual(b.local.dailyStats, { "2026-12-31": { attempts: 2, opened: 0, turnbacks: 0 } });
  assert.deepEqual(b.session, {});
});

test("only the first correct answer counts, attributed to the day of the attempt", async () => {
  const b = browser();
  await b.send(1, "open");
  b.advance(1);
  await Promise.all([b.send(1, "solved"), b.send(1, "solved")]);
  b.restartWorker();
  await b.send(1, "open");
  await b.send(1, "solved");
  b.events.remove(1, {});
  await b.flush();
  assert.deepEqual(b.local.dailyStats, { "2026-12-31": { attempts: 1, opened: 1, turnbacks: 0 } });
});

test("a v1.12 day retains both totals without inferring opens from incomplete visits", async () => {
  const b = browser();
  const old = { attempts: 3, turnbacks: 1 };
  b.local.dailyStats = { "2026-12-31": old };
  assert.equal(b.events.stats.opened(old), "–");
  assert.equal(b.events.stats.rate(old), "33%");
  await b.send(1, "open");
  await b.send(1, "solved");
  assert.deepEqual(b.local.dailyStats["2026-12-31"], {
    attempts: 4, opened: 1, openedSinceUpdate: true, turnbacks: 1
  });
});

test("the rate uses all attempts and distinguishes no data from zero percent", () => {
  const { rate } = browser().events.stats;
  assert.equal(rate({}), "–");
  assert.equal(rate({ attempts: 0, turnbacks: 0 }), "–");
  assert.equal(rate({ attempts: 3, turnbacks: 0 }), "0%");
  assert.equal(rate({ attempts: 20, opened: 8, turnbacks: 12 }), "60%");
  assert.equal(rate({ attempts: 3, turnbacks: 2 }), "67%");
  assert.equal(rate({ attempts: 1, turnbacks: 1 }), "100%");
});
