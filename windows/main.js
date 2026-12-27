// VantaProxy Windows shell (Electron).
// Responsibilities: window + tray, IPC, sing-box core process lifecycle
// (check -> spawn -> wait for the mixed port), Windows system-proxy
// toggling with restore, and the CI automation hooks (env-driven
// subscription import / auto-connect / ready file / screenshot).
// UI lives in renderer/.
"use strict";

const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const net = require("net");
const { spawn, spawnSync, execFile } = require("child_process");

// Core modules: prefer the self-contained copy made by
// scripts/prepare.js (windows/core/, what electron-builder packages),
// fall back to the canonical ../core during development.
function loadCore(name) {
  try {
    return require(path.join(__dirname, "core", name));
  } catch (e) {
    if (e && e.code === "MODULE_NOT_FOUND") {
      return require(path.join(__dirname, "..", "core", name));
    }
    throw e;
  }
}
const subscription = loadCore("subscription.js");
const { buildConfig } = loadCore("singbox-config.js");
const { buildMihomoConfig } = loadCore("mihomo-config.js");
const crypto = require("crypto");
const { testNodes } = loadCore("latency.js");

const MIXED_PORT = 2080;
const MIHOMO_CONTROLLER_PORT = 9091;
const SINGBOX_CONTROLLER_PORT = 9090;
const MAX_LOG_LINES = 500;
const CORE_START_TIMEOUT_MS = 12000;

// CI / automation hooks. The subscription URL is a credential: it is
// read from the environment only, never logged, never written to disk,
// never sent to the renderer, and stripped from any error we report.
const CI_SUB_URL = process.env.VANTAPROXY_SUB_URL || "";
const CI_AUTO_CONNECT = process.env.VANTAPROXY_AUTO_CONNECT === "1";
const CI_SCREENSHOT = process.env.VANTAPROXY_SCREENSHOT || "";
const CI_READY_FILE = process.env.VANTAPROXY_READY_FILE || "";
const NO_SYSTEM_PROXY = process.env.VANTAPROXY_NO_SYSTEM_PROXY === "1";

let mainWindow = null;
let tray = null;
let coreProcess = null;
let startInFlight = null;
let stoppingCore = false;
let isQuitting = false;
let quitCleanupDone = false;
const coreState = {
  running: false,
  pid: null,
  mixedPort: MIXED_PORT,
  mode: null,
  kernel: null,
  selectedName: null,
  systemProxy: false,
  startedAt: null,
  lastError: null,
  exitCode: null,
};
const logLines = [];
// Traffic stats: both cores expose a Clash-compatible controller.
// sing-box clash_api listens on 9090 (no secret), mihomo
// external-controller on 9091 (random secret, kept only here).
let controllerSecret = "";
let trafficSample = null; // {at, upTotal, downTotal} for rate deltas

// UI language for tray labels (renderer owns the full string table and
// pushes its choice here; persisted so the tray matches on next launch).
const TRAY_STRINGS = {
  zh: { show: "显示", disconnect: "断开", quit: "退出", on: "VantaProxy · 已连接", off: "VantaProxy · 未连接" },
  en: { show: "Show", disconnect: "Disconnect", quit: "Quit", on: "VantaProxy · Connected", off: "VantaProxy · Disconnected" },
  ja: { show: "表示", disconnect: "切断", quit: "終了", on: "VantaProxy · 接続済み", off: "VantaProxy · 未接続" },
  ko: { show: "표시", disconnect: "연결 해제", quit: "종료", on: "VantaProxy · 연결됨", off: "VantaProxy · 연결 안 됨" },
  ru: { show: "Показать", disconnect: "Отключить", quit: "Выход", on: "VantaProxy · Подключено", off: "VantaProxy · Отключено" },
};
let uiLanguage = "zh";
function trayText() { return TRAY_STRINGS[uiLanguage] || TRAY_STRINGS.zh; }
function settingsFilePath() {
  return path.join(app.getPath("userData"), "settings.json");
}
function loadUiLanguage() {
  try {
    const data = JSON.parse(fs.readFileSync(settingsFilePath(), "utf8"));
    if (TRAY_STRINGS[data.language]) uiLanguage = data.language;
  } catch { /* first run */ }
}
function saveUiLanguage(lang) {
  if (!TRAY_STRINGS[lang]) return;
  uiLanguage = lang;
  try {
    fs.mkdirSync(path.dirname(settingsFilePath()), { recursive: true });
    fs.writeFileSync(settingsFilePath(),
      JSON.stringify({ language: lang }, null, 2));
  } catch { /* non-fatal */ }
  updateTrayMenu();
}

