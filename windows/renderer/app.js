// VantaProxy renderer logic. Works in Electron (via window.vantaProxy)
// and as a plain browser UI prototype (falls back to local parsing).
"use strict";

const APP_VERSION = "27.0.1-alpha";
// pool-filter one-click import: public free node pool published by the
// pool-filter project. No private subscription links are baked in.
const POOL_FILTER_URL = "https://cheneva283-ops.github.io/pool-filter/nodes.txt";
const AUTO_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const LS = {
  lang: "vantaproxy.lang",
  autoUpdate: "vantaproxy.autoUpdate",
  subUrl: "vantaproxy.subUrl",
  nodes: "vantaproxy.nodes",
  selectedId: "vantaproxy.selectedId",
  lastUpdate: "vantaproxy.lastSubUpdate",
  kernel: "vantaproxy.kernel",
};

const state = {
  nodes: [],
  selectedId: null,
  mode: "rule",
  connected: false,
  isDemo: true,
  lang: localStorage.getItem(LS.lang) || "zh",
  autoUpdate: localStorage.getItem(LS.autoUpdate) !== "0",
  subUrl: localStorage.getItem(LS.subUrl) || "",
  lastUpdate: Number(localStorage.getItem(LS.lastUpdate) || 0),
  statusMsg: "",
  kernel: localStorage.getItem(LS.kernel) === "mihomo" ? "mihomo" : "singbox",
  tab: "home",
  traffic: { upRate: 0, downRate: 0, upTotal: 0, downTotal: 0 },
};
if (!window.VantaI18n.strings[state.lang]) state.lang = "zh";

const $ = (id) => document.getElementById(id);
let powerBusy = false;
const bridge = window.vantaProxy || null;

