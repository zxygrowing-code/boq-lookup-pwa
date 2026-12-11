/*
 * core_utils.js — 从桌面端 web/engine.js 精简复用的纯工具函数（逐字保持一致的逻辑）
 * 仅提供 lookup_engine.js 与移动端 UI 所需的子集，挂载为 window.BoqEngine。
 * 不包含 Excel 解析 / 导出等桌面端专属能力。
 */
(function (global) {
  'use strict';

  function cellToString(val) {
    if (val === null || val === undefined) return '';
    if (typeof val === 'string') return val;
    if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '';
    if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
    if (val instanceof Date) {
      return isNaN(val.getTime()) ? '' : val.toISOString().slice(0, 10);
    }
    if (typeof val === 'object') {
      if (Array.isArray(val.richText)) {
        return val.richText.map(function (seg) {
          return seg && seg.text ? String(seg.text) : '';
        }).join('');
      }
      if (val.result !== undefined && val.result !== null) {
        return cellToString(val.result);
      }
      if (val.text !== undefined && val.text !== null) {
        return String(val.text);
      }
      if (val.error) return '';
    }
    return String(val);
  }

  function normalizePartNo(raw) {
    var s = cellToString(raw).replace(/[\s\u00A0\u3000\u200B-\u200D\uFEFF]+/g, '');
    if (/^\d+\.0$/.test(s)) {
      s = s.slice(0, -2);
    }
    return s.toUpperCase();
  }

  function parseValidPrice(raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw > 0 ? raw : null;
    }
    var str = cellToString(raw).trim();
    if (!str) return null;
    if (/^(-|--|N\/A|NA|TBD|NULL|NONE|\/)$/i.test(str)) return null;
    var cleaned = str.replace(/[,$¥\s]/g, '').replace(/^(USD|RMB|CNY)/i, '').trim();
    if (!cleaned || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
    var num = Number(cleaned);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  function isAbnormalReleaseStatus(val) {
    var s = cellToString(val).trim();
    return s !== '' && s.toLowerCase() !== 'released';
  }

  function isAbnormalProductOrSalesStatus(val) {
    var s = cellToString(val).trim();
    return s !== '' && s.toLowerCase() !== 'normal';
  }

  global.BoqEngine = {
    cellToString: cellToString,
    normalizePartNo: normalizePartNo,
    parseValidPrice: parseValidPrice,
    isAbnormalReleaseStatus: isAbnormalReleaseStatus,
    isAbnormalProductOrSalesStatus: isAbnormalProductOrSalesStatus
  };
})(typeof window !== 'undefined' ? window : globalThis);
