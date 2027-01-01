import { getPref } from "../../utils/prefs";
import { getLastTask, runTranslationTask, type TranslateTask } from "../../utils/task";
import { notifyTranslationUpdate } from "../../utils/translationEvents";
import { getMode } from "../../utils/combineStore";
import { getActiveReaderState, getReaderStates, type ReaderState } from "../readerState";
import { launchEudic } from "./eudic";

const timers = new Map<ReaderState, ReturnType<typeof setTimeout>>();
const recent = new WeakMap<ReaderState, { task: TranslateTask; time: number; popup: Element | null }>();

// Returning from the dictionary can cause Zotero to render the same selection again.
// Keep the original task, including any in-flight fallback, instead of launching twice.
export function isLookupRefresh(state: ReaderState, doc: Document): boolean {
  const last = recent.get(state);
  if (!last) return false;
  const { task, popup, time } = last;
  const same = getPref("wordMode") === "eudic" && !getMode() &&
    task === getLastTask(state.itemId, state.readerId) && task.itemId === state.itemId &&
    task.originalRaw === state.selectedText.trim() &&
    JSON.stringify(task.position) === JSON.stringify(state.position);
  if (same && (Date.now() - time < 1000 ||
      (popup?.isConnected && popup === doc.querySelector(".selection-popup")))) return true;
  recent.delete(state);
  return false;
}

function readerStillActive(state: ReaderState, doc: Document): boolean {
  if (doc.hidden || !getReaderStates().includes(state)) return false;
  try {
    const top = doc.defaultView?.top;
    if (!top) return true;
    if (top.document?.hasFocus?.() === false) return false;
    const active = getActiveReaderState(top);
    return active ? active === state : !(top as Window & { Zotero_Tabs?: unknown }).Zotero_Tabs;
  } catch {
    return false;
  }
}

export function cancelLookup(state: ReaderState) {
  const timer = timers.get(state);
  if (timer != null) clearTimeout(timer);
  timers.delete(state);
}

export function stopLookups() {
  for (const state of timers.keys()) cancelLookup(state);
}

export function lookupWord(state: ReaderState, popup: Element | null = state.currentPopup) {
  cancelLookup(state);
  const task = getLastTask(state.itemId, state.readerId);
  if (getPref("wordMode") !== "eudic" || !task?.word || task.combined ||
      task.originalRaw !== state.selectedText.trim() || task.status === "processing" || getMode()) return;
  recent.set(state, { task, time: Date.now(), popup });
  const ok = launchEudic(task.word);
  task.dictionaryStatus = ok ? "word-dispatched" : "word-unavailable";
  if (!ok && getPref("eudicFallback") !== false && task.status === "waiting") {
    task.dictionaryStatus = "word-fallback";
    void runTranslationTask(task, { noDisplay: !getPref("enablePopup") });
  } else {
    notifyTranslationUpdate();
  }
}

/** Returns true when this selection should skip normal automatic translation. */
export function routeWord(state: ReaderState, task: TranslateTask, doc: Document): boolean {
  if (!task.word || task.combined) return false;
  const mode = getPref("wordMode");
  if (mode !== "eudic") return mode === "manual";
  if (!getPref("eudicAuto")) return true;

  const popup = doc.querySelector(".selection-popup");
  timers.set(state, setTimeout(() => {
    timers.delete(state);
    if (!addon.data.alive || !readerStillActive(state, doc) || popup?.isConnected === false ||
        getMode() || getPref("wordMode") !== "eudic" || !getPref("eudicAuto") ||
        getLastTask(state.itemId, state.readerId) !== task || task.status !== "waiting") return;
    lookupWord(state, popup);
  }, 250));
  return true;
}
