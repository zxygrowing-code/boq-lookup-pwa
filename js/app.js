/*
 * app.js — 查价助手（移动端 PWA）UI 控制器
 * 查询逻辑 100% 复用桌面端 lookup_engine.js；本文件只负责 iPhone 竖屏交互与渲染。
 * 数据仅来自本机 IndexedDB，不发起任何业务网络请求。
 */
(function () {
  'use strict';

  var APP_VERSION = '1.0.0';
  var E = window.BoqEngine;
  var L = window.LookupEngine;
  var P = window.PackCodec;
  var S = window.LocalStore;
  var MAX_EXTRA = L.MAX_LOOKUP_EXTRA_COLS || 6;
  var PAGE = 40;
  var HIST_MAX = 20;
  var LS_KEYS = { view: 'boqm_view', extras: 'boqm_extra_cols', hist: 'boqm_history' };

  var state = {
    payload: null,
    info: null,
    index: null,
    avail: null,
    rules: null,
    extras: [],
    view: 'card',
    filter: 'all',
    result: null,
    filtered: [],
    shown: PAGE,
    history: [],
    extraSearch: '',
    pendingFile: null
  };

  function $(id) { return document.getElementById(id); }
  var els = {
    header: $('appHeader'), q: $('q'), btnClearQ: $('btnClearQ'), btnSearch: $('btnSearch'),
    freshPill: $('freshPill'), btnOpenData: $('btnOpenData'), btnOpenExtras: $('btnOpenExtras'),
    extraCount: $('extraCount'), extraCount2: $('extraCount2'), filters: $('filters'),
    historyRow: $('historyRow'), statusBar: $('statusBar'), suggestBar: $('suggestBar'),
    results: $('results'), emptyState: $('emptyState'),
    backdrop: $('sheetBackdrop'), dataSheetBody: $('dataSheetBody'), btnImport: $('btnImport'),
    extraSelected: $('extraSelected'), extraSearch: $('extraSearch'), extraPicker: $('extraPicker'), btnExtraClear: $('btnExtraClear'),
    detailTitle: $('sheetDetailTitle'), detailBody: $('detailBody'), detailFoot: $('detailFoot'),
    pwdInput: $('pwdInput'), pwdError: $('pwdError'), pwdFileName: $('pwdFileName'), btnPwdOk: $('btnPwdOk'),
    busy: $('busy'), busyText: $('busyText'), toast: $('toast'), fileInput: $('fileInput')
  };

  // ---------------- 工具函数 ----------------
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtMoney(v) {
    if (v === null || v === undefined || v === '') return '';
    if (typeof v !== 'number' || !Number.isFinite(v)) return String(v);
    return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtDate(iso, withTime) {
    if (!iso) return '-';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    var s = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    return withTime ? s + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : s;
  }
  function fmtSize(n) {
    if (!n && n !== 0) return '-';
    if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
    return (n / 1024).toFixed(1) + ' KB';
  }
  // 与桌面端 computeFreshness 一致：≤7 天绿、>7 天黄、>14 天红
  function freshness(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return { cls: 'g', days: null, label: '已导入' };
    var now = new Date();
    var days = Math.max(0, Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
      - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000));
    var label = days === 0 ? '今天' : (days + ' 天前');
    if (days > 14) return { cls: 'r', days: days, label: label + ' · 请尽快更新' };
    if (days > 7) return { cls: 'y', days: days, label: label + ' · 建议更新' };
    return { cls: 'g', days: days, label: label };
  }
  function lsGet(k, def) {
    try { var v = localStorage.getItem(k); return v === null ? def : JSON.parse(v); } catch (e) { return def; }
  }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function isStandalone() {
    return window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  }

  var toastTimer = null;
  function toast(msg, type) {
    els.toast.textContent = msg;
    els.toast.className = 'toast' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.add('hidden'); }, type === 'err' ? 4200 : 2200);
  }
  function busy(on, text) {
    els.busyText.textContent = text || '处理中…';
    els.busy.classList.toggle('hidden', !on);
  }

  async function copyText(txt) {
    if (!txt) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(txt);
        return true;
      }
    } catch (e) {}
    try {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.setAttribute('readonly', '');
      ta.className = 'visually-hidden';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, txt.length);
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e2) { return false; }
  }

  // ---------------- 底部抽屉 ----------------
  var openSheetId = null;
  function openSheet(id) {
    closeSheets();
    $(id).classList.remove('hidden');
    els.backdrop.classList.remove('hidden');
    openSheetId = id;
    document.body.style.overflow = 'hidden';
  }
  function closeSheets() {
    document.querySelectorAll('.sheet').forEach(function (s) { s.classList.add('hidden'); });
    els.backdrop.classList.add('hidden');
    openSheetId = null;
    document.body.style.overflow = '';
  }

  // ---------------- 数据加载 ----------------
  function activatePayload(payload, info) {
    var c = payload.catalogs || {};
    state.payload = payload;
    state.info = info;
    state.rules = payload.rules || null;
    state.index = L.buildUnifiedLookupIndex(c.country, c.master, c.status);
    state.avail = L.getAvailableLookupExtraCols(c.country, c.status);
    var stored = lsGet(LS_KEYS.extras, null);
    var base = Array.isArray(stored) ? stored : ((payload.prefs && payload.prefs.lookupExtraCols) || []);
    state.extras = base.filter(function (k, i, arr) { return state.avail.allMap.has(k) && arr.indexOf(k) === i; }).slice(0, MAX_EXTRA);
    renderFresh();
    renderExtraCount();
    if (L.parseQueryTokens(els.q.value).length) runSearch(); else renderIdle();
  }

  async function loadFromStorage() {
    try {
      var stored = await S.loadPack();
      if (!stored) { renderOnboarding(); return; }
      var payload = await P.gunzipToJson(stored.gz);
      P.validatePayload(payload);
      activatePayload(payload, stored.info);
    } catch (e) {
      renderOnboarding('读取本机数据失败：' + (e && e.message ? e.message : e) + '。请重新导入数据包。');
    }
  }

  async function handleFile(file) {
    if (!file) return;
    var buf;
    try {
      buf = await file.arrayBuffer();
      P.parseHeader(buf);
    } catch (e) {
      toast(e && e.message ? e.message : '无法读取该文件', 'err');
      return;
    }
    var h = P.parseHeader(buf);
    if (h.encrypted) {
      state.pendingFile = { buf: buf, name: file.name, size: file.size };
      els.pwdFileName.textContent = '文件：' + file.name + '（' + fmtSize(file.size) + '，已加密）';
      els.pwdInput.value = '';
      els.pwdError.classList.add('hidden');
      openSheet('sheetPwd');
      setTimeout(function () { els.pwdInput.focus(); }, 280);
    } else {
      await importBuffer(buf, '', file.name, file.size);
    }
  }

  async function importBuffer(buf, password, fileName, fileSize) {
    busy(true, password ? '正在解密…' : '正在解压校验…');
    try {
      var un = await P.unwrapToGzip(buf, password);
      busy(true, '正在解压校验…');
      var payload = await P.gunzipToJson(un.gz);
      P.validatePayload(payload);
      var info = {
        fileName: fileName,
        fileSize: fileSize,
        encrypted: un.encrypted,
        importedAt: new Date().toISOString(),
        createdAt: payload.createdAt || '',
        gzSize: un.gz.length,
        summary: P.summarize(payload),
        appVersion: APP_VERSION
      };
      busy(true, '正在写入本机存储…');
      await S.savePack(un.gz, info); // 原子写入：失败时旧数据保持不变
      S.requestPersist();
      state.pendingFile = null;
      closeSheets();
      activatePayload(payload, info);
      busy(false);
      var total = (info.summary.country ? info.summary.country.count : 0)
        + (info.summary.master ? info.summary.master.count : 0)
        + (info.summary.status ? info.summary.status.count : 0);
      toast('✅ 导入成功 · 三库共 ' + total.toLocaleString('en-US') + ' 条', 'ok');
    } catch (e) {
      busy(false);
      if (e && (e.code === 'BAD_PASSWORD' || e.code === 'NEED_PASSWORD') && openSheetId === 'sheetPwd') {
        els.pwdError.textContent = e.message;
        els.pwdError.classList.remove('hidden');
        els.pwdInput.select();
        return;
      }
      toast('导入失败：' + (e && e.message ? e.message : e) + '（本机原有数据未受影响）', 'err');
    }
  }

  async function clearAllData() {
    if (!window.confirm('确定清除本机保存的全部价格数据？\n清除后需重新导入数据包才能查询。')) return;
    try {
      await S.clearPack();
      state.payload = state.info = state.index = state.avail = state.rules = state.result = null;
      state.filtered = [];
      closeSheets();
      renderFresh();
      renderExtraCount();
      els.statusBar.classList.add('hidden');
      els.suggestBar.classList.add('hidden');
      renderOnboarding();
      toast('已清除本机全部价格数据', 'ok');
    } catch (e) {
      toast('清除失败：' + e.message, 'err');
    }
  }

  // ---------------- 查询 ----------------
  function isAlertRow(r) {
    return E.isAbnormalProductOrSalesStatus(r.productStatus)
      || E.isAbnormalProductOrSalesStatus(r.salesStatus)
      || E.isAbnormalReleaseStatus(r.releasedState);
  }
  function applyFilter(rows) {
    if (state.filter === 'priced') return rows.filter(function (r) { return r.fobC !== null || r.mstpDzd !== null; });
    if (state.filter === 'alert') return rows.filter(isAlertRow);
    return rows;
  }

  function runSearch(opts) {
    var raw = els.q.value || '';
    var tokens = L.parseQueryTokens(raw);
    if (!tokens.length) {
      state.result = null;
      renderIdle();
      return;
    }
    if (!state.index) {
      if (opts && opts.save) toast('请先导入离线数据包', 'warn');
      return;
    }
    state.result = L.searchUnifiedCatalog(state.index, raw, state.rules, { maxPerToken: 100, maxTotal: 300 });
    state.shown = PAGE;
    if (opts && opts.save) addHistory(raw);
    renderResults();
  }

  var debounceTimer = null;
  function scheduleSearch() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () { runSearch(); }, 260);
  }

  function autoGrow() {
    var t = els.q;
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 92) + 'px';
    els.btnClearQ.classList.toggle('hidden', !t.value);
  }

  function setQuery(text, save) {
    els.q.value = text;
    autoGrow();
    runSearch({ save: !!save });
    window.scrollTo({ top: 0 });
  }

  // ---------------- 搜索历史 ----------------
  function addHistory(raw) {
    var v = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!v) return;
    var up = v.toUpperCase();
    state.history = [v].concat(state.history.filter(function (h) { return h.toUpperCase() !== up; })).slice(0, HIST_MAX);
    lsSet(LS_KEYS.hist, state.history);
    renderHistory();
  }
  function renderHistory() {
    if (!state.history.length || !state.index) {
      els.historyRow.classList.add('hidden');
      return;
    }
    els.historyRow.innerHTML = '<span class="history-label">最近</span>'
      + state.history.map(function (h, i) {
        return '<button type="button" class="hist-chip" data-hist="' + i + '">' + esc(h) + '</button>';
      }).join('')
      + '<button type="button" class="hist-clear" data-hist-clear>清空</button>';
    els.historyRow.classList.remove('hidden');
  }

  // ---------------- 渲染：状态与空态 ----------------
  function oldestUpdatedAt() {
    var s = state.info && state.info.summary;
    if (!s) return '';
    var list = [s.country, s.master, s.status].filter(Boolean).map(function (x) { return x.updatedAt; }).filter(Boolean);
    list.sort();
    return list[0] || s.createdAt || '';
  }
  function renderFresh() {
    if (!state.info) {
      els.freshPill.className = 'fresh-pill fresh-gray';
      els.freshPill.textContent = '未导入数据 · 点此导入';
      return;
    }
    var iso = oldestUpdatedAt();
    var f = freshness(iso);
    var map = { g: 'fresh-green', y: 'fresh-yellow', r: 'fresh-red' };
    els.freshPill.className = 'fresh-pill ' + map[f.cls];
    els.freshPill.textContent = '数据 ' + fmtDate(iso).slice(5) + ' · ' + f.label;
  }

  function showEmpty(html) {
    els.results.innerHTML = '';
    els.emptyState.innerHTML = html;
    els.emptyState.classList.remove('hidden');
  }

  function renderOnboarding(errMsg) {
    els.historyRow.classList.add('hidden');
    showEmpty(''
      + (errMsg ? '<p class="error-text">' + esc(errMsg) + '</p>' : '')
      + '<div class="empty-ico" aria-hidden="true">📦</div>'
      + '<h3>还没有导入价格数据</h3>'
      + '<ol>'
      + '<li>在电脑桌面端「基础产品库」点击 <b>📱 导出手机离线数据包</b></li>'
      + '<li>把 <code>.boqpack</code> 文件传到 iPhone「文件」App（隔空投送 / iCloud Drive / 微信 →「用其他应用打开」→「存储到文件」）</li>'
      + '<li>点击下方按钮选择该文件，数据只会保存在本机</li>'
      + '</ol>'
      + '<button type="button" class="btn-primary btn-block" data-action="import">导入数据包</button>');
  }

  function renderIdle() {
    els.statusBar.classList.add('hidden');
    els.suggestBar.classList.add('hidden');
    renderHistory();
    if (!state.index) { renderOnboarding(); return; }
    showEmpty('<div class="empty-ico" aria-hidden="true">🔎</div>'
      + '<h3>已离线索引 ' + state.index.totalEntries.toLocaleString('en-US') + ' 条记录</h3>'
      + '<p>输入物料号、内部型号或外部型号，一框通查国家库 / 全量库 / 状态库。<br>多个型号可用中英文逗号、空格或换行分隔。</p>'
      + '<p class="hint">提示：轻点型号、物料号或任意价格即可一键复制。</p>');
  }

  // ---------------- 渲染：结果 ----------------
  function renderResults() {
    var res = state.result;
    renderHistory();
    if (!res) { renderIdle(); return; }
    state.filtered = applyFilter(res.rows);

    var parts = ['<span>关键词 <strong>' + res.tokens.length + '</strong> · 命中 <strong>' + res.rows.length + '</strong> 条'
      + (state.filter !== 'all' ? ' · 筛选后 <strong>' + state.filtered.length + '</strong>' : '')
      + (res.truncated ? '（已按相关度截取）' : '') + '</span>'];
    if (res.missedTokens.length) {
      parts.push('<span class="missed">未命中：' + res.missedTokens.map(esc).join('、') + '</span>');
    }
    els.statusBar.innerHTML = parts.join('');
    els.statusBar.classList.remove('hidden');

    if (res.suggestions && res.suggestions.length) {
      els.suggestBar.innerHTML = '<span>规则词典建议：</span>' + res.suggestions.map(function (s) {
        return '<button type="button" class="suggest-chip" data-sug-from="' + esc(s.rawToken) + '" data-sug-to="' + esc(s.suggestedTarget) + '">'
          + '「' + esc(s.rawToken) + '」' + esc(s.ruleType) + ' → <b>' + esc(s.suggestedTarget) + '</b>　点此查询</button>';
      }).join('');
      els.suggestBar.classList.remove('hidden');
    } else {
      els.suggestBar.classList.add('hidden');
    }

    if (!state.filtered.length) {
      showEmpty(res.rows.length
        ? '<div class="empty-ico" aria-hidden="true">🧹</div><h3>当前筛选下没有结果</h3><p>切换到「全部」查看全部 ' + res.rows.length + ' 条命中。</p>'
        : '<div class="empty-ico" aria-hidden="true">🤷</div><h3>三库中未直接命中</h3><p>请检查型号拼写，或尝试只输入型号的核心部分（如 HFW2441S）。</p>');
      return;
    }
    els.emptyState.classList.add('hidden');
    if (state.view === 'table') renderTable(); else renderCards();
  }

  function extraMeta(k) {
    var m = state.avail && state.avail.allMap.get(k);
    return { name: m ? m.name : k.replace(/^(country:|status:)/, ''), isCountry: k.indexOf('country:') === 0 };
  }
  function readExtra(r, k) {
    var v = L.readLookupExtraValue(r, k, state.index.statusExtraPosMap, state.index.statusExtraPosLowerMap);
    return v.isNum ? (v.value !== null ? fmtMoney(v.value) : '') : (v.value || '');
  }

  function kv(label, val, cls, extraCls) {
    var has = val !== '' && val !== null && val !== undefined;
    return '<div class="kv' + (has ? ' copyable' : '') + (extraCls ? ' ' + extraCls : '') + '"'
      + (has ? ' data-copy="' + esc(val) + '" data-label="' + esc(label) + '"' : '') + '>'
      + '<span class="lbl">' + esc(label) + '</span>'
      + '<span class="val ' + (has ? (cls || '') : 'empty') + '">' + (has ? esc(val) : '—') + '</span></div>';
  }

  function cardHtml(r, i) {
    var accCls = r.accountLabel ? (r.isAccount ? 'acc-acc' : 'acc-std') : 'acc-none';
    var accTxt = r.accountLabel || '国家库未收录';
    var h = '<article class="card">';
    h += '<div class="card-head"><span class="idx">' + (i + 1) + '</span>'
      + '<code class="pn copyable" data-copy="' + esc(r.partNo) + '" data-label="Part No.">' + esc(r.partNo) + '</code>'
      + '<span class="acc-pill ' + accCls + '"' + (r.accountLabel ? ' data-copy="' + esc(r.accountLabel) + '" data-label="Account"' : '') + '>' + esc(accTxt) + '</span></div>';

    h += '<div class="models">';
    [['INT', 'Internal Model', r.internalModel], ['EXT', 'External Model', r.externalModel]].forEach(function (m) {
      h += m[2]
        ? '<div class="model copyable" data-copy="' + esc(m[2]) + '" data-label="' + m[1] + '"><span class="lbl">' + m[0] + '</span><span class="val">' + esc(m[2]) + '</span></div>'
        : '<div class="model"><span class="lbl">' + m[0] + '</span><span class="val empty">无 ' + m[1] + '</span></div>';
    });
    h += '</div>';

    // 国家产品库
    h += '<div class="block block-country"><div class="block-title">国家产品库</div>';
    if (r.countryRec) {
      h += '<div class="price-main">' + priceBox('FOB C(USD)', r.fobC) + priceBox('MSTP(DZD)', r.mstpDzd) + '</div>';
    } else {
      h += '<div class="no-country">国家产品库未收录此物料（无 FOB / MSTP）</div>';
    }
    h += '</div>';

    // 全量产品库
    h += '<div class="block block-master"><div class="block-title">全量产品库 · 发布状态与三档底价</div>';
    if (r.masterRec) {
      var rsAlert = r.releasedState && E.isAbnormalReleaseStatus(r.releasedState);
      h += '<div class="kv-grid">'
        + kv('Release Status', r.releasedState, rsAlert ? 'alert' : '', 'wide')
        + kv('Min Price', fmtMoney(r.minPrice), 'num')
        + kv('Area Price', fmtMoney(r.areaPrice), 'num')
        + kv('Standard Price', fmtMoney(r.stdPrice), 'num')
        + '</div>';
    } else {
      h += '<div class="no-country">全量产品库未收录</div>';
    }
    h += '</div>';

    // 全量产品状态库 6 列
    h += '<div class="block block-status"><div class="block-title">全量产品状态库</div>';
    if (r.statusRec) {
      h += '<div class="kv-grid">'
        + kv('PRODUCT_STATUS', r.productStatus, E.isAbnormalProductOrSalesStatus(r.productStatus) ? 'alert' : '')
        + kv('SALES_STATUS', r.salesStatus, E.isAbnormalProductOrSalesStatus(r.salesStatus) ? 'alert' : '')
        + kv('SALES_TYPE', r.salesType)
        + kv('FIRST_LN_NAME', r.firstLnName)
        + kv('SECOND_LN_NAME', r.secondLnName)
        + kv('Series', r.series)
        + '</div>';
    } else {
      h += '<div class="no-country">全量产品状态库未收录</div>';
    }
    h += '</div>';

    if (state.extras.length) {
      h += '<div class="block block-extra"><div class="block-title">补充字段</div><div class="kv-grid cols-2">';
      state.extras.forEach(function (k) {
        var m = extraMeta(k);
        h += kv((m.isCountry ? '[国家] ' : '') + m.name, readExtra(r, k), m.isCountry ? 'num' : '');
      });
      h += '</div></div>';
    }

    h += '<div class="card-foot"><button type="button" data-act="summary" data-row="' + i + '">复制报价摘要</button>'
      + '<button type="button" data-act="detail" data-row="' + i + '">全部属性</button></div>';
    h += '</article>';
    return h;
  }

  function priceBox(label, v) {
    var t = fmtMoney(v);
    return '<div class="price' + (t ? ' copyable' : '') + '"' + (t ? ' data-copy="' + esc(t) + '" data-label="' + esc(label) + '"' : '') + '>'
      + '<span class="lbl">' + esc(label) + '</span>'
      + '<span class="num' + (t ? '' : ' empty') + '">' + (t ? esc(t) : '无价格') + '</span></div>';
  }

  function renderCards() {
    var rows = state.filtered;
    var n = Math.min(rows.length, state.shown);
    var html = '';
    for (var i = 0; i < n; i++) html += cardHtml(rows[i], i);
    if (rows.length > n) {
      html += '<button type="button" class="btn-ghost more-btn" data-act="more">显示更多（剩余 ' + (rows.length - n) + ' 条）</button>';
    }
    els.results.innerHTML = html;
  }

  // 紧凑表格：列顺序与桌面端查物料表一致
  var TABLE_COLS = [
    { key: 'externalModel', label: 'External Model', cls: 'h-id' },
    { key: 'firstLnName', label: 'FIRST_LN_NAME', cls: 'h-status' },
    { key: 'secondLnName', label: 'SECOND_LN_NAME', cls: 'h-status' },
    { key: 'series', label: 'Series', cls: 'h-status' },
    { key: 'salesType', label: 'SALES_TYPE', cls: 'h-status' },
    { key: 'productStatus', label: 'PRODUCT_STATUS', cls: 'h-status', alert: 'ps' },
    { key: 'salesStatus', label: 'SALES_STATUS', cls: 'h-status', alert: 'ps' },
    { key: 'releasedState', label: 'Release Status', cls: 'h-master', alert: 'rs' },
    { key: 'fobC', label: 'FOB C(USD)', cls: 'h-country', money: true, hi: true },
    { key: 'mstpDzd', label: 'MSTP(DZD)', cls: 'h-country', money: true, hi: true },
    { key: 'accountLabel', label: 'Account', cls: 'h-country', acc: true },
    { key: 'minPrice', label: 'Min Price', cls: 'h-master', money: true },
    { key: 'areaPrice', label: 'Area Price', cls: 'h-master', money: true },
    { key: 'stdPrice', label: 'Standard Price', cls: 'h-master', money: true }
  ];

  function renderTable() {
    var rows = state.filtered;
    var head = '<tr><th class="sticky-col">Part No. / Internal Model</th>'
      + TABLE_COLS.map(function (c) { return '<th class="' + c.cls + '">' + esc(c.label) + '</th>'; }).join('')
      + state.extras.map(function (k) { var m = extraMeta(k); return '<th class="h-extra">' + esc(m.name) + '</th>'; }).join('')
      + '</tr>';
    var body = rows.map(function (r, i) {
      var tr = '<tr><td class="sticky-col tap" data-act="detail" data-row="' + i + '">'
        + '<span class="cell-pn">' + esc(r.partNo) + '</span>'
        + '<span class="cell-sub">' + esc(r.internalModel || '—') + '</span></td>';
      TABLE_COLS.forEach(function (c) {
        var raw = r[c.key];
        var txt = c.money ? fmtMoney(raw) : (raw || '');
        var cls = [];
        if (c.money) cls.push('num');
        if (c.hi) cls.push('price-hi');
        if (c.alert === 'ps' && E.isAbnormalProductOrSalesStatus(raw)) cls.push('alert');
        if (c.alert === 'rs' && raw && E.isAbnormalReleaseStatus(raw)) cls.push('alert');
        var inner = esc(txt);
        if (c.acc && txt) inner = '<span class="t-acc ' + (r.isAccount ? 'acc-acc' : 'acc-std') + '">' + esc(txt) + '</span>';
        tr += cellTd(txt, c.label, cls.join(' '), inner);
      });
      state.extras.forEach(function (k) {
        var m = extraMeta(k);
        tr += cellTd(readExtra(r, k), m.name, m.isCountry ? 'num' : '');
      });
      return tr + '</tr>';
    }).join('');
    els.results.innerHTML = '<div class="table-wrap"><table class="m-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>';
  }

  function cellTd(txt, label, cls, inner) {
    var has = txt !== '' && txt !== null && txt !== undefined;
    return '<td class="' + (cls || '') + (has ? ' tap' : '') + '"'
      + (has ? ' data-cell="' + esc(txt) + '" data-label="' + esc(label) + '"' : '') + '>'
      + (inner !== undefined ? inner : esc(txt)) + '</td>';
  }

  // ---------------- 摘要 & 详情 ----------------
  function summaryText(r) {
    var lines = ['Part No.: ' + r.partNo];
    if (r.internalModel) lines.push('Internal Model: ' + r.internalModel);
    if (r.externalModel) lines.push('External Model: ' + r.externalModel);
    if (r.countryRec) {
      lines.push('FOB C(USD): ' + (fmtMoney(r.fobC) || '-') + ' | MSTP(DZD): ' + (fmtMoney(r.mstpDzd) || '-'));
      if (r.accountLabel) lines.push('来源: ' + r.accountLabel);
    } else {
      lines.push('国家产品库: 未收录');
    }
    var st = [];
    if (r.releasedState) st.push('Release Status: ' + r.releasedState);
    if (r.productStatus) st.push('PRODUCT_STATUS: ' + r.productStatus);
    if (r.salesStatus) st.push('SALES_STATUS: ' + r.salesStatus);
    if (st.length) lines.push(st.join(' | '));
    if (r.masterRec) {
      lines.push('Min / Area / Standard Price: ' + [r.minPrice, r.areaPrice, r.stdPrice].map(function (v) { return fmtMoney(v) || '-'; }).join(' / '));
    }
    state.extras.forEach(function (k) {
      var v = readExtra(r, k);
      if (v) lines.push(extraMeta(k).name + ': ' + v);
    });
    return lines.join('\n');
  }

  function dRow(k, v) {
    if (v === '' || v === null || v === undefined) return '';
    return '<div class="d-row copyable" data-copy="' + esc(v) + '" data-label="' + esc(k) + '"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span></div>';
  }
  function dGroup(title, cls, rowsHtml) {
    if (!rowsHtml) return '';
    return '<div class="detail-group ' + cls + '"><h4>' + esc(title) + '</h4>' + rowsHtml + '</div>';
  }

  function openDetail(r) {
    var html = '';
    html += dGroup('标识', 'g-id', dRow('Part No.', r.partNo) + dRow('Internal Model', r.internalModel) + dRow('External Model', r.externalModel) + dRow('Account 来源', r.accountLabel));
    if (r.countryRec) {
      var c = r.countryRec;
      var cm = (state.payload.catalogs.country && state.payload.catalogs.country.meta) || {};
      var priceCols = Array.isArray(cm.priceCols) && cm.priceCols.length ? cm.priceCols : Object.keys(c.prices || {});
      var cr = priceCols.map(function (n) { return dRow(n, fmtMoney(E.parseValidPrice((c.prices || {})[n]))); }).join('');
      cr += dRow('Released State', c.rs) + dRow('Sales Status', c.ss) + dRow('Replacement', c.rep)
        + dRow('一级分类', c.cat1) + dRow('二级分类', c.cat2);
      html += dGroup('国家产品库', 'g-country', cr);
    }
    if (r.masterRec) {
      var m = r.masterRec;
      html += dGroup('全量产品库', 'g-master',
        dRow('First Product Line', m.fpl) + dRow('Second Product Line', m.spl) + dRow('Catelog Name', m.cat)
        + dRow('Release Status', m.rs) + dRow('Sales Type', m.st)
        + dRow('Min Price', fmtMoney(r.minPrice)) + dRow('Area Price', fmtMoney(r.areaPrice)) + dRow('Standard Price', fmtMoney(r.stdPrice)));
    }
    if (r.statusRec) {
      var sm = (state.payload.catalogs.status && state.payload.catalogs.status.meta) || {};
      var names = Array.isArray(sm.availableExtraCols) ? sm.availableExtraCols : [];
      var ex = r.statusRec.ex || {};
      var sr = dRow('PRODUCT_STATUS', r.productStatus) + dRow('SALES_STATUS', r.salesStatus);
      names.forEach(function (n, idx) { sr += dRow(n, ex[String(idx)]); });
      html += dGroup('全量产品状态库', 'g-status', sr);
    }
    els.detailTitle.textContent = r.internalModel || r.partNo;
    els.detailBody.innerHTML = '<p class="hint">轻点任意一行即可复制该字段。</p>' + html;
    els.detailFoot.innerHTML = '<button type="button" class="btn-soft" data-act="copy-summary-current">复制报价摘要</button>'
      + '<button type="button" class="btn-primary" data-close-sheet>关闭</button>';
    els.detailFoot._row = r;
    openSheet('sheetDetail');
  }

  function openCellDetail(label, val) {
    els.detailTitle.textContent = label;
    els.detailBody.innerHTML = '<div class="cell-detail-val">' + esc(val) + '</div>';
    els.detailFoot.innerHTML = '<button type="button" class="btn-ghost" data-close-sheet>关闭</button>'
      + '<button type="button" class="btn-primary" data-act="copy-cell">一键复制</button>';
    els.detailFoot._cell = { label: label, val: val };
    openSheet('sheetDetail');
  }

  // ---------------- 补充字段 ----------------
  function renderExtraCount() {
    var n = state.extras.length;
    els.extraCount.textContent = n + '/' + MAX_EXTRA;
    els.extraCount2.textContent = n + ' / ' + MAX_EXTRA;
    els.extraCount2.classList.toggle('on', n > 0);
    els.btnOpenExtras.classList.toggle('has', n > 0);
  }
  function renderExtraSheet() {
    if (!state.avail) {
      els.extraSelected.innerHTML = '<span class="hint">请先导入数据包</span>';
      els.extraPicker.innerHTML = '';
      return;
    }
    els.extraSelected.innerHTML = state.extras.length
      ? state.extras.map(function (k) {
        var m = extraMeta(k);
        return '<button type="button" class="x-chip sel" data-extra-remove="' + esc(k) + '">' + (m.isCountry ? '[国家] ' : '[状态] ') + esc(m.name) + ' ✕</button>';
      }).join('')
      : '<span class="hint">尚未选择补充字段</span>';
    var q = (state.extraSearch || '').trim().toLowerCase();
    var atLimit = state.extras.length >= MAX_EXTRA;
    function group(title, items) {
      var list = items.filter(function (it) { return !q || it.name.toLowerCase().indexOf(q) !== -1; });
      if (!list.length) return '';
      return '<div class="group-title">' + esc(title) + '</div><div class="chip-wrap">' + list.map(function (it) {
        var sel = state.extras.indexOf(it.key) !== -1;
        return '<button type="button" class="x-chip' + (sel ? ' sel' : '') + '" data-extra="' + esc(it.key) + '"' + (!sel && atLimit ? ' disabled' : '') + '>'
          + (sel ? '✓ ' : '+ ') + esc(it.name) + '</button>';
      }).join('') + '</div>';
    }
    els.extraPicker.innerHTML = (group('国家产品库其他价格列', state.avail.countryCols) + group('全量产品状态库扩展列', state.avail.statusCols))
      || '<p class="hint">没有匹配的字段</p>';
  }
  function saveExtras(list) {
    state.extras = list.slice(0, MAX_EXTRA);
    lsSet(LS_KEYS.extras, state.extras);
    renderExtraCount();
    renderExtraSheet();
    if (state.result) renderResults();
  }

  // ---------------- 数据包抽屉 ----------------
  async function renderDataSheet() {
    var info = state.info;
    var html = '<div class="safe-note">🔒 价格数据仅保存在本机（IndexedDB），查询全程离线，不会上传到任何服务器或 GitHub。</div>';
    if (!isStandalone()) {
      html += '<div class="tip-note">建议在 Safari 点「分享 → 添加到主屏幕」，之后从主屏幕图标打开：全屏使用，且可避免 iOS 自动清理网页数据。</div>';
    }
    if (!info) {
      html += '<p class="hint">尚未导入数据包。请在电脑桌面端导出 <code>.boqpack</code> 文件并传到 iPhone「文件」App，然后点击下方按钮导入。</p>';
      els.dataSheetBody.innerHTML = html;
      return;
    }
    var s = info.summary || {};
    function lib(cls, name, x, extra) {
      if (!x) return '<div class="lib ' + cls + '"><span class="lib-name">' + name + '</span><span class="lib-count">未包含</span></div>';
      var f = freshness(x.updatedAt);
      return '<div class="lib ' + cls + '"><span class="lib-name">' + name + ' <span class="fresh-tag ' + f.cls + '">' + esc(f.label) + '</span></span>'
        + '<span class="lib-count">' + Number(x.count || 0).toLocaleString('en-US') + ' 条</span>'
        + '<span class="lib-sub">更新 ' + esc(fmtDate(x.updatedAt, true)) + (extra || '') + '</span>'
        + '<span class="lib-sub">' + esc(x.filename || '') + '</span></div>';
    }
    var cExtra = s.country && s.country.standardCount !== undefined
      ? ' · 标准 ' + s.country.standardCount + ' / Account ' + s.country.accountCount : '';
    html += '<div class="lib-list">' + lib('country', '国家产品库', s.country, cExtra) + lib('master', '全量产品库', s.master) + lib('status', '全量产品状态库', s.status) + '</div>';

    var est = await S.estimate();
    var persisted = false;
    try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) {}
    html += '<div class="info-list">'
      + '<div><span>数据包生成</span><span>' + esc(fmtDate(info.createdAt, true)) + '</span></div>'
      + '<div><span>导入本机</span><span>' + esc(fmtDate(info.importedAt, true)) + '</span></div>'
      + '<div><span>文件</span><span>' + esc(info.fileName || '-') + '</span></div>'
      + '<div><span>文件大小</span><span>' + fmtSize(info.fileSize) + (info.encrypted ? ' · 已加密' : ' · 未加密') + '</span></div>'
      + '<div><span>规则词典</span><span>' + (s.ruleCount || 0) + ' 条</span></div>'
      + (est && est.usage ? '<div><span>本机存储占用</span><span>' + fmtSize(est.usage) + '</span></div>' : '')
      + '<div><span>存储持久化</span><span>' + (persisted ? '已开启' : '系统管理') + '</span></div>'
      + '<div><span>应用版本</span><span>v' + APP_VERSION + '</span></div>'
      + '</div>'
      + '<button type="button" class="btn-danger btn-block" data-action="clear">清除本机全部价格数据</button>';
    els.dataSheetBody.innerHTML = html;
  }

  // ---------------- 事件绑定 ----------------
  function bindEvents() {
    els.q.addEventListener('input', function () { autoGrow(); scheduleSearch(); });
    els.q.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        clearTimeout(debounceTimer);
        runSearch({ save: true });
        els.q.blur();
      }
    });
    els.q.addEventListener('blur', function () {
      if (state.result && state.result.rows.length) addHistory(els.q.value);
    });
    els.btnClearQ.addEventListener('click', function () { setQuery('', false); els.q.focus(); });
    els.btnSearch.addEventListener('click', function () { clearTimeout(debounceTimer); runSearch({ save: true }); els.q.blur(); });

    document.querySelectorAll('.seg button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.view = b.getAttribute('data-view');
        lsSet(LS_KEYS.view, state.view);
        syncViewButtons();
        state.shown = PAGE;
        if (state.result) renderResults();
      });
    });
    els.filters.addEventListener('click', function (e) {
      var b = e.target.closest('[data-filter]');
      if (!b) return;
      state.filter = b.getAttribute('data-filter');
      els.filters.querySelectorAll('.chip').forEach(function (c) { c.classList.toggle('active', c === b); });
      state.shown = PAGE;
      if (state.result) renderResults();
    });

    function openData() { renderDataSheet(); openSheet('sheetData'); }
    function openExtras() { state.extraSearch = ''; els.extraSearch.value = ''; renderExtraSheet(); openSheet('sheetExtras'); }
    els.btnOpenData.addEventListener('click', openData);
    els.freshPill.addEventListener('click', openData);
    els.btnOpenExtras.addEventListener('click', openExtras);
    $('navData').addEventListener('click', openData);
    $('navExtras').addEventListener('click', openExtras);
    $('navSearch').addEventListener('click', function () { closeSheets(); window.scrollTo({ top: 0, behavior: 'smooth' }); els.q.focus(); });
    $('navTop').addEventListener('click', function () {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      var tw = els.results.querySelector('.table-wrap');
      if (tw) tw.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    });
    $('navPaste').addEventListener('click', async function () {
      try {
        var t = navigator.clipboard && navigator.clipboard.readText ? await navigator.clipboard.readText() : '';
        if (t && t.trim()) { setQuery(t.trim(), true); return; }
        toast('剪贴板里没有文字', 'warn');
      } catch (e) {
        els.q.focus();
        toast('请长按搜索框，选择「粘贴」', 'warn');
      }
    });

    els.btnImport.addEventListener('click', function () { els.fileInput.click(); });
    els.fileInput.addEventListener('change', function () {
      var f = els.fileInput.files && els.fileInput.files[0];
      els.fileInput.value = '';
      handleFile(f);
    });
    els.btnPwdOk.addEventListener('click', submitPwd);
    els.pwdInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); submitPwd(); } });

    els.extraSearch.addEventListener('input', function () { state.extraSearch = els.extraSearch.value; renderExtraSheet(); });
    els.btnExtraClear.addEventListener('click', function () { saveExtras([]); });
    $('sheetExtras').addEventListener('click', function (e) {
      var rm = e.target.closest('[data-extra-remove]');
      if (rm) { saveExtras(state.extras.filter(function (k) { return k !== rm.getAttribute('data-extra-remove'); })); return; }
      var b = e.target.closest('[data-extra]');
      if (!b || b.disabled) return;
      var k = b.getAttribute('data-extra');
      var cur = state.extras.slice();
      var i = cur.indexOf(k);
      if (i !== -1) cur.splice(i, 1);
      else if (cur.length >= MAX_EXTRA) { toast('最多选择 ' + MAX_EXTRA + ' 个补充字段', 'warn'); return; }
      else cur.push(k);
      saveExtras(cur);
    });

    els.backdrop.addEventListener('click', closeSheets);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheets(); });

    // 全局点击委托：复制 / 操作
    document.addEventListener('click', async function (e) {
      var t = e.target;
      if (t.closest('[data-close-sheet]')) { closeSheets(); return; }

      var act = t.closest('[data-action]');
      if (act) {
        var a = act.getAttribute('data-action');
        if (a === 'import') els.fileInput.click();
        else if (a === 'clear') clearAllData();
        return;
      }

      var hist = t.closest('[data-hist]');
      if (hist) { setQuery(state.history[+hist.getAttribute('data-hist')] || '', true); return; }
      if (t.closest('[data-hist-clear]')) { state.history = []; lsSet(LS_KEYS.hist, []); renderHistory(); return; }

      var sug = t.closest('[data-sug-to]');
      if (sug) {
        var from = sug.getAttribute('data-sug-from'), to = sug.getAttribute('data-sug-to');
        var replaced = false;
        var toks = L.parseQueryTokens(els.q.value).map(function (x) {
          if (!replaced && x.toUpperCase() === from.toUpperCase()) { replaced = true; return to; }
          return x;
        });
        if (!replaced) toks.push(to);
        setQuery(toks.join(', '), true);
        return;
      }

      var btn = t.closest('[data-act]');
      if (btn) {
        var kind = btn.getAttribute('data-act');
        var row = state.filtered[+btn.getAttribute('data-row')];
        if (kind === 'more') { state.shown += PAGE; renderCards(); return; }
        if (kind === 'summary' && row) { flashCopy(btn, summaryText(row), '报价摘要'); return; }
        if (kind === 'detail' && row) { openDetail(row); return; }
        if (kind === 'copy-summary-current' && els.detailFoot._row) { flashCopy(btn, summaryText(els.detailFoot._row), '报价摘要'); return; }
        if (kind === 'copy-cell' && els.detailFoot._cell) { flashCopy(btn, els.detailFoot._cell.val, els.detailFoot._cell.label); return; }
      }

      var cell = t.closest('td[data-cell]');
      if (cell) { openCellDetail(cell.getAttribute('data-label'), cell.getAttribute('data-cell')); return; }

      var cp = t.closest('[data-copy]');
      if (cp) { flashCopy(cp, cp.getAttribute('data-copy'), cp.getAttribute('data-label') || ''); }
    });
  }

  async function flashCopy(el, text, label) {
    var ok = await copyText(text);
    if (ok) {
      el.classList.add('flash');
      setTimeout(function () { el.classList.remove('flash'); }, 380);
      var shown = text.length > 40 ? text.slice(0, 40) + '…' : text;
      toast('已复制' + (label ? ' ' + label : '') + '：' + shown.replace(/\n/g, ' / '), 'ok');
    } else {
      toast('复制失败，请长按文字手动复制', 'warn');
    }
  }

  function submitPwd() {
    var pf = state.pendingFile;
    if (!pf) { closeSheets(); return; }
    var pwd = els.pwdInput.value || '';
    if (!pwd) {
      els.pwdError.textContent = '请输入口令';
      els.pwdError.classList.remove('hidden');
      return;
    }
    els.pwdInput.blur();
    importBuffer(pf.buf, pwd, pf.name, pf.size);
  }

  function syncViewButtons() {
    document.querySelectorAll('.seg button').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === state.view);
    });
  }

  function watchHeader() {
    function apply() { document.documentElement.style.setProperty('--header-h', els.header.offsetHeight + 'px'); }
    apply();
    if (window.ResizeObserver) new ResizeObserver(apply).observe(els.header);
    else window.addEventListener('resize', apply);
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    var secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!secure) return;
    navigator.serviceWorker.register('./sw.js').then(function (reg) {
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            toast('查价助手已更新，下次打开自动生效', 'ok');
          }
        });
      });
    }).catch(function () {});
  }

  // ---------------- 启动 ----------------
  function init() {
    state.view = lsGet(LS_KEYS.view, 'card') === 'table' ? 'table' : 'card';
    state.history = (lsGet(LS_KEYS.hist, []) || []).filter(function (h) { return typeof h === 'string'; }).slice(0, HIST_MAX);
    syncViewButtons();
    bindEvents();
    watchHeader();
    renderFresh();
    renderExtraCount();
    registerSW();
    loadFromStorage();
  }

  init();
})();