function t(key, vars) {
  let s = (window.VantaI18n.strings[state.lang] || {})[key]
    || window.VantaI18n.strings.zh[key] || key;
  for (const [k, v] of Object.entries(vars || {})) {
    s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}

function demoNodes() {
  return [
    { id: "demo-1", name: t("demoTokyo"), protocol: "vmess", server: "example.com", port: 443, latencyMs: 38 },
    { id: "demo-2", name: t("demoSingapore"), protocol: "vless · reality", server: "example.com", port: 443, latencyMs: 72 },
    { id: "demo-3", name: t("demoLA"), protocol: "hysteria2", server: "example.com", port: 443, latencyMs: 141 },
  ];
}

function latencyClass(ms) {
  if (ms == null) return "";
  return ms < 150 ? "good" : ms > 400 ? "bad" : "";
}

function cleanError(e) {
  const raw = String((e && e.message) || e || "");
  if (raw.startsWith("MPERR:")) return t(raw.slice(6).split(":")[0]);
  // Never surface subscription URLs in status text.
  return raw.replace(/https?:\/\/\S+/gi, "[url]");
}

function applyI18n() {
  document.documentElement.lang =
    { zh: "zh-CN", en: "en", ja: "ja", ko: "ko", ru: "ru" }[state.lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  $("aboutVersion").textContent = t("versionLabel", { version: APP_VERSION });
  $("aboutVersionModal").textContent = t("versionLabel", { version: APP_VERSION });
  if (state.isDemo) {
    const selectedIdx = Math.max(0,
      state.nodes.findIndex((n) => n.id === state.selectedId));
    state.nodes = demoNodes();
    state.selectedId = state.nodes[selectedIdx].id;
  }
  render();
}

function renderSubStatus() {
  const el = $("subStatus");
  if (state.statusMsg) { el.textContent = state.statusMsg; return; }
  if (!state.subUrl) { el.textContent = t("subNone"); return; }
  const when = state.lastUpdate
    ? new Date(state.lastUpdate).toLocaleString() : t("never");
  el.textContent = t("lastUpdate", { time: when });
}

function profileName() {
  if (state.subUrl === POOL_FILTER_URL) return t("configNamePool");
  if (state.subUrl) {
    try { return new URL(state.subUrl).hostname; } catch { /* fall through */ }
  }
  return "VantaProxy";
}

function formatRate(bytesPerSec) {
  const bits = Math.max(0, bytesPerSec) * 8;
  if (bits >= 1000 * 1000) return `${(bits / 1000000).toFixed(2)} Mbps`;
  return `${Math.round(bits / 1000)} Kbps`;
}

function formatBytes(bytes) {
  const b = Math.max(0, bytes);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(2)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${Math.round(b)} B`;
}

function rulesCount() {
  // Mirrors the generated configs: mihomo emits 6 push rules + LAN/CN
  // GEOIP + MATCH; sing-box emits sniff + hijack-dns + private/push
  // route rules (+1 all-direct rule in direct mode).
  if (state.kernel === "mihomo") return 9;
  return state.mode === "direct" ? 6 : 5;
}

function renderTraffic() {
  const tr = state.traffic;
  $("upRate").textContent = formatRate(state.connected ? tr.upRate : 0);
  $("downRate").textContent = formatRate(state.connected ? tr.downRate : 0);
  $("upTotal").textContent = t("trafficTotal", { size: formatBytes(tr.upTotal) });
  $("downTotal").textContent = t("trafficTotal", { size: formatBytes(tr.downTotal) });
}

function showTab(tab) {
  state.tab = tab;
  for (const page of document.querySelectorAll(".page")) {
    page.classList.toggle("active", page.id === `page-${tab}`);
  }
  const dockTab = tab === "nodes" ? "home" : tab;
  for (const item of document.querySelectorAll(".dock-item")) {
    item.classList.toggle("active", item.dataset.tab === dockTab);
  }
  window.scrollTo({ top: 0 });
}

function render() {
  const grid = $("nodeGrid");
  grid.innerHTML = "";
  $("emptyHint").hidden = state.nodes.length > 0;
  for (const node of state.nodes) {
    const card = document.createElement("button");
    card.className = "node-card" + (node.id === state.selectedId ? " selected" : "");
    card.innerHTML = `
      <span class="node-main">
        <span class="node-name"></span>
        <span class="node-server"></span>
      </span>
      <span class="proto"></span>
      <span class="latency ${latencyClass(node.latencyMs)}">${
        node.latencyMs == null ? t("notTested") : node.latencyMs + " ms"
      }</span>
      <svg class="node-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5l5 5L19.5 6.5"/></svg>`;
    card.querySelector(".proto").textContent = node.protocol;
    card.querySelector(".node-name").textContent = node.name;
    card.querySelector(".node-server").textContent = `${node.server}:${node.port}`;
    card.addEventListener("click", async () => {
      if (state.kernel === "mihomo" && node.protocol === "sstp") {
        alert(t("sstpMihomo"));
        return;
      }
      const changed = state.selectedId !== node.id;
      state.selectedId = node.id;
      persistNodes();
      render();
      // Node switch while connected: restart the core with the new
      // selection (works for both kernels and swaps SSTP endpoints).
      if (changed && state.connected && bridge) {
        await bridge.stopCore();
        const res = await bridge.startCore({
          nodes: state.nodes, mode: state.mode, kernel: state.kernel,
          selectedName: node.name, selectedId: node.id, tun: false,
        });
        state.connected = Boolean(res && res.ok);
        if (!state.connected) alert(t("connectFail", { error: cleanError((res && res.error) || "") }));
        render();
      }
    });
    grid.appendChild(card);
  }
  const selected = state.nodes.find((n) => n.id === state.selectedId);
  $("profileName").textContent = profileName();
  $("configName").textContent = profileName();
  const statusLine = $("statusLine");
  statusLine.textContent = state.connected
    ? t("heroConnected", { name: selected ? selected.name : "" })
    : t("disconnected");
  statusLine.classList.toggle("on", state.connected);
  const powerBtn = $("powerBtn");
  powerBtn.classList.toggle("on", state.connected);
  if (!powerBusy) powerBtn.textContent = state.connected ? t("stopBtn") : t("startBtn");
  $("proxyCount").innerHTML = "";
  $("proxyCount").append(document.createTextNode(String(state.nodes.length)));
  const unit = document.createElement("small");
  unit.textContent = t("proxyCount", { count: "" }).replace(/^\s+/, "");
  $("proxyCount").append(unit);
  $("proxySelected").textContent = selected ? selected.name : "";
  $("rulesDetail").textContent = t("rulesDetail", { count: rulesCount() });
  $("nodeCount").textContent = state.nodes.length
    ? t("nodeCount", { count: state.nodes.length }) : "";
  renderTraffic();
  renderSubStatus();
}

function persistNodes() {
  if (state.isDemo) return;
  try {
    localStorage.setItem(LS.nodes, JSON.stringify(state.nodes));
    localStorage.setItem(LS.selectedId, state.selectedId || "");
  } catch { /* storage full/blocked: nodes stay in memory */ }
}

function restoreNodes() {
  try {
    const nodes = JSON.parse(localStorage.getItem(LS.nodes) || "[]");
    if (Array.isArray(nodes) && nodes.length) {
      state.nodes = nodes;
      state.isDemo = false;
      const savedId = localStorage.getItem(LS.selectedId);
      state.selectedId = nodes.some((n) => n.id === savedId)
        ? savedId : nodes[0].id;
      return true;
    }
  } catch { /* corrupted cache: fall back to demo */ }
  return false;
}

async function importFromUrl(url) {
  if (bridge) return bridge.fetchSubscription(url);
  return window.ProxySubscription.fetchSubscription(url);
}

async function importFromText(text) {
  if (bridge) return bridge.parseSubscription(text);
  return window.ProxySubscription.parseSubscription(text);
}

function applyImport(result, sourceUrl) {
  if (!result.nodes || !result.nodes.length) throw new Error(t("noNodes"));
  const prevSelected = state.nodes.find((n) => n.id === state.selectedId);
  state.nodes = result.nodes;
  state.isDemo = false;
  const keep = prevSelected
    && result.nodes.find((n) => n.name === prevSelected.name);
  state.selectedId = keep ? keep.id : result.nodes[0].id;
  if (sourceUrl) {
    state.subUrl = sourceUrl;
    state.lastUpdate = Date.now();
    localStorage.setItem(LS.subUrl, sourceUrl);
    localStorage.setItem(LS.lastUpdate, String(state.lastUpdate));
  }
  persistNodes();
  render();
}

// ---- subscription auto-update (every 6h, toggleable, default on) ----
let autoUpdating = false;
async function autoUpdateSubscription(force) {
  if (autoUpdating || !state.subUrl) return;
  if (!force && (!state.autoUpdate
      || Date.now() - state.lastUpdate < AUTO_UPDATE_INTERVAL_MS)) return;
  autoUpdating = true;
  try {
    const result = await importFromUrl(state.subUrl);
    applyImport(result, state.subUrl);
    state.statusMsg = t("autoUpdated", { count: state.nodes.length });
  } catch (e) {
    // Keep existing nodes untouched on failure.
    state.statusMsg = t("autoUpdateFail", { error: cleanError(e) });
  } finally {
    autoUpdating = false;
    renderSubStatus();
  }
}
setInterval(() => { autoUpdateSubscription(false); }, 60 * 1000);

// ---- import modal ----
$("importBtn").addEventListener("click", () => {
  $("subUrl").value = state.subUrl || "";
  $("importModal").hidden = false;
});
$("importCancel").addEventListener("click", () => { $("importModal").hidden = true; });

$("importConfirm").addEventListener("click", async () => {
  const msg = $("importMsg");
  msg.textContent = t("importing");
  try {
    const url = $("subUrl").value.trim();
    const text = $("subText").value.trim();
    const result = url ? await importFromUrl(url) : await importFromText(text);
    applyImport(result, url || null);
    state.statusMsg = "";
    msg.textContent = "";
    $("importModal").hidden = true;
    renderSubStatus();
  } catch (e) {
    msg.textContent = t("importFail", { error: cleanError(e) });
  }
});

// pool-filter one-click import (SSTP nodes, sing-box 1.15+ endpoint).
async function importPool() {
  const msg = $("importMsg");
  msg.textContent = t("importing");
  try {
    applyImport(await importFromUrl(POOL_FILTER_URL), POOL_FILTER_URL);
    state.statusMsg = "";
    msg.textContent = "";
    $("importModal").hidden = true;
    renderSubStatus();
  } catch (e) {
    msg.textContent = t("importFail", { error: cleanError(e) });
    $("homeMsg").textContent = t("importFail", { error: cleanError(e) });
  }
}
if ($("poolBtn")) $("poolBtn").addEventListener("click", importPool);
if ($("poolBtn2")) $("poolBtn2").addEventListener("click", importPool);

$("modeSwitch").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-mode]");
  if (!btn) return;
  state.mode = btn.dataset.mode;
  for (const b of $("modeSwitch").children) b.classList.toggle("active", b === btn);
  render();
});

$("testBtn").addEventListener("click", async () => {
  if (!state.nodes.length) return;
  if (bridge) {
    const results = await bridge.testNodes(state.nodes);
    for (const node of state.nodes) node.latencyMs = results[node.id] ?? null;
  } else {
    for (const node of state.nodes) {
      node.latencyMs = Math.round(40 + Math.random() * 220);
    }
  }
  render();
});

$("powerBtn").addEventListener("click", async () => {
  if (powerBusy) return;
  const selected = state.nodes.find((n) => n.id === state.selectedId);
  if (!bridge) {
    state.connected = !state.connected;
    render();
    return;
  }
  powerBusy = true;
  $("powerBtn").textContent = state.connected ? t("disconnecting") : t("connecting");
  try {
    if (!state.connected) {
      const res = await bridge.startCore({
        nodes: state.nodes, mode: state.mode, kernel: state.kernel,
        selectedName: selected && selected.name,
        selectedId: selected && selected.id, tun: false,
      });
      if (!res.ok) {
        alert(t("connectFail", { error: cleanError(res.error || "") }));
        return;
      }
      state.connected = true;
    } else {
      const res = await bridge.stopCore();
      if (res && !res.ok) {
        alert(t("disconnectFail", { error: cleanError(res.error || "") }));
        return;
      }
      state.connected = false;
      state.traffic = { upRate: 0, downRate: 0, upTotal: 0, downTotal: 0 };
    }
  } catch (e) {
    alert(cleanError(e));
  } finally {
    powerBusy = false;
    render();
  }
});

// ---- settings: kernel / language / auto-update / launch at login ----
const kernelSelect = $("kernelSelect");
if (kernelSelect) {
  kernelSelect.value = state.kernel;
  kernelSelect.addEventListener("change", () => {
    state.kernel = kernelSelect.value === "mihomo" ? "mihomo" : "singbox";
    localStorage.setItem(LS.kernel, state.kernel);
    render();
  });
}
const langSelect = $("langSelect");
for (const [code, label] of window.VantaI18n.languages) {
  const opt = document.createElement("option");
  opt.value = code;
  opt.textContent = label;
  langSelect.appendChild(opt);
}
langSelect.value = state.lang;
langSelect.addEventListener("change", () => {
  state.lang = langSelect.value;
  localStorage.setItem(LS.lang, state.lang);
  state.statusMsg = "";
  if (bridge && bridge.setLanguage) bridge.setLanguage(state.lang).catch(() => {});
  applyI18n();
});

const autoToggle = $("autoUpdateToggle");
autoToggle.checked = state.autoUpdate;
autoToggle.addEventListener("change", () => {
  state.autoUpdate = autoToggle.checked;
  localStorage.setItem(LS.autoUpdate, state.autoUpdate ? "1" : "0");
  if (state.autoUpdate) autoUpdateSubscription(false);
});

const launchToggle = $("launchToggle");
if (bridge && bridge.getLaunchAtLogin) {
  bridge.getLaunchAtLogin()
    .then((res) => {
      launchToggle.checked = Boolean(res && res.enabled);
      launchToggle.disabled = !(res && res.supported);
      if (res && !res.supported) state.statusMsg = t("launchUnsupported");
      renderSubStatus();
    })
    .catch(() => { launchToggle.disabled = true; });
  launchToggle.addEventListener("change", async () => {
    try {
      const res = await bridge.setLaunchAtLogin(launchToggle.checked);
      launchToggle.checked = Boolean(res && res.enabled);
      if (res && !res.supported) state.statusMsg = t("launchUnsupported");
    } catch (e) {
      launchToggle.checked = !launchToggle.checked;
      state.statusMsg = cleanError(e);
    }
    renderSubStatus();
  });
} else {
  launchToggle.disabled = true;
}

// ---- about ----
$("aboutClose").addEventListener("click", () => { $("aboutModal").hidden = true; });
if ($("aboutBtn")) $("aboutBtn").addEventListener("click", () => { $("aboutModal").hidden = false; });
$("aboutModal").addEventListener("click", (e) => {
  if (e.target === $("aboutModal")) $("aboutModal").hidden = true;
});

// Keep the UI in sync with the main process.
if (bridge && bridge.onCoreStatus) {
  bridge.onCoreStatus((status) => {
    state.connected = Boolean(status && status.running);
    render();
  });
  if (bridge.getCoreStatus) {
    bridge.getCoreStatus()
      .then((status) => {
        state.connected = Boolean(status && status.running);
        render();
      })
      .catch(() => {});
  }
}
if (bridge && bridge.onAutoImport) {
  bridge.onAutoImport((result) => {
    try { applyImport(result, null); } catch { /* main reports failure */ }
  });
}
if (bridge && bridge.setLanguage) bridge.setLanguage(state.lang).catch(() => {});

if (!restoreNodes()) {
  state.nodes = demoNodes();
  state.selectedId = state.nodes[0].id;
}
applyI18n();
// Refresh on launch when the saved subscription is older than 6h.
autoUpdateSubscription(false);

// ---- dock navigation + cards ----
for (const item of document.querySelectorAll(".dock-item")) {
  item.addEventListener("click", () => showTab(item.dataset.tab));
}
$("profileBtn").addEventListener("click", () => showTab("config"));
$("proxyCard").addEventListener("click", () => showTab("nodes"));
$("nodesBack").addEventListener("click", () => showTab("home"));

// ---- live traffic (1s poll while connected) ----
async function pollTraffic() {
  if (!state.connected || !bridge || !bridge.getTraffic) return;
  try {
    const res = await bridge.getTraffic();
    if (res && res.ok) {
      state.traffic = {
        upRate: res.upRate || 0, downRate: res.downRate || 0,
        upTotal: res.upTotal || 0, downTotal: res.downTotal || 0,
      };
      renderTraffic();
    }
  } catch { /* core controller briefly unavailable: keep last values */ }
}
setInterval(pollTraffic, 1000);