function sanitize(text, extraSecrets = []) {
  let out = String(text == null ? "" : text);
  const secrets = [CI_SUB_URL, ...extraSecrets].filter(Boolean);
  for (const secret of secrets) {
    out = out.split(secret).join("[redacted]");
    try {
      out = out.split(encodeURIComponent(secret)).join("[redacted]");
    } catch { /* ignore */ }
  }
  // Any other URL in an error message is treated as sensitive too.
  return out.replace(/https?:\/\/\S+/gi, "[redacted-url]");
}

function pushLog(line) {
  const stamp = new Date().toISOString();
  for (const part of String(line).split(/\r?\n/)) {
    if (!part.trim()) continue;
    logLines.push(`[${stamp}] ${sanitize(part)}`);
    if (logLines.length > MAX_LOG_LINES) logLines.splice(0, logLines.length - MAX_LOG_LINES);
  }
}

function logTail(count = 20) {
  return logLines.slice(-count).join("\n");
}

function coreStatus() {
  return { ...coreState, connected: coreState.running };
}

function broadcastStatus() {
  const status = coreStatus();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("core:status-changed", status);
  }
  updateTrayMenu();
}

function coreBinaryPath(kernel) {
  const isMihomo = kernel === "mihomo";
  const dir = isMihomo ? "mihomo" : "sing-box";
  const exe = process.platform === "win32"
    ? (isMihomo ? "mihomo.exe" : "sing-box.exe")
    : (isMihomo ? "mihomo" : "sing-box");
  const packaged = path.join(process.resourcesPath || "", dir, exe);
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, "resources", dir, exe);
}

async function mihomoSelectNode(secret, name) {
  // external-controller API: PUT /proxies/PROXY {"name": "<node>"}
  try {
    const res = await fetch(
      `http://127.0.0.1:${MIHOMO_CONTROLLER_PORT}/proxies/PROXY`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({ name }),
        signal: AbortSignal.timeout(5000),
      });
    if (!res.ok) pushLog(`mihomo select node failed: HTTP ${res.status}`);
    return res.ok;
  } catch (e) {
    pushLog(`mihomo select node failed: ${sanitize(e.message)}`);
    return false;
  }
}

// ---- Windows system proxy (HKCU Internet Settings via reg.exe) -------
const PROXY_REG_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
let savedSystemProxy = null; // original values, captured before enabling

function regQuery(name) {
  const res = spawnSync("reg.exe", ["query", PROXY_REG_KEY, "/v", name], {
    windowsHide: true, encoding: "utf8", timeout: 10000,
  });
  if (res.status !== 0 || !res.stdout) return null;
  const match = new RegExp(
    `^\\s+${name}\\s+(REG_\\w+)\\s+(.*?)\\s*$`, "m"
  ).exec(res.stdout);
  if (!match) return null;
  return { type: match[1], value: match[2] };
}

function regAdd(name, type, value) {
  const res = spawnSync("reg.exe", [
    "add", PROXY_REG_KEY, "/v", name, "/t", type, "/d", String(value), "/f",
  ], { windowsHide: true, encoding: "utf8", timeout: 10000 });
  if (res.status !== 0) {
    throw new Error(`reg add ${name} failed: ${sanitize(res.stderr || res.stdout || res.status)}`);
  }
}

function regDelete(name) {
  spawnSync("reg.exe", ["delete", PROXY_REG_KEY, "/v", name, "/f"], {
    windowsHide: true, encoding: "utf8", timeout: 10000,
  });
}

