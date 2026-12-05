// MCP Apps (SEP-1865, spec 2026-01-26) view for scan results.
// The HTML is fully self-contained (no external scripts, styles, fonts or network
// access) so it runs under the host's default restrictive CSP. It speaks the
// MCP Apps postMessage JSON-RPC protocol directly instead of bundling the SDK.
// Keep the embedded script free of backticks and "${" so it stays a plain string.

export const RESULTS_VIEW_URI = "ui://tradingview-scanner/results.html";
export const MCP_APPS_PROTOCOL_VERSION = "2026-01-26";

export const RESULTS_VIEW_HTML = String.raw`<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>TradingView Scanner 结果</title>
<style>
:root {
  color-scheme: light dark;
  --bg: var(--color-background-primary, light-dark(#ffffff, #1a1a1a));
  --bg-alt: var(--color-background-secondary, light-dark(#f5f5f4, #242424));
  --fg: var(--color-text-primary, light-dark(#1c1917, #f5f5f4));
  --fg-muted: var(--color-text-secondary, light-dark(#57534e, #a8a29e));
  --border: var(--color-border-primary, light-dark(#e7e5e4, #3a3a3a));
  --up: var(--color-text-success, light-dark(#15803d, #4ade80));
  --down: var(--color-text-danger, light-dark(#b91c1c, #f87171));
  --warn-bg: var(--color-background-warning, light-dark(#fef3c7, #3b2f12));
  --font: var(--font-sans, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
  --mono: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
  --radius: var(--border-radius-md, 8px);
}
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"] { color-scheme: dark; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--fg); font: 13px/1.45 var(--font); }
#app { padding: 12px; }
header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; margin-bottom: 8px; }
h1 { font-size: 15px; margin: 0; font-weight: 600; }
.meta { color: var(--fg-muted); font-size: 12px; }
.toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 8px; }
input[type="search"] { flex: 1 1 160px; min-width: 120px; padding: 5px 8px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg); color: var(--fg); font: inherit; }
button { padding: 5px 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--bg-alt); color: var(--fg); font: inherit; cursor: pointer; }
button:disabled { opacity: .45; cursor: default; }
.table-wrap { overflow: auto; border: 1px solid var(--border); border-radius: var(--radius); }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: 6px 10px; text-align: left; white-space: nowrap; border-bottom: 1px solid var(--border); }
th { position: sticky; top: 0; background: var(--bg-alt); font-weight: 600; cursor: pointer; user-select: none; }
th[aria-sort="ascending"]::after { content: " \25B2"; font-size: 10px; }
th[aria-sort="descending"]::after { content: " \25BC"; font-size: 10px; }
td.num, th.num { text-align: right; }
tbody tr:last-child td { border-bottom: none; }
tbody tr:hover td { background: var(--bg-alt); }
.sym { font-family: var(--mono); font-weight: 600; }
a.sym { color: inherit; text-decoration: underline dotted; cursor: pointer; }
.desc { max-width: 260px; overflow: hidden; text-overflow: ellipsis; color: var(--fg-muted); }
.up { color: var(--up); }
.down { color: var(--down); }
.notice { margin: 8px 0; padding: 6px 10px; border-radius: var(--radius); background: var(--warn-bg); font-size: 12px; }
.error { color: var(--down); }
.empty { padding: 16px; text-align: center; color: var(--fg-muted); }
footer { margin-top: 8px; color: var(--fg-muted); font-size: 11px; }
[hidden] { display: none !important; }
</style>
</head>
<body>
<div id="app">
  <header>
    <h1 id="title">TradingView Scanner</h1>
    <span class="meta" id="summary">等待结果…</span>
  </header>
  <div class="toolbar" id="toolbar" hidden>
    <input type="search" id="filter" placeholder="筛选代码或名称" aria-label="筛选代码或名称">
    <button type="button" id="prev" hidden>上一页</button>
    <button type="button" id="next" hidden>下一页</button>
  </div>
  <div class="notice" id="notice" hidden></div>
  <div class="table-wrap" id="table-wrap" hidden>
    <table>
      <thead><tr id="head"></tr></thead>
      <tbody id="body"></tbody>
    </table>
  </div>
  <div class="empty" id="empty" hidden></div>
  <footer id="footer"></footer>
</div>
<script>
(function () {
  "use strict";
  var PROTOCOL_VERSION = "2026-01-26";
  var LABELS = {
    symbol: "代码", name: "名称", description: "公司", close: "收盘/现价", change: "涨跌幅 %",
    change_abs: "涨跌额", volume: "成交量", relative_volume_10d_calc: "相对成交量",
    market_cap_basic: "市值", exchange: "交易所", update_mode: "数据模式", sector: "板块",
    industry: "行业", type: "类型", subtype: "子类型"
  };
  var PERCENT_FIELDS = /(^change$|^change\||^perf|_percent|^gap$|^ADR|volatility)/i;
  var BIG_FIELDS = /(volume$|^volume|market_cap|value_traded|shares|revenue|income|ebitda)/i;

  var state = {
    hostCapabilities: {}, toolName: null, toolInput: null, result: null,
    rows: [], columns: [], sortKey: null, sortDir: 0, filter: "", loading: false
  };
  var nextId = 1;
  var pending = {};
  var el = function (id) { return document.getElementById(id); };

  function post(message) { window.parent.postMessage(message, "*"); }
  function request(method, params) {
    var id = nextId++;
    post({ jsonrpc: "2.0", id: id, method: method, params: params });
    return new Promise(function (resolve, reject) { pending[id] = { resolve: resolve, reject: reject }; });
  }
  function notify(method, params) { post({ jsonrpc: "2.0", method: method, params: params || {} }); }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var msg = event.data;
    if (!msg || msg.jsonrpc !== "2.0") return;
    if (msg.id !== undefined && msg.method === undefined) {
      var waiter = pending[msg.id];
      if (!waiter) return;
      delete pending[msg.id];
      if (msg.error) waiter.reject(new Error(msg.error.message || "Request failed"));
      else waiter.resolve(msg.result);
      return;
    }
    if (typeof msg.method !== "string") return;
    var params = msg.params || {};
    if (msg.id !== undefined) {
      if (msg.method === "ui/resource-teardown" || msg.method === "ping") {
        post({ jsonrpc: "2.0", id: msg.id, result: {} });
      } else {
        post({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
      }
      return;
    }
    switch (msg.method) {
      case "ui/notifications/tool-input":
        state.toolInput = params.arguments || {};
        break;
      case "ui/notifications/tool-result":
        handleResult(params);
        break;
      case "ui/notifications/tool-cancelled":
        showMessage("工具调用已取消" + (params.reason ? "：" + params.reason : ""), true);
        break;
      case "ui/notifications/host-context-changed":
        applyHostContext(params);
        break;
    }
  });

  function applyHostContext(ctx) {
    if (!ctx) return;
    var root = document.documentElement;
    if (ctx.theme === "light" || ctx.theme === "dark") root.setAttribute("data-theme", ctx.theme);
    var vars = ctx.styles && ctx.styles.variables;
    if (vars) {
      Object.keys(vars).forEach(function (key) {
        if (key.indexOf("--") === 0 && typeof vars[key] === "string") root.style.setProperty(key, vars[key]);
      });
    }
    var fonts = ctx.styles && ctx.styles.css && ctx.styles.css.fonts;
    if (typeof fonts === "string" && !document.getElementById("host-fonts")) {
      var style = document.createElement("style");
      style.id = "host-fonts";
      style.textContent = fonts;
      document.head.appendChild(style);
    }
    if (ctx.toolInfo && ctx.toolInfo.tool && typeof ctx.toolInfo.tool.name === "string") {
      state.toolName = ctx.toolInfo.tool.name;
    }
    var dims = ctx.containerDimensions;
    if (dims && typeof dims.maxHeight === "number") root.style.maxHeight = dims.maxHeight + "px";
    if (dims && typeof dims.height === "number") root.style.height = "100vh";
  }

  function payloadOf(result) {
    if (!result) return null;
    if (result.structuredContent && typeof result.structuredContent === "object") return result.structuredContent;
    var content = Array.isArray(result.content) ? result.content : [];
    for (var i = 0; i < content.length; i++) {
      if (content[i] && content[i].type === "text") {
        try { return JSON.parse(content[i].text); } catch (e) { /* not JSON */ }
      }
    }
    return null;
  }

  function handleResult(result) {
    var payload = payloadOf(result);
    if (!payload) { showMessage("无法解析工具结果", true); return; }
    if (result.isError || payload.error) {
      var err = payload.error || {};
      showMessage("请求失败：" + (err.code ? err.code + " - " : "") + (err.message || "未知错误"), true);
      return;
    }
    state.result = payload;
    state.rows = Array.isArray(payload.data) ? payload.data : [];
    var meta = payload.meta || {};
    if (!state.toolName) state.toolName = Array.isArray(meta.requestedSymbols) ? "get_stock_snapshots" : "scan_stocks";
    var fields = Array.isArray(meta.fields) ? meta.fields.slice() : [];
    if (!fields.length && state.rows.length) fields = Object.keys(state.rows[0]).filter(function (k) { return k !== "symbol"; });
    state.columns = ["symbol"].concat(fields.filter(function (f) { return f !== "symbol"; }));
    render();
  }

  function showMessage(text, isError) {
    el("summary").textContent = "";
    el("toolbar").hidden = true;
    el("table-wrap").hidden = true;
    var empty = el("empty");
    empty.hidden = false;
    empty.className = isError ? "empty error" : "empty";
    empty.textContent = text;
    reportSize();
  }

  function isNumber(v) { return typeof v === "number" && isFinite(v); }
  function abbreviate(n) {
    var abs = Math.abs(n);
    var units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
    for (var i = 0; i < units.length; i++) {
      if (abs >= units[i][0]) return (n / units[i][0]).toFixed(2) + units[i][1];
    }
    return String(Math.round(n * 100) / 100);
  }
  function formatCell(field, value) {
    if (value === null || value === undefined) return { text: "—" };
    if (isNumber(value)) {
      if (PERCENT_FIELDS.test(field)) {
        return { text: (value > 0 ? "+" : "") + value.toFixed(2) + "%", cls: value > 0 ? "up" : value < 0 ? "down" : "" };
      }
      if (BIG_FIELDS.test(field)) return { text: abbreviate(value) };
      if (field === "change_abs") return { text: (value > 0 ? "+" : "") + value.toFixed(2), cls: value > 0 ? "up" : value < 0 ? "down" : "" };
      var digits = Math.abs(value) >= 1 ? 2 : 4;
      return { text: value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: field === "close" ? 2 : 0 }) };
    }
    if (Array.isArray(value)) return { text: value.join(", ") };
    if (typeof value === "object") return { text: JSON.stringify(value) };
    return { text: String(value) };
  }

  function compare(a, b) {
    var x = a[state.sortKey], y = b[state.sortKey];
    if (x === y) return 0;
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    if (isNumber(x) && isNumber(y)) return (x - y) * state.sortDir;
    return String(x).localeCompare(String(y)) * state.sortDir;
  }

  function visibleRows() {
    var q = state.filter.trim().toLowerCase();
    var rows = state.rows.filter(function (row) {
      if (!q) return true;
      return ["symbol", "name", "description"].some(function (k) {
        return typeof row[k] === "string" && row[k].toLowerCase().indexOf(q) !== -1;
      });
    });
    if (state.sortKey && state.sortDir) rows = rows.slice().sort(compare);
    return rows;
  }

  function render() {
    var payload = state.result || {};
    var meta = payload.meta || {};
    var isSnapshot = state.toolName === "get_stock_snapshots";
    el("title").textContent = isSnapshot ? "股票快照" : "股票筛选结果";
    var parts = [];
    if (isSnapshot) {
      parts.push("返回 " + state.rows.length + " / 请求 " + (Array.isArray(meta.requestedSymbols) ? meta.requestedSymbols.length : state.rows.length) + " 个代码");
    } else {
      var start = isNumber(meta.offset) ? meta.offset : 0;
      parts.push(state.rows.length ? "第 " + (start + 1) + "–" + (start + state.rows.length) + " 条" : "0 条");
      if (isNumber(meta.totalCount)) parts.push("共 " + meta.totalCount.toLocaleString("en-US") + " 条匹配");
      if (meta.preset) parts.push("预设 " + meta.preset);
      if (meta.sort && meta.sort.field) parts.push("排序 " + meta.sort.field + " " + (meta.sort.direction === "asc" ? "↑" : "↓"));
    }
    if (meta.fetchedAt) {
      var d = new Date(meta.fetchedAt);
      if (!isNaN(d.getTime())) parts.push("获取于 " + d.toLocaleString());
    }
    el("summary").textContent = parts.join(" · ");

    var notice = el("notice");
    if (Array.isArray(meta.missingSymbols) && meta.missingSymbols.length) {
      notice.hidden = false;
      notice.textContent = "未找到：" + meta.missingSymbols.join(", ");
    } else {
      notice.hidden = true;
    }

    var canPage = !isSnapshot && !!(state.hostCapabilities && state.hostCapabilities.serverTools) && state.toolInput !== null;
    var limit = isNumber(meta.limit) ? meta.limit : state.rows.length;
    var offset = isNumber(meta.offset) ? meta.offset : 0;
    el("prev").hidden = !canPage;
    el("next").hidden = !canPage;
    el("prev").disabled = state.loading || offset <= 0;
    el("next").disabled = state.loading || !meta.hasMore;
    el("prev").onclick = function () { page(Math.max(0, offset - limit)); };
    el("next").onclick = function () { if (isNumber(meta.nextOffset)) page(meta.nextOffset); };

    el("toolbar").hidden = false;
    var head = el("head");
    head.textContent = "";
    state.columns.forEach(function (field) {
      var th = document.createElement("th");
      th.textContent = LABELS[field] || field;
      th.title = field;
      th.scope = "col";
      var sample = state.rows.find(function (r) { return r[field] !== null && r[field] !== undefined; });
      if (sample && isNumber(sample[field])) th.className = "num";
      if (state.sortKey === field && state.sortDir) th.setAttribute("aria-sort", state.sortDir > 0 ? "ascending" : "descending");
      th.onclick = function () {
        if (state.sortKey !== field) { state.sortKey = field; state.sortDir = th.className === "num" ? -1 : 1; }
        else state.sortDir = -state.sortDir;
        render();
      };
      head.appendChild(th);
    });

    var body = el("body");
    body.textContent = "";
    var rows = visibleRows();
    var canOpen = !!(state.hostCapabilities && state.hostCapabilities.openLinks);
    rows.forEach(function (row) {
      var tr = document.createElement("tr");
      state.columns.forEach(function (field) {
        var td = document.createElement("td");
        if (field === "symbol") {
          var sym = String(row.symbol || "");
          var node = document.createElement(canOpen ? "a" : "span");
          node.className = "sym";
          node.textContent = sym;
          if (canOpen) {
            node.title = "在 TradingView 打开";
            node.onclick = function () {
              request("ui/open-link", { url: "https://www.tradingview.com/symbols/" + encodeURIComponent(sym.replace(":", "-")) + "/" }).catch(function () {});
            };
          }
          td.appendChild(node);
        } else {
          var cell = formatCell(field, row[field]);
          td.textContent = cell.text;
          var cls = [];
          if (isNumber(row[field])) cls.push("num");
          if (cell.cls) cls.push(cell.cls);
          if (field === "description") { cls.push("desc"); td.title = cell.text; }
          td.className = cls.join(" ");
        }
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });

    el("table-wrap").hidden = rows.length === 0;
    var empty = el("empty");
    empty.className = "empty";
    empty.hidden = rows.length !== 0;
    empty.textContent = state.rows.length ? "没有符合筛选文字的行" : "没有匹配的股票";
    el("footer").textContent = typeof meta.warning === "string" ? meta.warning : "";
    reportSize();
  }

  function page(offset) {
    if (state.loading || !state.toolInput) return;
    state.loading = true;
    render();
    var args = {};
    Object.keys(state.toolInput).forEach(function (k) { args[k] = state.toolInput[k]; });
    args.offset = offset;
    request("tools/call", { name: "scan_stocks", arguments: args }).then(function (result) {
      state.loading = false;
      state.toolInput = args;
      handleResult(result);
    }, function (error) {
      state.loading = false;
      render();
      el("notice").hidden = false;
      el("notice").textContent = "翻页失败：" + (error && error.message ? error.message : "未知错误");
      reportSize();
    });
  }

  var lastW = 0, lastH = 0, sizeTimer = null;
  function reportSize() {
    if (sizeTimer) return;
    sizeTimer = setTimeout(function () {
      sizeTimer = null;
      var w = Math.ceil(document.documentElement.scrollWidth);
      var h = Math.ceil(document.documentElement.scrollHeight);
      if (w === lastW && h === lastH) return;
      lastW = w; lastH = h;
      notify("ui/notifications/size-changed", { width: w, height: h });
    }, 30);
  }
  if (typeof ResizeObserver === "function") new ResizeObserver(reportSize).observe(document.body);

  el("filter").addEventListener("input", function (event) { state.filter = event.target.value; render(); });

  request("ui/initialize", {
    protocolVersion: PROTOCOL_VERSION,
    appInfo: { name: "tradingview-scanner-results", version: "1.0.0" },
    appCapabilities: { availableDisplayModes: ["inline"] }
  }).then(function (result) {
    result = result || {};
    state.hostCapabilities = result.hostCapabilities || {};
    applyHostContext(result.hostContext);
    notify("ui/notifications/initialized", {});
    reportSize();
  }, function (error) {
    showMessage("初始化失败：" + (error && error.message ? error.message : "未知错误"), true);
  });
})();
</script>
</body>
</html>
`;
