/*
 * pack_codec.js — 解析桌面端导出的手机离线数据包 (.boqpack, 格式 BOQPK1)
 * 全部在本机完成：魔数校验 → [PBKDF2 + AES-256-GCM 解密] → Gzip 解压 → JSON 结构校验。
 * 格式定义与桌面端 web/mobile_pack.js 完全一致。
 */
(function (global) {
  'use strict';

  var MAGIC = 'BOQPK1';
  var FLAG_ENCRYPTED = 1;
  var FLAG_GZIP = 2;

  function PackError(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
  }

  function parseHeader(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 8) throw PackError('NOT_PACK', '这不是查价助手的离线数据包（文件过小）');
    for (var i = 0; i < MAGIC.length; i++) {
      if (u8[i] !== MAGIC.charCodeAt(i)) {
        throw PackError('NOT_PACK', '这不是查价助手的离线数据包，请选择桌面端导出的 .boqpack 文件');
      }
    }
    var version = u8[6];
    if (version !== 1) throw PackError('UNSUPPORTED', '数据包版本 v' + version + ' 过新，请更新查价助手');
    var flags = u8[7];
    var encrypted = !!(flags & FLAG_ENCRYPTED);
    var gzip = !!(flags & FLAG_GZIP);
    if (!encrypted) {
      return { u8: u8, encrypted: false, gzip: gzip, headerLen: 8 };
    }
    if (u8.length < 41) throw PackError('CORRUPT', '数据包已损坏（头部不完整）');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    return {
      u8: u8,
      encrypted: true,
      gzip: gzip,
      headerLen: 40,
      iterations: dv.getUint32(8, false),
      salt: u8.slice(12, 28),
      iv: u8.slice(28, 40)
    };
  }

  async function decryptBody(h, password) {
    if (!password) throw PackError('NEED_PASSWORD', '该数据包已加密，请输入口令');
    var subtle = global.crypto && global.crypto.subtle;
    if (!subtle) throw PackError('UNSUPPORTED', '当前环境不支持解密（需 HTTPS 访问）');
    var baseKey = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    var key = await subtle.deriveKey(
      { name: 'PBKDF2', salt: h.salt, iterations: h.iterations, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    try {
      var plain = await subtle.decrypt(
        { name: 'AES-GCM', iv: h.iv, additionalData: h.u8.slice(0, 40) },
        key,
        h.u8.slice(40)
      );
      return new Uint8Array(plain);
    } catch (e) {
      throw PackError('BAD_PASSWORD', '口令错误，或数据包已被修改');
    }
  }

  /** 返回已解密的 Gzip 字节（用于本地存储） */
  async function unwrapToGzip(buf, password) {
    var h = parseHeader(buf);
    if (!h.gzip) throw PackError('UNSUPPORTED', '不支持的数据包压缩方式');
    if (h.encrypted) return { gz: await decryptBody(h, password), encrypted: true };
    return { gz: h.u8.slice(h.headerLen), encrypted: false };
  }

  async function gunzipToJson(gz) {
    if (typeof DecompressionStream === 'undefined') {
      throw PackError('UNSUPPORTED', '当前系统版本过低，不支持本地解压（需 iOS 16.4+）');
    }
    var text;
    try {
      var stream = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
      text = await new Response(stream).text();
    } catch (e) {
      throw PackError('CORRUPT', '数据包已损坏，无法解压');
    }
    try {
      return JSON.parse(text);
    } catch (e2) {
      throw PackError('CORRUPT', '数据包内容格式错误');
    }
  }

  function validatePayload(p) {
    if (!p || p.format !== 'boq-mobile-pack' || !p.catalogs) {
      throw PackError('CORRUPT', '数据包内容不完整（缺少三库数据）');
    }
    if (p.schema !== 1) throw PackError('UNSUPPORTED', '数据包结构版本不受支持，请更新查价助手');
    var c = p.catalogs;
    var ok = ['country', 'master', 'status'].some(function (k) {
      return c[k] && Array.isArray(c[k].records) && c[k].records.length > 0;
    });
    if (!ok) throw PackError('CORRUPT', '数据包中没有任何产品库记录');
    return true;
  }

  function summarize(p) {
    var c = p.catalogs || {};
    function one(k) {
      var cat = c[k];
      if (!cat || !Array.isArray(cat.records)) return null;
      var m = cat.meta || {};
      return {
        count: m.skuCount || cat.records.length,
        updatedAt: m.updatedAt || '',
        filename: m.filename || '',
        standardCount: m.standardCount,
        accountCount: m.accountCount
      };
    }
    return {
      createdAt: p.createdAt || '',
      country: one('country'),
      master: one('master'),
      status: one('status'),
      ruleCount: ((p.rules && p.rules.typoCorrections) || []).length + ((p.rules && p.rules.seriesUpgrades) || []).length
    };
  }

  global.PackCodec = {
    parseHeader: parseHeader,
    unwrapToGzip: unwrapToGzip,
    gunzipToJson: gunzipToJson,
    validatePayload: validatePayload,
    summarize: summarize
  };
})(typeof window !== 'undefined' ? window : globalThis);