function enableSystemProxy() {
  if (process.platform !== "win32" || NO_SYSTEM_PROXY) return false;
  if (!savedSystemProxy) {
    savedSystemProxy = {
      ProxyEnable: regQuery("ProxyEnable"),
      ProxyServer: regQuery("ProxyServer"),
      ProxyOverride: regQuery("ProxyOverride"),
    };
  }
  try {
    regAdd("ProxyEnable", "REG_DWORD", "1");
    regAdd("ProxyServer", "REG_SZ", `127.0.0.1:${MIXED_PORT}`);
    regAdd("ProxyOverride", "REG_SZ", "<local>;localhost;127.0.0.1");
  } catch (e) {
    restoreSystemProxy();
    throw e;
  }
  coreState.systemProxy = true;
  pushLog(`system proxy enabled: 127.0.0.1:${MIXED_PORT}`);
  return true;
}

function restoreSystemProxy() {
  if (process.platform !== "win32" || !savedSystemProxy) {
    coreState.systemProxy = false;
    return;
  }
  const saved = savedSystemProxy;
  savedSystemProxy = null;
  for (const name of ["ProxyEnable", "ProxyServer", "ProxyOverride"]) {
    try {
      const original = saved[name];
      if (original) regAdd(name, original.type, original.value);
      else regDelete(name);
    } catch (e) {
      pushLog(`failed to restore system proxy value ${name}: ${e.message}`);
    }
  }
  coreState.systemProxy = false;
  pushLog("system proxy restored to original settings");
}

// ---- sing-box core lifecycle ------------------------------------------
function execFileText(file, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(file, args, {
      windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024,
    }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error && typeof error.code === "number" ? error.code : 0,
        output: `${stdout || ""}${stderr || ""}`,
        error,
      });
    });
  });
}

function waitForPort(port, timeoutMs, isAlive) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = () => {
      if (!isAlive()) { resolve(false); return; }
      const socket = net.connect({ host: "127.0.0.1", port });
      const retry = () => {
        socket.destroy();
        if (Date.now() >= deadline || !isAlive()) resolve(false);
        else setTimeout(attempt, 150);
      };
      socket.setTimeout(1000);
      socket.once("connect", () => { socket.destroy(); resolve(true); });
      socket.once("timeout", retry);
      socket.once("error", retry);
    };
    attempt();
  });
}

function attachCoreOutput(proc) {
  for (const [stream, label] of [[proc.stdout, "core"], [proc.stderr, "core"]]) {
    if (!stream) continue;
    let buffer = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      buffer += chunk;
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop();
      for (const line of parts) if (line.trim()) pushLog(`${label}: ${line}`);
    });
    stream.on("end", () => {
      if (buffer.trim()) pushLog(`${label}: ${buffer}`);
      buffer = "";
    });
  }
}

