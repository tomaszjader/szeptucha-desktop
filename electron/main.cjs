const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  screen,
  shell,
  clipboard,
  safeStorage,
  utilityProcess,
} = require("electron");
const path = require("path"),
  fs = require("fs"),
  { spawn } = require("child_process");
const ocr = require("./ocr/main/main.js");
let win,
  recordingIndicator,
  tray,
  recording = false,
  recordingBusy = false,
  pasteTranscription = false;
let activeNotesRequest = null;
let pendingShortcutTarget = null;
let recordingPasteTarget = null;
// A second app instance must not replace or clean up the active recording draft.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
app.on("second-instance", () => {
  win?.show();
  win?.focus();
});
const configPath = () => path.join(app.getPath("userData"), "settings.json");
const { mainTranslations } = require("./translations.cjs");
const {
  createDefaultSettings,
  sanitizeSettings: sanitizeSettingsValue,
  createSettingsStore,
} = require("./settings.cjs");
const { correctTextWithApi, transcribeAudioWithApi } = require("./ai-api.cjs");
const { createUpdater } = require("./updater.cjs");
const { createShortcutManager } = require("./shortcuts.cjs");
const { createShortcutCapture } = require("./shortcut-capture.cjs");
const shortcutCapture = createShortcutCapture({ globalShortcut });
const { createNoteFiles } = require("./note-files.cjs");
const { createCorrectionController } = require("./correction-controller.cjs");
const windowsPasteTarget = process.platform === "win32" ? require("./windows-paste-target.cjs") : null;
const { createRecordingDrafts } = require("./recording-drafts.cjs");
let recordingDrafts;
function draftsStore() {
  if (!recordingDrafts) recordingDrafts = createRecordingDrafts({ directory: path.join(app.getPath("userData"), "recording-draft") });
  return recordingDrafts;
}
const { createWhisperProcess } = require("./whisper-process.cjs");
let whisperProcess;
function localWhisper() {
  if (!whisperProcess) whisperProcess = createWhisperProcess({
    fork: (...args) => utilityProcess.fork(...args),
    workerPath: path.join(__dirname, "whisper-worker.cjs"),
    cacheDirectory: path.join(app.getPath("userData"), "whisper-cache"),
  });
  return whisperProcess;
}

function getSystemLanguage() {
  const locale = app.getLocale();
  const normalized = locale ? locale.toLowerCase() : "";
  if (normalized.startsWith("pl")) return "pl";
  if (normalized.startsWith("de")) return "de";
  if (normalized.startsWith("ru")) return "ru";
  return "en";
}

function getLang(s) {
  const langSetting = s.appLanguage || "system";
  if (langSetting === "system") {
    return getSystemLanguage();
  }
  return langSetting;
}

const defaults = createDefaultSettings(
  path.join(app.getPath("documents"), "Szeptucha"),
);
const sanitizeSettings = value => sanitizeSettingsValue(value, defaults);
const settingsStore = createSettingsStore({
  getConfigPath: configPath,
  defaults,
  safeStorage,
  fs,
});
const MAX_TEXT_LENGTH = 1_000_000;
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const MAX_NOTE_READ_BYTES = 10 * 1024 * 1024;
const MAX_NOTE_PREVIEW_BYTES = 16 * 1024;
const MAX_NOTE_PREVIEW_LENGTH = 4_000;
const NOTES_PAGE_SIZE = 24;
const DEFAULT_AUDIO_MIME = "audio/webm";

function normalizeAudioMime(value) {
  if (!value) return DEFAULT_AUDIO_MIME;
  if (typeof value !== "string" || value.length > 200) return null;

  // MediaRecorder commonly reports values such as
  // "audio/webm;codecs=opus". APIs only need the base media type.
  const mediaType = value.split(";", 1)[0].trim().toLowerCase();
  return /^audio\/[\w.+-]+$/.test(mediaType) ? mediaType : null;
}

