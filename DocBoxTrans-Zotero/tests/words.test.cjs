const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture, makeReader, makePopupEvent } = require("./harness.cjs");

async function setup(t, prefs = {}) {
  const f = await fixture(t, { prefs });
  const urls = [], calls = [];
  const reader = makeReader("a", 10);
  reader.type = "pdf";
  f.host.Zotero.Reader._readers = [reader];
  f.host.Zotero.launchURL = url => urls.push(url);
  f.services.set("llm", {
    id: "llm", supportsContext: () => true,
    translate: async (q, ctx) => {
      calls.push([q.raw, ctx.length]);
      return { text: "translated " + q.raw };
    },
  });
  f.host.addon.hooks = f.hooks;
  f.reader.registerReaderInitializer();
  function select(text, pageIndex = 0) {
    const { event } = makePopupEvent(reader);
    event.doc.defaultView = reader._iframeWindow;
    event.params = { annotation: { text, position: { pageIndex } } };
    f.events.get("renderTextSelectionPopup")(event);
    return f.tasks.getLastTask(10, "a");
  }
  return { ...f, reader, urls, calls, select };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const wait = () => new Promise(resolve => setTimeout(resolve, 320));
const auto = { wordMode: "eudic", eudicAuto: true };

function mockWindows(f, command, { exists = true, failed = false } = {}) {
  const launches = [], reads = [];
  f.host.Zotero.isWin = true;
  f.host.Zotero.File = { pathToFile: path => ({
    path, exists: () => exists, isFile: () => true, isExecutable: () => true,
  }) };
  f.host.Ci.nsIWindowsRegKey = { ROOT_KEY_CLASSES_ROOT: 0x80000000, ACCESS_READ: 131097 };
  f.host.Cc = {
    "@mozilla.org/windows-registry-key;1": { createInstance: () => ({
      open(root, path, mode) { reads.push([root, path, mode]); },
      readStringValue() { if (!command) throw Error("not installed"); return command; },
      close() {},
    }) },
    "@mozilla.org/process/util;1": { createInstance: () => ({
      init(file) { this.file = file; },
      runwAsync(args, count) {
        if (failed) throw Error("launch failed");
        launches.push([this.file.path, this.noShell, Array.from(args), count]);
      },
    }) },
  };
  return { launches, reads };
}

test("Windows launches Eudic directly with separate Unicode arguments and no external URL", async t => {
  const f = await setup(t, auto);
  const exe = "D:\\Program Files\\eudic\\eudic.exe";
  const { launches, reads } = mockWindows(f, '"' + exe + '" %1 --ignored');
  f.select("β-catenin");
  await wait();
  assert.deepEqual(reads, [[0x80000000, "eudic\\shell\\open\\command", 131097]]);
  assert.deepEqual(launches, [[exe, true, ["-w", "β-catenin"], 2]]);
  assert.deepEqual(f.urls, []);
  assert.equal(f.store.count(), 0);
  assert.deepEqual(f.calls, []);
});

test("Windows respects a chosen local eudic.exe and never falls back to the protocol", async t => {
  const exe = "D:\\词典\\eudic.exe";
  const f = await setup(t, { ...auto, eudicPath: exe });
  const { launches, reads } = mockWindows(f);
  f.select("don't");
  await wait();
  assert.deepEqual(launches, [[exe, true, ["-w", "don't"], 2]]);
  assert.deepEqual(reads, []);
  assert.deepEqual(f.urls, []);
});

test("Windows rejects unrelated or remote programs and handles missing files and startup errors", async t => {
  const cases = [];
  for (const [command, opts] of [[null], ["D:\\other.exe %1"], ["\\\\server\\share\\eudic.exe"],
    ["C:\\Eudic\\eudic.exe %1", { exists: false }], ["D:\\eudic.exe", { failed: true }]]) {
    const f = await setup(t, auto);
    const { launches } = mockWindows(f, command, opts);
    f.select("enzyme");
    cases.push({ f, launches });
  }
  await wait();
  for (const { f, launches } of cases) {
    assert.deepEqual(launches, []);
    assert.deepEqual(f.urls, []);
    assert.deepEqual(f.calls, [["enzyme", 0]]);
  }
});

test("word detection handles PDF breaks, punctuation, abbreviations and scientific terms", async t => {
  const f = await setup(t, { enableAuto: false });
  for (const [raw, expected] of [
    ["(protein),", "protein"], ["‘don’t’", "don't"], ["β‑catenin", "β-catenin"],
    ["IL-6", "IL-6"], ["p53", "p53"], ["DNA", "DNA"], ["trans-\nlation", "translation"],
    ["dose-dependent", "dose-dependent"], ["naïve", "naïve"],
  ]) assert.equal(f.select(raw).word, expected, raw);
  for (const raw of ["gene expression", "中文", "2.4", "2026", "a=b", "https://site.com", "a/b", "x?context=data"]) {
    assert.equal(f.select(raw).word, undefined, raw);
  }
});

test("words remain visible without touching old history, reusing it or seeding context", async t => {
  const f = await setup(t, { reuseTranslation: true });
  const old = f.store.add("protein", "legacy", "llm", "zh-CN", 10);
  f.store.addTag(old.id, "keep");
  const task = f.select("protein");
  await tick();
  assert.equal(task.result, "translated protein");
  assert.equal(task.recordId, undefined);
  assert.equal(f.store.getById(old.id).translatedText, "legacy");
  assert.equal(f.store.getById(old.id).tags[0], "keep");
  assert.equal(f.context.getCount(), 0);
  f.prefs.contextEnable = true;
  f.select("gene expression"); await tick();
  f.select("DNA"); await tick();
  f.actions.forceRetranslate(f.readerState.getReaderState(f.reader)); await tick();
  f.select("next paragraph"); await tick();
  assert.deepEqual(f.calls, [["protein", 0], ["gene expression", 0], ["DNA", 0], ["DNA", 0], ["next paragraph", 1]]);
  assert.equal(f.store.count(), 3);
  assert.equal(f.context.getCount(), 2);
  assert.deepEqual(f.urls, []);
});

test("saving a manually translated word is opt-in and does not enable word context", async t => {
  const f = await setup(t, { wordMode: "manual", skipWordHistory: false });
  const task = f.select("apoptosis");
  assert.equal(f.calls.length, 0);
  await f.tasks.runTranslationTask(task);
  assert.ok(task.recordId);
  assert.equal(f.context.getCount(), 0);
  f.select("cell death"); await tick();
  assert.equal(f.store.count(), 2);
});

test("Eudic runs independently of auto-translate, debounces and only receives the encoded word", async t => {
  const f = await setup(t, { ...auto, enableAuto: false, enablePopup: false });
  f.select("previous");
  f.select("(β-catenin)");
  const task = f.select("(β-catenin)");
  await wait();
  assert.equal(task.dictionaryStatus, "word-dispatched");
  f.select("(β-catenin)");
  await wait();
  assert.deepEqual(f.urls, ["eudic://dict/%CE%B2-catenin"]);
  assert.equal(f.calls.length, 0);
  assert.equal(f.store.count(), 0);
  assert.equal(f.clipboard.length, 0);
});

test("automatic lookup is cancelled on phrase selection, manual rerun, combine, close or shutdown", async t => {
  const fixtures = [];
  for (const action of ["phrase", "rerun", "combine", "close", "shutdown"]) {
    const f = await setup(t, auto);
    fixtures.push(f);
    const task = f.select("apoptosis");
    if (action === "phrase") f.select("cell death");
    if (action === "rerun") f.actions.rerunWith(task, { force: true });
    if (action === "combine") { f.combine.setMode(true); f.select("protein"); assert.equal(f.combine.count(10), 1); }
    if (action === "close") f.host.Zotero.Reader._readers = [];
    if (action === "shutdown") await f.hooks.onShutdown();
  }
  await wait();
  for (const f of fixtures) assert.deepEqual(f.urls, []);
  assert.equal(fixtures[0].store.count(), 1);
  assert.deepEqual(fixtures[1].calls, [["apoptosis", 0]]);
});

test("background readers never raise the Eudic main window after the lookup delay", async t => {
  const tab = await setup(t, auto), background = await setup(t, auto);
  tab.select("enzyme");
  tab.reader._iframeWindow.top.Zotero_Tabs.selectedID = "library";
  background.select("protein");
  background.reader._iframeWindow.top.document = { hasFocus: () => false };
  await wait();
  for (const f of [tab, background]) {
    assert.deepEqual(f.urls, []);
    assert.deepEqual(f.calls, []);
  }
});

test("re-clicking a paragraph keeps the sidebar request and its completed translation", async t => {
  const f = await setup(t, { enablePopup: false, reuseTranslation: false });
  const text = "The same paragraph remains selected.";
  const first = f.select(text);
  assert.equal(first.status, "processing");
  assert.equal(f.select(text), first);
  await tick();
  assert.equal(first.status, "success");
  assert.equal(f.select(text), first);
  assert.equal(first.result, "translated " + text);
  assert.equal(f.calls.length, 1);
  assert.equal(f.store.count(), 1);
  const elsewhere = f.select(text, 1);
  assert.notEqual(elsewhere, first);
  assert.notEqual(f.select("A different paragraph.", 1), elsewhere);
  await tick();
});

test("re-rendering a word preserves a fallback request and does not repeat the lookup", async t => {
  const f = await setup(t, auto);
  const { reads } = mockWindows(f, null);
  const first = f.select("enzyme");
  await wait();
  assert.equal(first.dictionaryStatus, "word-fallback");
  assert.equal(f.select("enzyme"), first);
  await wait();
  assert.equal(reads.length, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(first.result, "translated enzyme");
  assert.notEqual(f.select("enzyme", 2), first);
  await wait();
  assert.equal(reads.length, 2);
});

test("dispatch failure falls back once or reports the problem without a request", async t => {
  const a = await setup(t, auto), b = await setup(t, { ...auto, eudicFallback: false });
  for (const f of [a, b]) {
    f.host.Zotero.launchURL = () => { throw Error("missing handler"); };
    f.select("word");
  }
  await wait();
  assert.deepEqual(a.calls, [["word", 0]]);
  assert.equal(a.store.count(), 0);
  assert.equal(a.tasks.getLastTask(10).result, "translated word");
  assert.equal(b.calls.length, 0);
  assert.equal(b.tasks.getLastTask(10).dictionaryStatus, "word-unavailable");
});
