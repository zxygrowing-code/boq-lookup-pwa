(function (global) {
  'use strict';

  var E = global.BoqEngine;

  var MAX_LOOKUP_EXTRA_COLS = 6;
  var FIXED_STATUS_EXTRA_NAMES = ['FIRST_LN_NAME', 'SECOND_LN_NAME', 'Series', 'SALES_TYPE'];
  var FIXED_COUNTRY_PRICE_NAMES = ['FOB C(USD)', 'MSTP(DZD)'];

  function normKey(s) {
    return String(s === undefined || s === null ? '' : s).trim().toLowerCase();
  }

  function compactStr(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/[\u00A0\s\-_]/g, '')
      .toUpperCase();
  }

  function findPriceByName(pricesObj, targetName) {
    if (!pricesObj || typeof pricesObj !== 'object' || !targetName) return null;
    if (Object.prototype.hasOwnProperty.call(pricesObj, targetName)) {
      return E.parseValidPrice(pricesObj[targetName]);
    }
    var targetLow = normKey(targetName);
    var keys = Object.keys(pricesObj);
    for (var i = 0; i < keys.length; i++) {
      if (normKey(keys[i]) === targetLow) {
        return E.parseValidPrice(pricesObj[keys[i]]);
      }
    }
    return null;
  }

  function buildUnifiedLookupIndex(countryPayload, masterPayload, statusPayload) {
    var statusMeta = (statusPayload && statusPayload.meta) || {};
    var availExtras = Array.isArray(statusMeta.availableExtraCols) ? statusMeta.availableExtraCols : [];
    var statusExtraPosMap = new Map();
    var statusExtraPosLowerMap = new Map();
    for (var i = 0; i < availExtras.length; i++) {
      var colName = availExtras[i];
      statusExtraPosMap.set(colName, String(i));
      statusExtraPosLowerMap.set(normKey(colName), String(i));
    }

    function getStatusEx(rec, name) {
      if (!rec || !rec.ex) return '';
      var pos = statusExtraPosLowerMap.get(normKey(name));
      if (pos === undefined) return '';
      var val = rec.ex[pos];
      return val === undefined || val === null ? '' : String(val);
    }

    var masterByPart = new Map();
    if (masterPayload && Array.isArray(masterPayload.records)) {
      for (var mi = 0; mi < masterPayload.records.length; mi++) {
        var mr = masterPayload.records[mi];
        if (!mr) continue;
        var mp = E.normalizePartNo(mr.p || mr.orig);
        if (mp && !masterByPart.has(mp)) masterByPart.set(mp, mr);
      }
    }

    var statusByPart = new Map();
    if (statusPayload && Array.isArray(statusPayload.records)) {
      for (var si = 0; si < statusPayload.records.length; si++) {
        var sr = statusPayload.records[si];
        if (!sr) continue;
        var sp = E.normalizePartNo(sr.p || sr.orig);
        if (sp && !statusByPart.has(sp)) statusByPart.set(sp, sr);
      }
    }

    var countryByPart = new Map();
    var seenCountryRows = new Set();
    function collectCountryRows(arr) {
      if (!Array.isArray(arr)) return;
      for (var ci = 0; ci < arr.length; ci++) {
        var cr = arr[ci];
        if (!cr) continue;
        var cp = E.normalizePartNo(cr.p || cr.orig);
        if (!cp) continue;
        var isAcc = String(cr.cat1 || '').trim().toLowerCase() === 'account';
        var sig = cp + '|' + (isAcc ? ('ACC:' + String(cr.cat2 || '').trim().toUpperCase()) : 'STD');
        if (seenCountryRows.has(sig)) continue;
        seenCountryRows.add(sig);
        if (!countryByPart.has(cp)) countryByPart.set(cp, []);
        countryByPart.get(cp).push(cr);
      }
    }
    if (countryPayload) {
      collectCountryRows(countryPayload.records);
      collectCountryRows(countryPayload.accountRecords);
    }

    var allParts = new Set();
    countryByPart.forEach(function (_, k) { allParts.add(k); });
    masterByPart.forEach(function (_, k) { allParts.add(k); });
    statusByPart.forEach(function (_, k) { allParts.add(k); });

    var entries = [];
    allParts.forEach(function (normP) {
      var mRec = masterByPart.get(normP) || null;
      var sRec = statusByPart.get(normP) || null;
      var cRows = countryByPart.get(normP);
      var rowsToEmit = (cRows && cRows.length > 0) ? cRows : [null];

      for (var ri = 0; ri < rowsToEmit.length; ri++) {
        var cRec = rowsToEmit[ri];
        var partNo = (cRec && (cRec.orig || cRec.p))
          || (mRec && (mRec.orig || mRec.p))
          || (sRec && (sRec.orig || sRec.p))
          || normP;
        var internalModel = String(
          (cRec && cRec.int)
          || (mRec && mRec.int)
          || getStatusEx(sRec, 'INMODEL')
          || ''
        ).trim();
        var externalModel = String(
          (cRec && cRec.ext)
          || (mRec && mRec.ext)
          || getStatusEx(sRec, 'OUTMODEL')
          || ''
        ).trim();

        var isAcc = !!(cRec && String(cRec.cat1 || '').trim().toLowerCase() === 'account');
        var accountLabel = '';
        if (cRec) {
          accountLabel = isAcc
            ? ('Account (' + (String(cRec.cat2 || '').trim() || '定制') + ')')
            : '标准库';
        }

        var releasedState = mRec ? String(mRec.rs || '') : '';
        var tierRank = cRec ? (isAcc ? 1 : 0) : (mRec ? 2 : 3);
        var hasSuffix = !!((cRec && cRec.hs) || (mRec && mRec.hs) || (sRec && sRec.hs));
        var rowKey = normP + '#' + (cRec ? (isAcc ? ('A:' + String(cRec.cat2 || '') + ':' + ri) : ('S:' + ri)) : 'N');

        entries.push({
          key: rowKey,
          partNo: partNo,
          normPart: normP,
          hasSuffix: hasSuffix,
          internalModel: internalModel,
          externalModel: externalModel,

          // Status catalog 6 cols (strictly from statusRec)
          firstLnName: sRec ? getStatusEx(sRec, 'FIRST_LN_NAME') : '',
          secondLnName: sRec ? getStatusEx(sRec, 'SECOND_LN_NAME') : '',
          series: sRec ? getStatusEx(sRec, 'Series') : '',
          salesType: sRec ? getStatusEx(sRec, 'SALES_TYPE') : '',
          productStatus: sRec ? String(sRec.ps || '') : '',
          salesStatus: sRec ? String(sRec.ss || '') : '',

          // Master Release State (strictly from masterRec)
          releasedState: releasedState,

          // Country 3 cols (strictly empty/null when absent from Country Catalog)
          fobC: cRec ? findPriceByName(cRec.prices, 'FOB C(USD)') : null,
          mstpDzd: cRec ? findPriceByName(cRec.prices, 'MSTP(DZD)') : null,
          isAccount: isAcc,
          accountLabel: accountLabel,

          // Master 3 price cols (strictly null when absent from Master Catalog)
          minPrice: mRec ? E.parseValidPrice(mRec.minP) : null,
          areaPrice: mRec ? E.parseValidPrice(mRec.areaP) : null,
          stdPrice: mRec ? E.parseValidPrice(mRec.stdP) : null,

          countryRec: cRec,
          masterRec: mRec,
          statusRec: sRec,

          tierRank: tierRank,
          isReleased: normKey(releasedState) === 'released',
          pU: String(partNo).trim().toUpperCase(),
          iU: internalModel.toUpperCase(),
          eU: externalModel.toUpperCase(),
          iC: compactStr(internalModel),
          eC: compactStr(externalModel)
        });
      }
    });

    return {
      entries: entries,
      statusExtraPosMap: statusExtraPosMap,
      statusExtraPosLowerMap: statusExtraPosLowerMap,
      totalEntries: entries.length
    };
  }

  function getAvailableLookupExtraCols(countryPayload, statusPayload) {
    var fixedCountrySet = new Set(FIXED_COUNTRY_PRICE_NAMES.map(normKey));
    var fixedStatusSet = new Set(FIXED_STATUS_EXTRA_NAMES.map(normKey));

    var cPriceCols = (countryPayload && countryPayload.meta && Array.isArray(countryPayload.meta.priceCols))
      ? countryPayload.meta.priceCols
      : [];
    var sAvailCols = (statusPayload && statusPayload.meta && Array.isArray(statusPayload.meta.availableExtraCols))
      ? statusPayload.meta.availableExtraCols
      : [];

    var countryCols = [];
    var statusCols = [];
    var allMap = new Map();

    cPriceCols.forEach(function (name) {
      if (!name || fixedCountrySet.has(normKey(name))) return;
      var key = 'country:' + name;
      if (allMap.has(key)) return;
      var item = { key: key, source: 'country', name: name };
      countryCols.push(item);
      allMap.set(key, item);
    });

    sAvailCols.forEach(function (name) {
      if (!name || fixedStatusSet.has(normKey(name))) return;
      var key = 'status:' + name;
      if (allMap.has(key)) return;
      var item = { key: key, source: 'status', name: name };
      statusCols.push(item);
      allMap.set(key, item);
    });

    return {
      countryCols: countryCols,
      statusCols: statusCols,
      allMap: allMap
    };
  }

  function readLookupExtraValue(entry, extraKey, statusExtraPosMap, statusExtraPosLowerMap) {
    if (!entry || !extraKey) return { isNum: false, value: '' };
    if (extraKey.indexOf('country:') === 0) {
      var cName = extraKey.slice('country:'.length);
      return {
        isNum: true,
        value: entry.countryRec ? findPriceByName(entry.countryRec.prices, cName) : null
      };
    }
    if (extraKey.indexOf('status:') === 0) {
      var sName = extraKey.slice('status:'.length);
      if (!entry.statusRec || !entry.statusRec.ex) return { isNum: false, value: '' };
      var pos = statusExtraPosMap ? statusExtraPosMap.get(sName) : undefined;
      if (pos === undefined && statusExtraPosLowerMap) {
        pos = statusExtraPosLowerMap.get(normKey(sName));
      }
      if (pos === undefined || entry.statusRec.ex[pos] === undefined || entry.statusRec.ex[pos] === null) {
        return { isNum: false, value: '' };
      }
      return { isNum: false, value: String(entry.statusRec.ex[pos]) };
    }
    return { isNum: false, value: '' };
  }

  function parseQueryTokens(rawQuery) {
    var parts = String(rawQuery === undefined || rawQuery === null ? '' : rawQuery)
      .replace(/\u00A0/g, ' ')
      .split(/[,， \r\n]+/);
    var seen = new Set();
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var tok = parts[i].trim();
      if (!tok) continue;
      var up = tok.toUpperCase();
      if (seen.has(up)) continue;
      seen.add(up);
      out.push(tok);
    }
    return out;
  }

  function findRuleSuggestionForToken(token, distRules) {
    if (!token || !distRules) return null;
    var qU = String(token).trim().toUpperCase();
    var qC = compactStr(token);

    var typos = Array.isArray(distRules.typoCorrections) ? distRules.typoCorrections : [];
    for (var ti = 0; ti < typos.length; ti++) {
      var t = typos[ti];
      if (!t || !t.from || !t.to) continue;
      var fU = String(t.from).trim().toUpperCase();
      if (fU === qU || (qC.length >= 4 && compactStr(t.from) === qC)) {
        return {
          rawToken: token,
          suggestedTarget: String(t.to).trim(),
          ruleType: '拼写纠错',
          note: t.note || ''
        };
      }
    }

    var upgrades = Array.isArray(distRules.seriesUpgrades) ? distRules.seriesUpgrades : [];
    for (var ui = 0; ui < upgrades.length; ui++) {
      var u = upgrades[ui];
      if (!u) continue;
      if (u.from && u.to) {
        var uFrom = String(u.from).trim().toUpperCase();
        if (uFrom === qU || (qC.length >= 4 && compactStr(u.from) === qC)) {
          return {
            rawToken: token,
            suggestedTarget: String(u.to).trim(),
            ruleType: '换代替代',
            note: u.note || ''
          };
        }
      } else if (u.pattern) {
        try {
          var rx = new RegExp(u.pattern, 'i');
          if (rx.test(qU)) {
            var nextTarget = u.toTemplate
              ? qU.replace(rx, u.toTemplate)
              : (u.fallbackReplace ? qU.replace(rx, u.fallbackReplace) : '');
            if (nextTarget && nextTarget.toUpperCase() !== qU) {
              return {
                rawToken: token,
                suggestedTarget: nextTarget,
                ruleType: '换代替代',
                note: u.note || ''
              };
            }
          }
        } catch (e) {}
      }
    }
    return null;
  }

  function scoreEntryForToken(e, qU, qC) {
    if (e.pU === qU) return 100;
    if (e.eU === qU || e.iU === qU) return 95;
    if (qC.length >= 3 && (e.eC === qC || e.iC === qC)) return 95;
    var dhQ = 'DH-' + qU;
    var dhiQ = 'DHI-' + qU;
    if (e.eU === dhQ || e.eU === dhiQ || e.iU === dhQ || e.iU === dhiQ) return 92;
    if (qU.length >= 3 && (e.pU.indexOf(qU) === 0 || (e.pU.length >= qU.length && e.pU.slice(-qU.length) === qU))) {
      return 85;
    }
    if (qU.length >= 2 && (
      e.eU.indexOf(qU) === 0
      || e.iU.indexOf(qU) === 0
      || e.eU.indexOf(dhQ) === 0
      || e.eU.indexOf(dhiQ) === 0
    )) {
      return 78;
    }
    if (qU.length >= 2 && (
      e.pU.indexOf(qU) !== -1
      || e.eU.indexOf(qU) !== -1
      || e.iU.indexOf(qU) !== -1
      || (qC.length >= 3 && (e.eC.indexOf(qC) !== -1 || e.iC.indexOf(qC) !== -1))
    )) {
      return 65;
    }
    return 0;
  }

  function searchUnifiedCatalog(index, rawQuery, distRules, options) {
    var opts = options || {};
    var maxPerToken = opts.maxPerToken || 100;
    var maxTotal = opts.maxTotal || 300;
    var tokens = parseQueryTokens(rawQuery);
    if (!index || !Array.isArray(index.entries) || tokens.length === 0) {
      return {
        tokens: tokens,
        rows: [],
        totalMatched: 0,
        truncated: false,
        missedTokens: tokens.slice(),
        suggestions: []
      };
    }

    var allEntries = index.entries;
    var seenKeys = new Set();
    var combinedRows = [];
    var totalMatched = 0;
    var truncated = false;
    var missedTokens = [];
    var suggestions = [];

    for (var ti = 0; ti < tokens.length; ti++) {
      var tok = tokens[ti];
      var qU = tok.toUpperCase();
      var qC = compactStr(tok);
      var hits = [];

      for (var ei = 0; ei < allEntries.length; ei++) {
        var entry = allEntries[ei];
        var sc = scoreEntryForToken(entry, qU, qC);
        if (sc > 0) {
          hits.push({ entry: entry, score: sc });
        }
      }

      if (hits.length === 0) {
        missedTokens.push(tok);
        var sug = findRuleSuggestionForToken(tok, distRules);
        if (sug) suggestions.push(sug);
        continue;
      }

      hits.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        var ea = a.entry;
        var eb = b.entry;
        if (ea.tierRank !== eb.tierRank) return ea.tierRank - eb.tierRank;
        if (ea.hasSuffix !== eb.hasSuffix) return ea.hasSuffix ? 1 : -1;
        if (ea.isReleased !== eb.isReleased) return ea.isReleased ? -1 : 1;
        var aLen = (ea.internalModel || ea.externalModel || '').length;
        var bLen = (eb.internalModel || eb.externalModel || '').length;
        if (aLen !== bLen) return aLen - bLen;
        return ea.partNo.localeCompare(eb.partNo);
      });

      totalMatched += hits.length;
      if (hits.length > maxPerToken) truncated = true;
      var take = Math.min(hits.length, maxPerToken);
      for (var hi = 0; hi < take; hi++) {
        var row = hits[hi].entry;
        if (!seenKeys.has(row.key)) {
          seenKeys.add(row.key);
          combinedRows.push(row);
          if (combinedRows.length >= maxTotal) {
            truncated = true;
            break;
          }
        }
      }
      if (combinedRows.length >= maxTotal) break;
    }

    return {
      tokens: tokens,
      rows: combinedRows,
      totalMatched: totalMatched,
      truncated: truncated,
      missedTokens: missedTokens,
      suggestions: suggestions
    };
  }

  global.LookupEngine = {
    MAX_LOOKUP_EXTRA_COLS: MAX_LOOKUP_EXTRA_COLS,
    FIXED_STATUS_EXTRA_NAMES: FIXED_STATUS_EXTRA_NAMES,
    FIXED_COUNTRY_PRICE_NAMES: FIXED_COUNTRY_PRICE_NAMES,
    buildUnifiedLookupIndex: buildUnifiedLookupIndex,
    getAvailableLookupExtraCols: getAvailableLookupExtraCols,
    readLookupExtraValue: readLookupExtraValue,
    parseQueryTokens: parseQueryTokens,
    findRuleSuggestionForToken: findRuleSuggestionForToken,
    searchUnifiedCatalog: searchUnifiedCatalog
  };
})(window);
