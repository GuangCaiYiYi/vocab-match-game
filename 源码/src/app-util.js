/* ============================================================
 * 1. 基础工具、配置、词库服务器 API、本机数据库
 * ============================================================ */
const APP_VERSION = '3.0.0';
const Core = window.VocabCore;
const RAW_WORDS = window.VOCAB_WORDS || [];
const HIGH_SCHOOL_DATA = window.VOCAB_HIGH_SCHOOL || null;
const JUNIOR_HIGH_DATA = window.VOCAB_JUNIOR_HIGH || null;

const MODES = [
  { id: 1, n: '单人练习' },
  { id: 2, n: '双人同屏' },
  { id: 3, n: '三人同屏' },
  { id: 4, n: '四人同屏' },
  { id: 10, n: '十人同屏' }
];
const LEVEL_LIST = ['简单', '中等', '困难', '全部'];
const SIZES = [5, 8, 12];
const MAX_PLAYERS = 10;
const BUILTIN_BANK_ID = 'builtin';
const HIGH_SCHOOL_BANK_ID = 'builtin-hs';
const JUNIOR_HIGH_BANK_ID = 'builtin-junior';
const CFG_KEY = 'vocabking.config.v2';
const ACTIVE_BANK_KEY = 'vocabking.activeBank.v2';
const HS_SCOPE_KEY = 'vocabking.hsScope.v1';
const BANK_FALLBACK_KEY = 'vocabking.banks.fallback.v2';
const ACCENT_KEY = 'vocabking.accent.v1';
const ACCENT_DEFAULT = '#111111';
const ACCENT_PRESETS = [
  { name: '墨黑', value: '#111111' },
  { name: '靛蓝', value: '#4f46e5' },
  { name: '松绿', value: '#0f766e' },
  { name: '珊瑚', value: '#be123c' },
  { name: '琥珀', value: '#b45309' }
];
const NAMES_DEFAULT = Array.from({ length: MAX_PLAYERS }, function (_, i) { return '玩家' + (i + 1); });
const UI_TEXT_MAX = 16;