async function doStartCore(opts) {
  const nodes = (opts && opts.nodes) || [];
  if (!Array.isArray(nodes) || !nodes.length) {
    return { ok: false, error: "no nodes to connect with" };
  }
  const kernel = opts.kernel === "mihomo" ? "mihomo" : "singbox";
  const kernelLabel = kernel === "mihomo" ? "mihomo" : "sing-box";
  const userData = app.getPath("userData");
  fs.mkdirSync(userData, { recursive: true });
  let configPath;
  let mihomoSecret = "";
  let mihomoSelected = null;
  try {
    if (kernel === "mihomo") {
      mihomoSecret = crypto.randomBytes(16).toString("hex");
      const built = buildMihomoConfig(nodes, {
        mode: opts.mode || "rule",
        selectedName: opts.selectedName,
        selectedId: opts.selectedId,
        mixedPort: MIXED_PORT,
        controllerPort: MIHOMO_CONTROLLER_PORT,
        secret: mihomoSecret,
      });
      if (built.filtered.length) {
        pushLog(`mihomo: ${built.filtered.length} SSTP node(s) filtered ` +
          "(not supported by this kernel)");
      }
      mihomoSelected = built.selectedName;
      const dir = path.join(userData, "mihomo");
      fs.mkdirSync(dir, { recursive: true });
      configPath = path.join(dir, "config.yaml");
      fs.writeFileSync(configPath, built.yaml);
    } else {
      const config = buildConfig(nodes, {
        mode: opts.mode || "rule",
        selectedName: opts.selectedName,
        selectedId: opts.selectedId,
        tun: Boolean(opts.tun),
        mixedPort: MIXED_PORT,
      });
      configPath = path.join(userData, "sing-box.json");
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    }
  } catch (e) {
    return { ok: false, error: sanitize(e.message) };
  }
  const bin = coreBinaryPath(kernel);
  if (!fs.existsSync(bin)) {
    return {
      ok: false,
      error: `${kernelLabel} core binary not bundled ` +
        `(expected resources/${kernel === "mihomo" ? "mihomo/mihomo" : "sing-box/sing-box"}.exe)`,
    };
  }

  // Validate before spawning so a bad node fails fast with a clear error
  // instead of a core that exits immediately.
  const checkArgs = kernel === "mihomo"
    ? ["-t", "-d", path.dirname(configPath)]
    : ["check", "-c", configPath];
  const check = await execFileText(bin, checkArgs, 30000);
  if (check.output.trim()) pushLog(`${kernelLabel} check: ${check.output.trim()}`);
  if (!check.ok) {
    const tail = sanitize(check.output.trim().split(/\r?\n/).slice(-10).join("\n"));
    coreState.lastError = `${kernelLabel} check failed${tail ? `: ${tail}` : ""}`;
    return { ok: false, error: coreState.lastError };
  }

  stoppingCore = false;
  const childEnv = { ...process.env };
  delete childEnv.VANTAPROXY_SUB_URL;
  const runArgs = kernel === "mihomo"
    ? ["-d", path.dirname(configPath)]
    : ["run", "-c", configPath];
  const proc = spawn(bin, runArgs, {
    windowsHide: true, cwd: userData, env: childEnv,
  });
  coreProcess = proc;
  attachCoreOutput(proc);
  let exited = false;
  proc.on("error", (e) => {
    exited = true;
    pushLog(`${kernelLabel} spawn error: ${e.message}`);
  });
  proc.on("exit", (code, signal) => {
    exited = true;
    pushLog(`${kernelLabel} exited (code=${code}, signal=${signal || "-"})`);
    if (coreProcess === proc) {
      coreProcess = null;
      const wasRunning = coreState.running;
      coreState.running = false;
      coreState.pid = null;
      coreState.exitCode = code;
      if (!stoppingCore && wasRunning) {
        coreState.lastError = `${kernelLabel} exited unexpectedly (code ${code})`;
        restoreSystemProxy();
      }
      broadcastStatus();
    }
  });

  const listening = await waitForPort(
    MIXED_PORT, CORE_START_TIMEOUT_MS, () => !exited && coreProcess === proc
  );
  if (!listening) {
    stoppingCore = true;
    try { proc.kill(); } catch { /* already gone */ }
    if (coreProcess === proc) coreProcess = null;
    coreState.running = false;
    coreState.pid = null;
    const tail = logTail(15);
    coreState.lastError =
      `${kernelLabel} did not listen on 127.0.0.1:${MIXED_PORT} within ` +
      `${CORE_START_TIMEOUT_MS / 1000}s${tail ? `\n${tail}` : ""}`;
    broadcastStatus();
    return { ok: false, error: sanitize(coreState.lastError) };
  }

  if (!opts.tun && opts.systemProxy !== false) {
    try {
      enableSystemProxy();
    } catch (e) {
      stoppingCore = true;
      try { proc.kill(); } catch { /* already gone */ }
      if (coreProcess === proc) coreProcess = null;
      coreState.running = false;
      coreState.pid = null;
      coreState.lastError = `failed to set system proxy: ${sanitize(e.message)}`;
      broadcastStatus();
      return { ok: false, error: coreState.lastError };
    }
  }

  controllerSecret = mihomoSecret;
  trafficSample = null;
  coreState.running = true;
  coreState.pid = proc.pid;
  coreState.mode = opts.mode || "rule";
  coreState.kernel = kernel;
  if (kernel === "mihomo" && mihomoSelected) {
    await mihomoSelectNode(mihomoSecret, mihomoSelected);
  }
  coreState.selectedName = opts.selectedName || (nodes[0] && nodes[0].name) || null;
  coreState.startedAt = new Date().toISOString();
  coreState.lastError = null;
  coreState.exitCode = null;
  pushLog(`${kernelLabel} running (pid=${proc.pid}), mixed inbound 127.0.0.1:${MIXED_PORT}`);
  broadcastStatus();
  return { ok: true, status: coreStatus() };
}

