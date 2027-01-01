import { selectedWord } from "../../utils/wordDetection";
import { getPref } from "../../utils/prefs";

/** Read only the executable path. Never run a registration command or its arguments. */
function registeredPath(): string {
  const iface = Ci.nsIWindowsRegKey;
  const key = Cc["@mozilla.org/windows-registry-key;1"].createInstance(iface);
  key.open(iface.ROOT_KEY_CLASSES_ROOT!, "eudic\\shell\\open\\command", iface.ACCESS_READ!);
  try {
    const command = key.readStringValue("").trim();
    const match = /^(?:"([^"]+)"|(\S+))(?=\s|$)/.exec(command);
    return match?.[1] || match?.[2] || "";
  } finally {
    key.close();
  }
}

export function eudicExecutable(path = String(getPref("eudicPath") || "")): nsIFile | undefined {
  if (!Zotero.isWin) return;
  try {
    const candidate = path || registeredPath();
    // Only local drive paths. An invalid manual override must not launch another copy.
    if (!/^[A-Za-z]:\\(?:[^\\/:*?"<>|\x00-\x1f]+\\)*eudic\.exe$/i.test(candidate)) return;
    const file = Zotero.File.pathToFile(candidate);
    if (file.exists() && file.isFile() && file.isExecutable()) return file;
  } catch {
    // Missing registration, inaccessible file or incompatible host.
  }
}

/** Dispatch a single validated word, never a sentence, URL or shell command on Windows. */
export function launchEudic(text: string): boolean {
  const word = selectedWord(text);
  if (!word) return false;
  try {
    if (Zotero.isWin) {
      const executable = eudicExecutable();
      if (!executable) return false;
      const process = Cc["@mozilla.org/process/util;1"]
        .createInstance(Ci.nsIProcess);
      process.init(executable);
      process.noShell = true;
      const args = ["-w", word];
      process.runwAsync(args, args.length);
    } else {
      Zotero.launchURL("eudic://dict/" + encodeURIComponent(word).replace(/'/g, "%27"));
    }
    return true;
  } catch {
    return false;
  }
}
