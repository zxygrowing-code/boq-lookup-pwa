/*
 * storage.js — iPhone 本地 IndexedDB 存储（数据只存在本机，不上传）
 * 数据包以「已解密的 Gzip 字节」形式保存，启动时本地解压，体积小、读取快。
 * 覆盖更新在单个事务中同时写入 data + info，保证原子性：要么全部成功，要么旧数据原样保留。
 */
(function (global) {
  'use strict';

  var DB_NAME = 'BoqMobileLookupDB';
  var DB_VERSION = 1;
  var STORE = 'kv';
  var dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
  }

  async function get(key) {
    var db = await openDB();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE, 'readonly');
      var r = tx.objectStore(STORE).get(key);
      r.onsuccess = function () { resolve(r.result === undefined ? null : r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }

  async function savePack(gzBytes, info) {
    var db = await openDB();
    // 拷贝为独立 ArrayBuffer，避免 iOS 对 Blob/视图存储的兼容问题
    var ab = gzBytes.buffer.slice(gzBytes.byteOffset, gzBytes.byteOffset + gzBytes.byteLength);
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE, 'readwrite');
      var st = tx.objectStore(STORE);
      st.put(ab, 'packData');
      st.put(info, 'packInfo');
      tx.oncomplete = function () { resolve(); };
      tx.onabort = tx.onerror = function () {
        reject(tx.error || new Error('写入本地存储失败（可能空间不足）'));
      };
    });
  }

  async function loadPack() {
    var info = await get('packInfo');
    if (!info) return null;
    var data = await get('packData');
    if (!data) return null;
    return { info: info, gz: new Uint8Array(data) };
  }

  async function clearPack() {
    var db = await openDB();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(STORE, 'readwrite');
      var st = tx.objectStore(STORE);
      st.delete('packData');
      st.delete('packInfo');
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function requestPersist() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        if (await navigator.storage.persisted()) return true;
        return await navigator.storage.persist();
      }
    } catch (e) {}
    return false;
  }

  async function estimate() {
    try {
      if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
    } catch (e) {}
    return null;
  }

  global.LocalStore = {
    savePack: savePack,
    loadPack: loadPack,
    clearPack: clearPack,
    requestPersist: requestPersist,
    estimate: estimate
  };
})(window);