const byId = function (id) { return document.getElementById(id); };
const queryAll = function (selector, root) {
  return Array.prototype.slice.call((root || document).querySelectorAll(selector));
};
function createEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}
function clearNode(node) {
  while (node && node.firstChild) node.removeChild(node.firstChild);
}
function shuffleArray(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
function uid(prefix) {
  let rand = '';
  try {
    const buf = new Uint32Array(2);
    const cryptoObj = window.crypto || window.msCrypto;
    if (cryptoObj && cryptoObj.getRandomValues) {
      cryptoObj.getRandomValues(buf);
      rand = buf[0].toString(36) + buf[1].toString(36);
    }
  } catch (e) { /* 使用 Math.random 兜底 */ }
  if (!rand) {
    rand = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
  }
  return prefix + Date.now().toString(36) + rand;
}
function messageOf(err) {
  if (!err) return '未知错误';
  if (typeof err === 'string') return err;
  return err.message || String(err);
}
function friendlyError(err) {
  const msg = messageOf(err);
  if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(msg)) {
    return '无法连接服务器（请确认服务器已启动、在同一 WiFi，并检查防火墙）';
  }
  if (/AbortError|timeout|超时/i.test(msg)) return '请求超时';
  return msg;
}
function sanitizeName(value, max) {
  const s = String(value == null ? '' : value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, max || 60);
}
function formatNumber(n) {
  return Number(n || 0).toLocaleString('zh-CN');
}
function formatSeconds(ms) {
  return (Math.max(0, Number(ms) || 0) / 1000).toFixed(1);
}
function readFileBuffer(file) {
  if (file.arrayBuffer) return file.arrayBuffer();
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = function () { resolve(reader.result); };
    reader.onerror = function () { reject(reader.error || new Error('文件读取失败')); };
    reader.readAsArrayBuffer(file);
  });
}
function downloadJSON(data, fileName) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(function () {
    try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    if (a.parentNode) a.parentNode.removeChild(a);
  }, 1500);
}
function safeFileName(name) {
  const s = sanitizeName(name, 50).replace(/[\\/:*?"<>|]/g, '_');
  return s || 'vocab-bank';
}
function levelsToCounts(levels) {
  const counts = { '简单': 0, '中等': 0, '困难': 0, '全部': 0 };
  if (levels && typeof levels === 'object') {
    Object.keys(counts).forEach(function (key) {
      const n = Number(levels[key]);
      if (Number.isFinite(n) && n > 0) counts[key] = Math.floor(n);
    });
  }
  return { counts: counts, available: LEVEL_LIST.filter(function (l) { return l !== '全部' && counts[l] > 0; }) };
}

/* ------------------------------------------------------------
 * 浏览器本地存储封装。file:// 或隐私模式下 localStorage/IDB 可能不可用，
 * 所有访问都必须兜底，绝不因存储失败卡住游戏。
 * ------------------------------------------------------------ */
const LS = {
  get: function (key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  },
  set: function (key, value) {
    try { window.localStorage.setItem(key, value); return true; } catch (e) { return false; }
  },
  remove: function (key) {
    try { window.localStorage.removeItem(key); return true; } catch (e) { return false; }
  }
};

function normalizeHexColor(value) {
  if (typeof value !== 'string') return null;
  let s = value.trim().toLowerCase();
  if (!s) return null;
  if (s.charAt(0) !== '#') s = '#' + s;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
  }
  return /^#[0-9a-f]{6}$/.test(s) ? s : null;
}
function hexToRgb(hex) {
  const color = normalizeHexColor(hex) || ACCENT_DEFAULT;
  return {
    r: parseInt(color.slice(1, 3), 16),
    g: parseInt(color.slice(3, 5), 16),
    b: parseInt(color.slice(5, 7), 16)
  };
}
function luminanceOf(hex) {
  const rgb = hexToRgb(hex);
  const channel = function (value) {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}
function applyAccentColor(value, persist) {
  const color = normalizeHexColor(value) || ACCENT_DEFAULT;
  const rgb = hexToRgb(color);
  const ink = luminanceOf(color) > 0.58 ? '#111111' : '#ffffff';
  const root = document.documentElement;
  root.style.setProperty('--accent', color);
  root.style.setProperty('--on-accent', ink);
  root.style.setProperty('--accent-soft', 'rgba(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ', 0.10)');
  root.style.setProperty('--accent-ring', 'rgba(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ', 0.24)');
  root.dataset.accent = color;
  if (persist) LS.set(ACCENT_KEY, color);
  return color;
}
applyAccentColor(LS.get(ACCENT_KEY) || ACCENT_DEFAULT, false);

function defaultConfig() {
  return {
    mode: 3,
    level: '全部',
    size: 8,
    names: NAMES_DEFAULT.slice()
  };
}
function sanitizeConfig(raw) {
  const out = defaultConfig();
  if (!raw || typeof raw !== 'object') return out;
  if ([1, 2, 3, 4, 10].includes(Number(raw.mode))) out.mode = Number(raw.mode);
  if (LEVEL_LIST.includes(raw.level)) out.level = raw.level;
  if (SIZES.includes(Number(raw.size))) out.size = Number(raw.size);
  if (Array.isArray(raw.names)) {
    for (let i = 0; i < MAX_PLAYERS; i++) {
      if (typeof raw.names[i] === 'string') out.names[i] = raw.names[i].slice(0, UI_TEXT_MAX);
    }
  }
  return out;
}
function loadConfig() {
  const raw = LS.get(CFG_KEY);
  if (!raw) return defaultConfig();
  try { return sanitizeConfig(JSON.parse(raw)); } catch (e) { return defaultConfig(); }
}
let CFG = loadConfig();
function saveConfig() {
  LS.set(CFG_KEY, JSON.stringify({
    mode: CFG.mode,
    level: CFG.level,
    size: CFG.size,
    names: CFG.names.slice(0, MAX_PLAYERS)
  }));
}
function snapshotConfig() {
  return {
    mode: CFG.mode,
    level: CFG.level,
    size: CFG.size,
    names: CFG.names.slice(0, MAX_PLAYERS)
  };
}

/* ------------------------------------------------------------
 * 词库服务器 API（当前仅有词库接口；房间接口预留在 server.js）
 * 由 server.js 托管页面时自动启用；file:// 或 GitHub Pages 静态打开时自动离线。
 * ------------------------------------------------------------ */
const Api = {
  base: (window.VOCAB_API_BASE || './api').replace(/\/+$/, ''),
  online: false,
  health: null,
  lastError: '',

  request: async function (path, options) {
    options = options || {};
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, options.timeout || 8000);
    const init = {
      method: options.method || 'GET',
      headers: {},
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal
    };
    if (options.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    try {
      const res = await fetch(this.base + '/' + String(path || '').replace(/^\/+/, ''), init);
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { /* 非 JSON */ }
      if (!res.ok) {
        throw new Error((data && (data.message || data.error)) || ('服务器返回 HTTP ' + res.status));
      }
      if (!data || data.ok !== true) throw new Error((data && (data.message || data.error)) || '服务器返回格式不正确');
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('请求超时');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  },

  detect: async function () {
    this.online = false;
    this.health = null;
    this.lastError = '';
    if (!/^https?:$/.test(window.location.protocol)) {
      this.lastError = '当前是本地文件或非 HTTP 环境';
      return false;
    }
    if (/\.github\.io$/i.test(window.location.hostname)) {
      this.lastError = 'GitHub Pages 是纯静态托管';
      return false;
    }
    try {
      const health = await this.request('health', { timeout: 2500 });
      this.health = health;
      if (!health || !health.capabilities || health.capabilities.wordBanks !== true) {
        this.lastError = '当前站点没有词库服务器接口';
        this.online = false;
        return false;
      }
      this.online = true;
      return true;
    } catch (err) {
      this.lastError = messageOf(err);
      return false;
    }
  },

  hasCapability: function (name) {
    return !!(this.online && this.health && this.health.capabilities && this.health.capabilities[name]);
  },
  supportsWordBanks: function () { return this.hasCapability('wordBanks'); },
  supportsRooms: function () { return this.hasCapability('rooms'); },

  listBanks: async function () {
    const data = await this.request('banks');
    return Array.isArray(data.banks) ? data.banks : [];
  },
  getBank: async function (id) {
    const data = await this.request('banks/' + encodeURIComponent(id));
    return data.bank;
  },
  uploadBank: async function (name, words) {
    const data = await this.request('banks', { method: 'POST', body: { name: name, words: words } });
    return data.bank;
  },
  deleteBank: async function (id) {
    return this.request('banks/' + encodeURIComponent(id), { method: 'DELETE' });
  }
};

/* ------------------------------------------------------------
 * 本机词库数据库：优先 IndexedDB，失败时退回 localStorage，再不行只存内存。
 * 每种持久化方式都会告知 UI，避免用户以为上传后永久保存。
 * ------------------------------------------------------------ */
const BankDB = (function () {
  const DB_NAME = 'vocab-kingdom-banks';
  const STORE = 'banks';
  let mode = 'unknown';   // idb | ls | memory | unknown
  let db = null;
  let records = new Map();
  let initPromise = null;

  function validRecord(rec) {
    return !!(rec && typeof rec.id === 'string' && rec.id.length <= 200 &&
      rec.id !== BUILTIN_BANK_ID && rec.id !== HIGH_SCHOOL_BANK_ID &&
      rec.id !== JUNIOR_HIGH_BANK_ID &&
      typeof rec.name === 'string' && Array.isArray(rec.words) && rec.words.length > 0);
  }
  function setFromArray(arr) {
    records = new Map();
    if (!Array.isArray(arr)) return;
    arr.forEach(function (rec) {
      if (validRecord(rec)) records.set(rec.id, rec);
    });
  }
  function toArray() { return Array.from(records.values()); }

  function openIDB() {
    return new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) return reject(new Error('浏览器不支持 IndexedDB'));
      let req;
      try { req = window.indexedDB.open(DB_NAME, 1); } catch (err) { return reject(err); }
      req.onupgradeneeded = function () {
        try {
          if (!req.result.objectStoreNames.contains(STORE)) {
            req.result.createObjectStore(STORE, { keyPath: 'id' });
          }
        } catch (err) { /* ignore */ }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
      req.onblocked = function () { reject(new Error('IndexedDB 被其他页面占用')); };
    });
  }
  function idbGetAll(database) {
    return new Promise(function (resolve, reject) {
      const tx = database.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 读取失败')); };
    });
  }
  function idbPut(database, rec) {
    return new Promise(function (resolve, reject) {
      const tx = database.transaction(STORE, 'readwrite');
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB 写入失败')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB 写入被中止')); };
      tx.objectStore(STORE).put(rec);
    });
  }
  function idbDelete(database, id) {
    return new Promise(function (resolve, reject) {
      const tx = database.transaction(STORE, 'readwrite');
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB 删除失败')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB 删除被中止')); };
      tx.objectStore(STORE).delete(id);
    });
  }
  function loadFallback() {
    const raw = LS.get(BANK_FALLBACK_KEY);
    if (!raw) return null;
    try {
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : null;
    } catch (e) { return null; }
  }
  function probeLocalStorage() {
    const key = 'vocabking.__probe__';
    if (!LS.set(key, '1')) return false;
    const ok = LS.get(key) === '1';
    LS.remove(key);
    return ok;
  }
  function persistFallback() {
    return LS.set(BANK_FALLBACK_KEY, JSON.stringify(toArray()));
  }

  async function init() {
    if (initPromise) return initPromise;
    initPromise = (async function () {
      try {
        db = await openIDB();
        const arr = await idbGetAll(db);
        setFromArray(arr);
        mode = 'idb';
        try {
          db.onversionchange = function () { try { db.close(); } catch (e) { /* ignore */ } };
        } catch (e) { /* ignore */ }
      } catch (err) {
        const arr = loadFallback();
        setFromArray(arr || []);
        mode = probeLocalStorage() ? 'ls' : 'memory';
      }
      return toArray();
    })();
    return initPromise;
  }

  async function put(rec) {
    if (!initPromise) await init();
    if (!validRecord(rec)) throw new Error('词库记录无效');
    if (mode === 'idb') {
      try {
        await idbPut(db, rec);
        records.set(rec.id, rec);
        return true;
      } catch (err) {
        // IndexedDB 写入失败：尽量退回 localStorage，不丢当前内存数据
        mode = probeLocalStorage() ? 'ls' : 'memory';
      }
    }
    records.set(rec.id, rec);
    if (mode === 'ls') {
      if (persistFallback()) return true;
      mode = 'memory';
    }
    return false;
  }

  async function remove(id) {
    if (!initPromise) await init();
    if (mode === 'idb') {
      try {
        await idbDelete(db, id);
        records.delete(id);
        return true;
      } catch (err) {
        mode = probeLocalStorage() ? 'ls' : 'memory';
      }
    }
    records.delete(id);
    if (mode === 'ls') {
      if (persistFallback()) return true;
      mode = 'memory';
    }
    return false;
  }

  return {
    init: init,
    put: put,
    remove: remove,
    list: function () { return toArray(); },
    get persistence() { return mode; }
  };
})();

function storageModeLabel() {
  if (BankDB.persistence === 'idb') return 'IndexedDB 本机数据库';
  if (BankDB.persistence === 'ls') return '浏览器 localStorage';
  if (BankDB.persistence === 'memory') return '仅本次会话（刷新后不保留）';
  return '检测中…';
}
