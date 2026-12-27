// Mihomo (Clash Meta) YAML configuration generator.
// The mihomo core is an upstream GPL-3.0 binary bundled at build time
// (MetaCubeX/mihomo); no core source lives in this repo. Windows only
// for now; Android dual-kernel is planned for the next version.
// SSTP nodes are not supported by mihomo and are filtered out here;
// the UI tells the user they are unavailable under this kernel.
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./rules.js"), require("./singbox-config.js"));
  } else {
    root.ProxyMihomo = factory(root.ProxyRules, root.ProxySingBox);
  }
})(typeof self !== "undefined" ? self : this, function (rules, singbox) {
  "use strict";

  const SUPPORTED = new Set([
    "vmess", "vless", "trojan", "shadowsocks", "hysteria2", "tuic",
  ]);

  function yamlScalar(v) {
    if (typeof v === "boolean" || typeof v === "number") return String(v);
    return JSON.stringify(String(v == null ? "" : v));
  }

  // Minimal YAML emitter for the plain maps/lists/scalars we generate.
  function emitYaml(value, indent) {
    const pad = "  ".repeat(indent);
    if (Array.isArray(value)) {
      if (!value.length) return "[]";
      return "\n" + value.map((item) => {
        if (item && typeof item === "object") {
          const body = emitYaml(item, indent + 1).replace(/^\n/, "");
          const lines = body.split("\n");
          lines[0] = `${pad}- ${lines[0].trimStart()}`;
          return lines.join("\n");
        }
        return `${pad}- ${yamlScalar(item)}`;
      }).join("\n");
    }
    if (value && typeof value === "object") {
      const entries = Object.entries(value).filter(([, v]) => v !== undefined);
      if (!entries.length) return "{}";
      return "\n" + entries.map(([k, v]) => {
        if (v && typeof v === "object") return `${pad}${k}:${emitYaml(v, indent + 1)}`;
        return `${pad}${k}: ${yamlScalar(v)}`;
      }).join("\n");
    }
    return ` ${yamlScalar(value)}`;
  }

  function transportFields(node) {
    const kind = String(node.transport || "tcp").toLowerCase();
    if (kind === "ws") {
      const opts = { path: node.path || "/" };
      if (node.host) opts.headers = { Host: node.host };
      return { network: "ws", "ws-opts": opts };
    }
    if (kind === "grpc") {
      return { network: "grpc", "grpc-opts": { "grpc-service-name": node.path || "" } };
    }
    if (kind === "h2" || kind === "http") {
      return {
        network: "h2",
        "h2-opts": { host: node.host ? [node.host] : undefined, path: node.path || "/" },
      };
    }
    if (kind === "httpupgrade") {
      return {
        network: "ws",
        "ws-opts": {
          path: node.path || "/",
          "v2ray-http-upgrade": true,
          headers: node.host ? { Host: node.host } : undefined,
        },
      };
    }
    return {};
  }

  function proxyOf(node, name) {
    const base = { name, server: node.server, port: node.port, udp: true };
    const tlsFields = node.tls
      ? {
          tls: true,
          servername: node.disableSni ? undefined : node.sni || node.server,
          "skip-cert-verify": Boolean(node.insecure),
          alpn: node.alpn && node.alpn.length ? node.alpn : undefined,
          "client-fingerprint": node.fingerprint || undefined,
        }
      : {};
    switch (node.protocol) {
      case "vmess":
        return { ...base, type: "vmess", uuid: node.uuid,
          alterId: node.alterId || 0, cipher: node.security || "auto",
          ...tlsFields, ...transportFields(node) };
      case "vless": {
        const p = { ...base, type: "vless", uuid: node.uuid,
          flow: node.flow || undefined, ...tlsFields, ...transportFields(node) };
        if (node.realityPublicKey) {
          p.tls = true;
          p["reality-opts"] = {
            "public-key": node.realityPublicKey,
            "short-id": node.realityShortId || "",
          };
          if (!p["client-fingerprint"]) p["client-fingerprint"] = "chrome";
        }
        return p;
      }
      case "trojan":
        return { ...base, type: "trojan", password: node.password,
          sni: node.sni || node.server,
          "skip-cert-verify": Boolean(node.insecure),
          alpn: node.alpn && node.alpn.length ? node.alpn : undefined,
          ...transportFields(node) };
      case "shadowsocks":
        return { ...base, type: "ss", cipher: node.method, password: node.password,
          plugin: node.plugin === "obfs-local" ? "obfs" : node.plugin || undefined,
          "plugin-opts": node.pluginOpts ? parsePluginOpts(node) : undefined };
      case "hysteria2":
        return { ...base, type: "hysteria2", password: node.password,
          sni: node.sni || node.server,
          "skip-cert-verify": Boolean(node.insecure),
          alpn: node.alpn && node.alpn.length ? node.alpn : undefined,
          obfs: node.obfs || undefined,
          "obfs-password": node.obfs ? node.obfsPassword || "" : undefined,
          up: node.upMbps ? `${node.upMbps} Mbps` : undefined,
          down: node.downMbps ? `${node.downMbps} Mbps` : undefined,
          ports: node.serverPorts && node.serverPorts.length
            ? node.serverPorts.join(",") : undefined };
      case "tuic":
        return { ...base, type: "tuic", uuid: node.uuid, password: node.password,
          sni: node.sni || node.server,
          "skip-cert-verify": Boolean(node.insecure),
          alpn: node.alpn && node.alpn.length ? node.alpn : ["h3"],
          "congestion-controller": node.congestionControl || "bbr",
          "udp-relay-mode": node.udpRelayMode || "native",
          "reduce-rtt": node.reduceRtt || undefined };
      default:
        throw new Error(`mihomo does not support protocol: ${node.protocol}`);
    }
  }

  function parsePluginOpts(node) {
    const opts = {};
    for (const part of String(node.pluginOpts).split(";")) {
      const [k, v] = part.split("=");
      if (k === "obfs") opts.mode = v;
      else if (k === "obfs-host") opts.host = v;
      else if (k === "mode") opts.mode = v;
      else if (k === "host") opts.host = v;
      else if (k === "path") opts.path = v;
      else if (k === "tls") opts.tls = true;
    }
    return opts;
  }

  /**
   * @returns {{yaml: string, supported: Array, filtered: Array,
   *            selectedName: string|null}}
   * opts: { mode, selectedName, selectedId, mixedPort, controllerPort,
   *         secret }
   */
  function buildMihomoConfig(nodes, opts = {}) {
    const supported = nodes.filter((n) => SUPPORTED.has(n.protocol));
    const filtered = nodes.filter((n) => !SUPPORTED.has(n.protocol));
    if (!supported.length) {
      throw new Error("no nodes supported by the mihomo kernel");
    }
    const names = singbox.uniqueTags(supported);
    let selectedName = names[0];
    if (opts.selectedId) {
      const idx = supported.findIndex((n) => n.id === opts.selectedId);
      if (idx >= 0) selectedName = names[idx];
    } else if (opts.selectedName && names.includes(opts.selectedName)) {
      selectedName = opts.selectedName;
    }
    const mode = opts.mode || "rule";

    const pushRules = [
      ...rules.PUSH_DIRECT_DOMAINS.map((d) => `DOMAIN,${d},DIRECT`),
      ...rules.PUSH_DIRECT_SUFFIXES.map(
        (d) => `DOMAIN-SUFFIX,${d.replace(/^\./, "")},DIRECT`),
    ];
    const config = {
      "mixed-port": opts.mixedPort || 2080,
      "allow-lan": false,
      mode: mode === "global" ? "global" : mode === "direct" ? "direct" : "rule",
      "log-level": "info",
      ipv6: true,
      "external-controller": `127.0.0.1:${opts.controllerPort || 9091}`,
      secret: opts.secret || "",
      // GEOIP rules need geoip.metadb; fetch it via a CDN mirror so the
      // first start does not depend on direct GitHub access.
      "geox-url": {
        geoip: "https://cdn.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.metadb",
      },
      "geo-auto-update": true,
      "geo-update-interval": 24,
      dns: {
        enable: true,
        ipv6: true,
        "enhanced-mode": "fake-ip",
        "fake-ip-range": "198.18.0.1/16",
        nameserver: ["223.5.5.5", "119.29.29.29"],
        fallback: ["https://1.1.1.1/dns-query", "https://8.8.8.8/dns-query"],
      },
      proxies: supported.map((node, i) => proxyOf(node, names[i])),
      "proxy-groups": [
        { name: "PROXY", type: "select", proxies: ["AUTO", ...names] },
        {
          name: "AUTO", type: "url-test", proxies: names,
          url: "https://www.gstatic.com/generate_204",
          interval: 180, tolerance: 50,
        },
      ],
      rules: [
        ...pushRules,
        "GEOIP,LAN,DIRECT,no-resolve",
        "GEOIP,CN,DIRECT",
        "MATCH,PROXY",
      ],
    };
    return {
      yaml: emitYaml(config, 0).replace(/^\n/, "") + "\n",
      supported, filtered, selectedName,
    };
  }

  return { buildMihomoConfig, proxyOf, SUPPORTED };
});