function startCore(opts) {
  if (coreProcess && coreState.running) {
    return Promise.resolve({ ok: true, alreadyRunning: true, status: coreStatus() });
  }
  if (startInFlight) return startInFlight;
  startInFlight = doStartCore(opts || {})
    .catch((e) => ({ ok: false, error: sanitize(e.message || e) }))
    .finally(() => { startInFlight = null; });
  return startInFlight;
}

async function stopCore() {
  stoppingCore = true;
  controllerSecret = "";
  trafficSample = null;
  restoreSystemProxy();
  const proc = coreProcess;
  coreProcess = null;
  coreState.running = false;
  coreState.pid = null;
  if (proc) {
    const exited = new Promise((resolve) => proc.once("exit", resolve));
    try { proc.kill(); } catch { /* already gone */ }
    const graceful = await Promise.race([
      exited.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 3000)),
    ]);
    if (!graceful) {
      try { proc.kill("SIGKILL"); } catch { /* already gone */ }
      await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    }
  }
  pushLog("core stopped");
  broadcastStatus();
  return { ok: true, status: coreStatus() };
}

// ---- window + tray ------------------------------------------------------
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function trayIcon() {
  const candidates = [
    path.join(__dirname, "logo.png"),
    path.join(__dirname, "renderer", "logo.png"),
    path.join(__dirname, "build", "icon.ico"),
    path.join(__dirname, "..", "logo.png"),
  ];
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const image = nativeImage.createFromPath(candidate);
    if (!image.isEmpty()) return image.resize({ width: 16, height: 16 });
  }
  return null;
}

function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: trayText().show, click: showMainWindow },
    {
      label: trayText().disconnect,
      enabled: coreState.running,
      click: () => { stopCore().catch(() => {}); },
    },
    { type: "separator" },
    {
      label: trayText().quit,
      click: () => { isQuitting = true; app.quit(); },
    },
  ]));
  tray.setToolTip(coreState.running ? trayText().on : trayText().off);
}