function settings() {
  return settingsStore.load();
}
function save(value) {
  return settingsStore.save(value);
}
function saveTranscription(text, s) {
  if (typeof text !== "string" || text.length > MAX_TEXT_LENGTH) {
    throw new Error("Invalid transcription");
  }
  const lang = getLang(s);
  const t = mainTranslations[lang] || mainTranslations.en;
  
  const shouldSave = pasteTranscription
    ? s.saveFromShortcut
    : s.saveFromInterface;
  if (!shouldSave) {
    status("success", t.statusReadyNoSave);
    return { text, path: "" };
  }
  fs.mkdirSync(s.folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const prefix = t.noteFilePrefix;
  const file = path.join(s.folder, `${prefix}-${stamp}.${s.format}`);
  let content = text;
  if (s.format === "md") content = `${t.noteDocHeader}\n\n${text}\n`;
  if (s.format === "json")
    content = JSON.stringify({ createdAt: new Date().toISOString(), text }, null, 2);
  fs.writeFileSync(file, content, "utf8");
  status("success", `${t.statusSaved}: ${path.basename(file)}`);
  return { text, path: file };
}
function recordingErrorMessage(error, t) {
  const raw = error instanceof Error ? error.message : String(error || "");
  const normalized = raw.toLowerCase();
  if (normalized.includes("recording_recovered")) return t.recordingRecovered;
  if (normalized.includes("draft_load_failed")) return t.draftLoadFailed;
  if (normalized.includes("draft_save_failed")) return t.draftSaveFailed;
  if (normalized.includes("draft_delete_failed")) return t.draftDeleteFailed;
  if (normalized.includes("transcription_cancelled")) return t.transcriptionCancelled;
  if (normalized.includes("transcription_timeout")) return t.transcriptionTimeout;
  if (/(notallowed|permissiondenied|permission denied|access denied|permission)/.test(normalized)) {
    return t.microphonePermission;
  }
  if (/(notfound|devicesnotfound|no microphone|microphone.*(not|unavailable)|audio input)/.test(normalized)) {
    return t.microphoneUnavailable;
  }
  if (/(notreadable|trackstart|already in use|device busy|busy)/.test(normalized)) {
    return t.microphoneBusy;
  }
  if (/(local_model_error|transformers|whisper|onnx|model|download)/.test(normalized)) {
    return t.localModelFailed;
  }
  if (/(fetch failed|network|enotfound|econnreset|etimedout|timeout|offline)/.test(normalized)) {
    return t.networkError;
  }
  return raw || t.recordingInterrupted;
}

function status(type, message) {
  win?.webContents.send("status", { type, message });
}
function asset(name) {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app.asar", "assets", name)
    : path.join(__dirname, "..", "assets", name);
}
function createWindow() {
  win = new BrowserWindow({
    width: 1160,
    height: 800,
    minWidth: 800,
    minHeight: 650,
    title: "Szeptucha",
    icon: asset("icon.png"),
    backgroundColor: "#f7f5f2",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  for (const event of ["blur", "hide"]) win.on(event, () => shortcutCapture.reset());
  for (const event of ["did-start-loading", "render-process-gone", "destroyed"]) {
    win.webContents.on(event, () => shortcutCapture.reset());
  }
  if (process.env.VITE_DEV_SERVER_URL)
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else if (!app.isPackaged) win.loadURL("http://localhost:5173");
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  win.on("close", (e) => {
    if (!app.isQuiting) {
      e.preventDefault();
      win.hide();
    }
  });
}
function updateRecordingIndicatorLang(s) {
  if (!recordingIndicator || recordingIndicator.isDestroyed()) return;
  const lang = getLang(s);
  const t = mainTranslations[lang] || mainTranslations.en;
  
  recordingIndicator.webContents.executeJavaScript(`
    const b = document.querySelector('.text b');
    const small = document.querySelector('.text small');
    if (b) b.textContent = ${JSON.stringify(t.recordingActive)};
    if (small) small.textContent = ${JSON.stringify(t.recordingSub)};
  `).catch(console.error);
}
function createRecordingIndicator() {
  const s = settings();
  const lang = getLang(s);
  const t = mainTranslations[lang] || mainTranslations.en;

  recordingIndicator = new BrowserWindow({
    width: 400,
    height: 104,
    frame: false,
    resizable: false,
    movable: false,
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    transparent: true,
    focusable: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  recordingIndicator.setAlwaysOnTop(true, "screen-saver");
  recordingIndicator.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
  });
  recordingIndicator.setIgnoreMouseEvents(true);
  recordingIndicator.loadURL(
    "data:text/html;charset=utf-8," +
      encodeURIComponent(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
html,body{margin:0;width:100%;height:100%;background:transparent;font-family:"Segoe UI",Arial,sans-serif;overflow:hidden}
.wrap{height:100%;display:grid;place-items:center}
.pill{width:326px;height:72px;border:1px solid rgba(234,223,226,.96);border-radius:18px;background:rgba(255,255,255,.94);box-shadow:0 4px 12px rgba(33,30,41,.15);display:flex;align-items:center;gap:15px;padding:0 18px;color:#2a2630}
html[data-theme="dark"] .pill{border-color:rgba(62,56,70,.96);background:rgba(33,30,40,.96);box-shadow:0 4px 12px rgba(0,0,0,.35);color:#eeeaf3}
.dot{width:12px;height:12px;border-radius:50%;background:#d94848;box-shadow:0 0 0 7px rgba(217,72,72,.14);animation:blink 1s ease-in-out infinite}
.text{min-width:0}
b{display:block;font-size:14px;line-height:1.1}
small{display:block;color:#746d7a;font-size:11px;margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
html[data-theme="dark"] small{color:#aaa3b2}
.wave{margin-left:auto;height:36px;display:flex;align-items:center;gap:4px}
.wave span{width:5px;height:13px;border-radius:99px;background:linear-gradient(180deg,#ee7777,#8954cf);animation:wave .95s ease-in-out infinite}
.wave span:nth-child(2){animation-delay:.1s}.wave span:nth-child(3){animation-delay:.2s}.wave span:nth-child(4){animation-delay:.3s}.wave span:nth-child(5){animation-delay:.4s}
@keyframes wave{0%,100%{height:11px;opacity:.72}50%{height:34px;opacity:1}}
@keyframes blink{0%,100%{opacity:1}50%{opacity:.45}}
</style>
</head>
<body>
<div class="wrap">
  <div class="pill">
    <span class="dot"></span>
    <div class="text"><b>${t.recordingActive}</b><small>${t.recordingSub}</small></div>
    <div class="wave"><span></span><span></span><span></span><span></span><span></span></div>
  </div>
</div>
</body>
</html>`),
  );
}
function showRecordingIndicator(active) {
  if (!recordingIndicator || recordingIndicator.isDestroyed()) return;
  if (!active) {
    recordingIndicator.hide();
    return;
  }
  const s = settings();
  updateRecordingIndicatorLang(s);

  const cursorPos = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursorPos);
  const area = display.workArea;
  recordingIndicator.setPosition(
    Math.round(area.x + area.width / 2 - 200),
    area.y + area.height - 128,
    false,
  );
  recordingIndicator.showInactive();
}
function requestRecordingToggle(source) {
  if (!win || win.isDestroyed() || (recordingBusy && !recording)) return;
  if (source === "shortcut" && !recording && !pendingShortcutTarget) {
    pendingShortcutTarget = windowsPasteTarget?.captureTarget() ?? null;
  }
  win.webContents.send("recording:toggle", source);
}
const shortcutManager = createShortcutManager({
  globalShortcut,
  actions: {
    recording: () => requestRecordingToggle("shortcut"),
    correction: () => correctText(),
  },
  onState: state => win?.webContents.send("shortcuts:state", state),
});
function shortcuts() {
  shortcutCapture.withRegistration(() => shortcutManager.apply(settings()));
}

function trayMenu() {
  const s = settings();
  const lang = getLang(s);
  const t = mainTranslations[lang] || mainTranslations.en;

  if (!tray) {
    const icon = nativeImage
      .createFromPath(asset("icon.png"))
      .resize({ width: 20, height: 20 });
    tray = new Tray(icon);
    tray.on("double-click", () => win.show());
  }
  tray.setToolTip(recording ? `Szeptucha (${t.recordingActive || "Nagrywam..."})` : "Szeptucha");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t.trayOpen, click: () => win.show() },
      {
        label: recording ? t.trayStop : recordingBusy ? t.trayTranscribing : t.trayRecord,
        enabled: !recordingBusy || recording,
        click: () => {
          requestRecordingToggle("tray");
        },
      },
      { type: "separator" },
      { label: t.trayOcrOpen, click: () => ocr.show() },
      { label: t.trayOcrCapture, click: () => ocr.capture() },
      { type: "separator" },
      {
        label: t.trayExit,
        click: () => {
          app.isQuiting = true;
          app.quit();
        },
      },
    ]),
  );
}
function keys(action, signal, target) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (windowsPasteTarget) return windowsPasteTarget.sendKeys(action, signal, target);
  let command, args;
  if (process.platform === "darwin") {
    command = "osascript";
    args = ["-e", `tell application "System Events" to keystroke "${action === "copy" ? "c" : "v"}" using {command down}`];
  } else {
    command = "xdotool";
    args = ["key", action === "copy" ? "ctrl+c" : "ctrl+v"];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, signal });
    child.once("error", error => reject(signal?.aborted ? signal.reason : error));
    child.once("exit", code => {
      if (signal?.aborted) reject(signal.reason);
      else if (code !== 0) reject(new Error("Failed to send shortcut"));
      else resolve();
    });
  });
}
const correction = createCorrectionController({
  clipboard,
  keys,
  captureTarget: windowsPasteTarget?.captureTarget,
  correct: options => correctTextWithApi(options),
  onState: state => {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send("correction:state", state);
  },
});
async function offerManualPaste(text, t) {
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: "Szeptucha",
    message: t.pasteTargetChanged,
    detail: text.length > 500 ? text.slice(0, 500) + "…" : text,
    buttons: [t.copyPasteResult, t.closePasteResult],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) clipboard.writeText(text);
}

async function correctText() {
  const s = settings();
  const lang = getLang(s);
  const t = mainTranslations[lang] || mainTranslations.en;
  if (s.provider === "local") {
    const message = t.statusLocalCorrectionUnavailable;
    status("error", message);
    return { ok: false, message };
  }
  if (!s.apiKey) {
    status("error", t.statusNoApiKey);
    win?.show();
    return { ok: false, message: t.statusNoApiKey };
  }

  const result = await correction.run({ settings: s, lang });
  const messages = {
    CORRECTION_TIMEOUT: t.correctionTimedOut,
    CORRECTION_CANCELLED: t.correctionCancelled,
    CORRECTION_BUSY: t.correctionBusy,
    CORRECTION_NO_SELECTION: t.statusSelectText,
    CORRECTION_CLIPBOARD_CHANGED: t.correctionClipboardChanged,
    CORRECTION_TARGET_UNAVAILABLE: t.correctionTargetUnavailable,
    CORRECTION_EMPTY_RESPONSE: t.correctionEmptyResponse,
    CORRECTION_PASTE_FAILED: t.correctionPasteFailed,
  };
  if (result.manualPasteText) {
    await offerManualPaste(result.manualPasteText, t);
    status("info", t.pasteTargetChanged);
    return { ok: true, message: t.pasteTargetChanged };
  }
  const message = result.ok ? t.statusCorrected : messages[result.code] || result.code;
  status(result.ok ? "success" : result.code === "CORRECTION_BUSY" || result.code === "CORRECTION_CANCELLED" ? "info" : "error", message);
  return { ok: result.ok, message };
}

async function transcribe(buf, mime, signal) {
  const isAudioBuffer =
    buf instanceof ArrayBuffer || ArrayBuffer.isView(buf);
  const audioMime = normalizeAudioMime(mime);
  if (
    !isAudioBuffer ||
    buf.byteLength === 0 ||
    buf.byteLength > MAX_AUDIO_BYTES ||
    !audioMime
  ) {
    throw new Error("Invalid audio data");
  }
  const s = settings();
  const lang = getLang(s);
  const t = mainTranslations[lang] || mainTranslations.en;
  if (!s.apiKey) throw new Error(t.statusNoApiKeySettings);
  status("info", t.statusTranscribing);

  const text = await transcribeAudioWithApi({
    signal,
    buf,
    mime: audioMime,
    settings: s,
    lang,
    systemLanguage: getSystemLanguage(),
  });
  signal?.throwIfAborted();
  return saveTranscription(text, s);
}

function noteText(raw, format) {
  if (format === "json") {
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed?.text === "string" ? parsed.text : raw;
    } catch {
      // A preview can end in the middle of a JSON document. Recover the text
      // field prefix so long JSON notes still have useful cards in the list.
      const encoded = /"text"\s*:\s*"((?:\\.|[^"\\])*)/.exec(raw)?.[1];
      if (encoded === undefined) return raw;
      try { return JSON.parse(`"${encoded}"`); } catch { return raw; }
    }
  }
  return format === "md" ? raw.replace(/^#\s*Notatka[^\n]*\n+/i, "") : raw;
}

async function readNotePrefix(filePath, format, fileSize, signal) {
  if (fileSize === 0) return { text: "", truncated: false };
  const stream = fs.createReadStream(filePath, {
    encoding: "utf8",
    start: 0,
    end: Math.min(fileSize, MAX_NOTE_PREVIEW_BYTES) - 1,
    signal,
  });
  let raw = "";
  for await (const chunk of stream) raw += chunk;
  const text = noteText(raw, format).trim();
  return {
    text: text.slice(0, MAX_NOTE_PREVIEW_LENGTH),
    truncated: fileSize > MAX_NOTE_PREVIEW_BYTES || text.length > MAX_NOTE_PREVIEW_LENGTH,
  };
}

async function noteContains(filePath, fileSize, query, signal) {
  if (!query) return true;
  if (fileSize === 0) return false;
  const stream = fs.createReadStream(filePath, {
    encoding: "utf8",
    start: 0,
    end: Math.min(fileSize, MAX_NOTE_READ_BYTES) - 1,
    signal,
  });
  let carry = "";
  const overlap = query.length - 1;
  for await (const chunk of stream) {
    const current = carry + chunk.toLowerCase();
    if (current.includes(query)) return true;
    carry = overlap > 0 ? current.slice(-overlap) : "";
  }
  return false;
}

async function getNotesFromFolder(folderPath, options = {}, signal) {
  const request = options && typeof options === "object" ? options : {};
  const requestedPage = Number.isSafeInteger(request.page) ? Math.max(0, request.page) : 0;
  const pageSize = NOTES_PAGE_SIZE;
  const query = typeof request.search === "string"
    ? request.search.trim().slice(0, 200).toLowerCase()
    : "";
  if (!folderPath) throw new Error("NOTES_FOLDER_UNAVAILABLE");

  try {
    const entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
    if (signal?.aborted) return { items: [], total: 0, page: 0, pageSize };
    const notes = [];
    for (const entry of entries) {
      if (signal?.aborted) return { items: [], total: 0, page: 0, pageSize };
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase().slice(1);
      if (!["md", "txt", "json"].includes(ext)) continue;
      const filePath = path.join(folderPath, entry.name);
      try {
        const stat = await fs.promises.stat(filePath);
        notes.push({
          id: entry.name,
          filename: entry.name,
          createdAt: stat.mtime.toISOString(),
          format: ext,
          sizeBytes: stat.size,
          filePath,
        });
      } catch {
        // A note may be removed while the history is being refreshed.
      }
    }
    notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    let matching = notes;
    if (query) {
      matching = [];
      for (const note of notes) {
        if (signal?.aborted) return { items: [], total: 0, page: 0, pageSize };
        if (note.filename.toLowerCase().includes(query)) {
          matching.push(note);
          continue;
        }
        try {
          if (await noteContains(note.filePath, note.sizeBytes, query, signal)) matching.push(note);
        } catch {
          if (signal?.aborted) return { items: [], total: 0, page: 0, pageSize };
          // Ignore unreadable files and keep the rest of the history searchable.
        }
      }
    }

    const total = matching.length;
    const page = Math.min(requestedPage, Math.max(0, Math.ceil(total / pageSize) - 1));
    const pageNotes = matching.slice(page * pageSize, (page + 1) * pageSize);
    const items = await Promise.all(pageNotes.map(async note => {
      let preview = { text: "", truncated: note.sizeBytes > MAX_NOTE_PREVIEW_BYTES };
      try { preview = await readNotePrefix(note.filePath, note.format, note.sizeBytes, signal); } catch {}
      const { filePath, ...publicNote } = note;
      return { ...publicNote, ...preview };
    }));
    if (signal?.aborted) return { items: [], total: 0, page: 0, pageSize };
    return { items, total, page, pageSize };
  } catch (e) {
    if (signal?.aborted) return { items: [], total: 0, page: 0, pageSize };
    console.error("Error reading notes:", e);
    // IPC must reject so the renderer can distinguish a failed read from an empty folder.
    throw new Error("NOTES_HISTORY_UNAVAILABLE");
  }
}

const { readNote, deleteNote } = createNoteFiles({
  getFolder: () => settings().folder,
  trashItem: filePath => shell.trashItem(filePath),
  noteText,
  maxReadBytes: MAX_NOTE_READ_BYTES,
});

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  createWindow();
  createRecordingIndicator();
  const updater = createUpdater({
    app,
    dialog,
    translations: mainTranslations[getLang(settings())] || mainTranslations.en,
  });
  setTimeout(() => void updater.checkForUpdates(), 15_000).unref();
  await ocr.init();
  trayMenu();
  shortcuts();
});
app.on("window-all-closed", () => {});
app.on("before-quit", () => { shortcutCapture.reset(); app.isQuiting = true; whisperProcess?.dispose(); correction.dispose(); });
app.on("will-quit", () => globalShortcut.unregisterAll());
ipcMain.on("ocr:show", (event) => { if (event.sender === win?.webContents) ocr.show(); });
ipcMain.on("theme:set", (_, theme) => {
  if (!recordingIndicator || recordingIndicator.isDestroyed()) return;
  const safeTheme = theme === "dark" ? "dark" : "light";
  recordingIndicator.webContents.executeJavaScript(
    `document.documentElement.dataset.theme = ${JSON.stringify(safeTheme)}`,
  );
});
ipcMain.handle("settings:get", () => settings());
ipcMain.handle("shortcuts:get", () => shortcutManager.getState());
ipcMain.on("shortcuts:capture-begin", (event, token) => {
  if (event.sender === win?.webContents && win.isFocused()) shortcutCapture.begin(token);
});
ipcMain.on("shortcuts:capture-end", (event, token) => {
  if (event.sender === win?.webContents) shortcutCapture.end(token);
});
ipcMain.handle("settings:save", (_, s) => {
  const next = sanitizeSettings(s);
  shortcutManager.validate(next);
  const saved = save(next);
  app.setLoginItemSettings({ openAtLogin: saved.launchAtStartup });
  shortcuts();
  trayMenu();
  updateRecordingIndicatorLang(saved);
  return saved;
});
ipcMain.handle("folder:choose", async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ["openDirectory", "createDirectory"],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("folder:open", () => {
  const f = settings().folder;
  if (f) {
    fs.mkdirSync(f, { recursive: true });
    return shell.openPath(f);
  }
});
ipcMain.handle("recording:save-audio", async (_, data, mime) => {
  if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data)) || !data.byteLength || data.byteLength > MAX_AUDIO_BYTES) {
    throw new Error("Invalid audio data");
  }
  const extension = typeof mime === "string" && mime.startsWith("audio/ogg") ? "ogg" : "webm";
  const result = await dialog.showSaveDialog(win, {
    defaultPath: `Szeptucha-${Date.now()}.${extension}`,
    filters: [{ name: "Audio", extensions: [extension] }],
  });
  if (result.canceled || !result.filePath) return false;
  const buffer = data instanceof ArrayBuffer ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  await fs.promises.writeFile(result.filePath, buffer);
  return true;
});
ipcMain.handle("recording:draft-load", () => draftsStore().load());
ipcMain.handle("recording:draft-append", (_, id, audio, meta) => draftsStore().append(id, audio, meta));
ipcMain.handle("recording:draft-save", (_, id, audio, meta) => draftsStore().save(id, audio, meta));
ipcMain.handle("recording:draft-result", (_, id, result) => draftsStore().saveResult(id, result));
ipcMain.handle("recording:draft-clear", (_, id) => draftsStore().clear(id));
const transcriptionRequests = new Map();
async function withTranscriptionRequest(event, requestId, operation) {
  if (typeof requestId !== "string" || requestId.length > 100) throw new Error("Invalid transcription request");
  const key = `${event.sender.id}:${requestId}`;
  if (transcriptionRequests.has(key)) throw new Error("Duplicate transcription request");
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error("TRANSCRIPTION_CANCELLED"));
  transcriptionRequests.set(key, controller);
  event.sender.once("destroyed", cancel);
  try { return await operation(controller.signal); }
  finally {
    transcriptionRequests.delete(key);
    event.sender.removeListener("destroyed", cancel);
  }
}
ipcMain.handle("audio:transcribe", (event, b, m, requestId) =>
  withTranscriptionRequest(event, requestId, signal => transcribe(b, m, signal)));
ipcMain.handle("audio:transcribe-local", (event, samples, _, requestId) =>
  withTranscriptionRequest(event, requestId, async signal => {
    if (!(samples instanceof Float32Array) || !samples.length || samples.byteLength > MAX_AUDIO_BYTES) {
      throw new Error("Invalid audio samples");
    }
    const s = settings();
    const text = await localWhisper().transcribe(samples, { whisperModel: s.whisperModel, language: s.language }, {
      signal,
      onProgress: patch => {
        if (!signal.aborted && !event.sender.isDestroyed()) event.sender.send("audio:local-progress", { requestId, patch });
      },
    });
    signal.throwIfAborted();
    return saveTranscription(text, s);
  }));
ipcMain.on("audio:cancel", (event, requestId) => {
  transcriptionRequests.get(`${event.sender.id}:${requestId}`)?.abort(new Error("TRANSCRIPTION_CANCELLED"));
});
ipcMain.handle("transcription:save", (_, text) => {
  const s = settings();
  return saveTranscription(text, s);
});
ipcMain.handle("text:correct", () => correctText());
ipcMain.handle("text:correction-state", () => correction.getState());
ipcMain.handle("text:cancel-correction", event => event.sender === win?.webContents && correction.cancel());
ipcMain.handle("notes:get", async (_, options) => {
  activeNotesRequest?.abort();
  const request = new AbortController();
  activeNotesRequest = request;
  try {
    const s = settings();
    return await getNotesFromFolder(s.folder, options, request.signal);
  } finally {
    if (activeNotesRequest === request) activeNotesRequest = null;
  }
});
ipcMain.handle("notes:read", (_, fileName) => readNote(fileName));
ipcMain.handle("notes:delete", (_, fileName) => deleteNote(fileName));
ipcMain.on("recording:state", (event, state) => {
  if (event.sender !== win?.webContents) return;
  const nextState = state && typeof state === "object" ? state : {};
  const wasRecording = recording;
  const wasBusy = recordingBusy;
  const phase = nextState.phase;
  recording = phase === "recording";
  recordingBusy = ["saving-recording", "recovering", "starting", "recording", "transcribing", "loading-model"].includes(phase);
  if (phase === "starting") {
    pasteTranscription = nextState.source === "shortcut";
    recordingPasteTarget = pasteTranscription ? pendingShortcutTarget : null;
  }
  pendingShortcutTarget = null;
  if (phase === "completed" || phase === "error") {
    pasteTranscription = false;
    recordingPasteTarget = null;
  }
  if (wasRecording !== recording) showRecordingIndicator(recording);
  if (wasRecording !== recording || wasBusy !== recordingBusy) trayMenu();
});
ipcMain.on("transcription:status", (_, message) => status("info", message));
ipcMain.handle("transcription:paste", async (event, text) => {
  if (event.sender !== win?.webContents || !pasteTranscription) return false;
  pasteTranscription = false;
  const targetPromise = recordingPasteTarget;
  recordingPasteTarget = null;
  const result = String(text || "").trim();
  if (!result) return false;
  const s = settings();
  const lang = getLang(s);
  const t = mainTranslations[lang] || mainTranslations.en;
  const target = await targetPromise;
  const canPaste = !windowsPasteTarget || (target && await windowsPasteTarget.captureTarget() === target);
  if (canPaste) {
    const previous = clipboard.readText();
    clipboard.writeText(result);
    if (await keys("paste", undefined, target) !== false) {
      status("success", t.statusPasted);
      return true;
    }
    if (clipboard.readText() === result) clipboard.writeText(previous);
  }
  status("info", t.pasteTargetChanged);
  await offerManualPaste(result, t);
  return false;
});
ipcMain.on("recording:error", (_, m) => {
  recording = false;
  recordingBusy = false;
  pasteTranscription = false;
  recordingPasteTarget = null;
  pendingShortcutTarget = null;
  showRecordingIndicator(false);
  trayMenu();
  const s = settings();
  const lang = getLang(s);
  const t = mainTranslations[lang] || mainTranslations.en;
  status("error", recordingErrorMessage(m, t));
});