function createTray() {
  const icon = trayIcon();
  if (!icon) {
    pushLog("tray icon not found, continuing without tray");
    return;
  }
  try {
    tray = new Tray(icon);
  } catch (e) {
    pushLog(`tray creation failed: ${e.message}`);
    tray = null;
    return;
  }
  tray.on("click", showMainWindow);
  tray.on("double-click", showMainWindow);
  updateTrayMenu();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 880,
    minHeight: 600,
    backgroundColor: "#060D1A",
    title: "VantaProxy",
    icon: path.join(__dirname, "logo.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.removeMenu();
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  // Closing the window hides to tray (when a tray exists); real exit is
  // via the tray menu so the core/system proxy are not left dangling.
  mainWindow.on("close", (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => { mainWindow = null; });
  return mainWindow;
}

// ---- CI automation hooks -------------------------------------------------
function writeReadyFile(payload) {
  if (!CI_READY_FILE) return;
  try {
    fs.mkdirSync(path.dirname(path.resolve(CI_READY_FILE)), { recursive: true });
    fs.writeFileSync(CI_READY_FILE, `${JSON.stringify(payload)}\n`);
  } catch (e) {
    pushLog(`failed to write ready file: ${sanitize(e.message)}`);
  }
}

async function runAutomation(win) {
  if (!CI_SUB_URL && !CI_AUTO_CONNECT && !CI_SCREENSHOT && !CI_READY_FILE) return;
  let nodeNames = [];
  try {
    if (!CI_SUB_URL) {
      // Screenshot-only mode: CI without the subscription secret still
      // launches the packaged app and captures the real (disconnected)
      // window. No error: this is an expected state, not a failure.
      pushLog("automation: no subscription configured, screenshot-only mode");
      writeReadyFile({ nodes: 0, connected: false, mode: "screenshot-only" });
      throw Object.assign(new Error("__screenshot_only__"), { screenshotOnly: true });
    }
    const fetchWithTimeout = (url, init) => fetch(url, {
      ...init,
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout
        ? AbortSignal.timeout(30000)
        : undefined,
    });
    const result = await subscription.fetchSubscription(CI_SUB_URL, fetchWithTimeout);
    const nodes = result.nodes || [];
    nodeNames = nodes.map((n) => n.name).filter(Boolean);
    if (!nodes.length) {
      throw new Error(
        `no nodes parsed from subscription (${(result.errors || []).length} parse errors)`
      );
    }
    pushLog(`automation: imported ${nodes.length} nodes`);
    if (win && !win.isDestroyed()) {
      // Nodes only: the subscription URL never leaves the main process,
      // and parse-error lines (which may contain node links) are dropped.
      win.webContents.send("subscription:auto-import", { nodes, errors: [] });
    }
    if (CI_AUTO_CONNECT) {
      const res = await startCore({
        nodes,
        mode: "rule",
        selectedName: nodes[0].name,
        selectedId: nodes[0].id,
        tun: false,
      });
      if (!res.ok) throw new Error(res.error || "auto-connect failed");
      pushLog("automation: connected");
      writeReadyFile({ nodes: nodes.length, connected: true });
    } else {
      writeReadyFile({ nodes: nodes.length, connected: false });
    }
  } catch (e) {
    if (e && e.screenshotOnly) {
      // ready file already written above; fall through to screenshot.
    } else {
    const message = sanitize(e.message || e, nodeNames);
    pushLog(`automation failed: ${message}`);
    writeReadyFile({ connected: false, error: message });
    }
  }
  if (CI_SCREENSHOT && win && !win.isDestroyed()) {
    try {
      // Give the renderer time to paint the connected state.
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      // Optional real-screenshot hooks: switch UI language and/or
      // open the About dialog in the actual packaged window.
      const shotLang = process.env.VANTAPROXY_SCREENSHOT_LANG || "";
      if (/^(zh|en|ja|ko|ru)$/.test(shotLang)) {
        await win.webContents.executeJavaScript(
          `(() => { const s = document.getElementById("langSelect");` +
          ` if (s) { s.value = ${JSON.stringify(shotLang)};` +
          ` s.dispatchEvent(new Event("change")); } })()`
        ).catch(() => {});
      }
      if (process.env.VANTAPROXY_SCREENSHOT_ABOUT === "1") {
        await win.webContents.executeJavaScript(
          `document.getElementById("aboutBtn")?.click()`
        ).catch(() => {});
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const image = await win.webContents.capturePage();
      fs.mkdirSync(path.dirname(path.resolve(CI_SCREENSHOT)), { recursive: true });
      fs.writeFileSync(CI_SCREENSHOT, image.toPNG());
      pushLog("automation: screenshot saved");
    } catch (e) {
      pushLog(`automation screenshot failed: ${sanitize(e.message)}`);
    }
  }
  // The app intentionally keeps running so CI can probe 127.0.0.1:2080.
}

// ---- IPC ------------------------------------------------------------------
function stripErrorLines(result) {
  return {
    nodes: result.nodes || [],
    errors: (result.errors || []).map((e) => ({ error: sanitize(e.error || e) })),
  };
}

ipcMain.handle("subscription:fetch", async (_e, url) => {
  const result = await subscription.fetchSubscription(url);
  return stripErrorLines(result);
});

ipcMain.handle("subscription:parse", async (_e, text) => {
  return stripErrorLines(subscription.parseSubscription(text));
});

ipcMain.handle("nodes:test", async (_e, nodes) => {
  const results = await testNodes(nodes || []);
  return Object.fromEntries(results);
});

ipcMain.handle("core:start", async (_e, opts) => startCore(opts || {}));
ipcMain.handle("core:stop", async () => stopCore());
ipcMain.handle("core:status", async () => coreStatus());
ipcMain.handle("core:logs", async () => [...logLines]);

// Live traffic via the core controller /connections totals; rate is
// the delta since the previous sample. Totals are per core run, so
// they reset naturally on every (re)connect.
ipcMain.handle("core:traffic", async () => {
  if (!coreState.running) {
    return { ok: false, upRate: 0, downRate: 0, upTotal: 0, downTotal: 0 };
  }
  const isMihomo = coreState.kernel === "mihomo";
  const port = isMihomo ? MIHOMO_CONTROLLER_PORT : SINGBOX_CONTROLLER_PORT;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/connections`, {
      headers: isMihomo && controllerSecret
        ? { Authorization: `Bearer ${controllerSecret}` } : {},
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const upTotal = Number(data.uploadTotal || 0);
    const downTotal = Number(data.downloadTotal || 0);
    const now = Date.now();
    let upRate = 0;
    let downRate = 0;
    if (trafficSample && now > trafficSample.at) {
      const secs = (now - trafficSample.at) / 1000;
      upRate = Math.max(0, (upTotal - trafficSample.upTotal) / secs);
      downRate = Math.max(0, (downTotal - trafficSample.downTotal) / secs);
    }
    trafficSample = { at: now, upTotal, downTotal };
    return { ok: true, upRate, downRate, upTotal, downTotal };
  } catch (e) {
    return { ok: false, upRate: 0, downRate: 0, upTotal: 0, downTotal: 0,
      error: sanitize(e.message) };
  }
});

// Launch-at-login via the OS login item (Windows registry Run key under
// the hood). Only meaningful for the packaged app; in dev the exe is
// Electron itself, so report unsupported instead of registering that.
function launchAtLoginState() {
  const supported = process.platform === "win32" && app.isPackaged;
  let enabled = false;
  if (supported) {
    try {
      enabled = app.getLoginItemSettings({ path: process.execPath }).openAtLogin;
    } catch { enabled = false; }
  }
  return { supported, enabled };
}
ipcMain.handle("settings:get-launch-at-login", async () => launchAtLoginState());
ipcMain.handle("settings:set-launch-at-login", async (_e, enabled) => {
  const state = launchAtLoginState();
  if (!state.supported) return state;
  app.setLoginItemSettings({
    openAtLogin: Boolean(enabled),
    path: process.execPath,
    args: [],
  });
  return launchAtLoginState();
});
ipcMain.handle("settings:set-language", async (_e, lang) => {
  saveUiLanguage(String(lang || "zh"));
  return { language: uiLanguage };
});

// ---- app lifecycle ----------------------------------------------------------
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", showMainWindow);

  app.whenReady().then(() => {
    loadUiLanguage();
    if (process.platform === "win32") app.setAppUserModelId("com.even.vantaproxy");
    const win = createWindow();
    createTray();
    win.webContents.once("did-finish-load", () => {
      // Let the renderer register its IPC listeners first.
      setTimeout(() => {
        runAutomation(win).catch((e) => pushLog(`automation error: ${sanitize(e.message)}`));
      }, 500);
    });
    app.on("activate", showMainWindow);
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" && !tray) app.quit();
  });

  app.on("before-quit", (event) => {
    isQuitting = true;
    if (quitCleanupDone) return;
    if (coreProcess || savedSystemProxy) {
      event.preventDefault();
      stopCore()
        .catch(() => {})
        .finally(() => {
          quitCleanupDone = true;
          app.quit();
        });
    } else {
      quitCleanupDone = true;
    }
  });

  // Last-resort synchronous restore if the process is going away.
  process.on("exit", () => {
    try { restoreSystemProxy(); } catch { /* best effort */ }
    try { if (coreProcess) coreProcess.kill(); } catch { /* best effort */ }
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      isQuitting = true;
      stopCore().catch(() => {}).finally(() => app.quit());
    });
  }
}
