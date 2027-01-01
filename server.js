#!/usr/bin/env node
/*
 * 词汇消消乐 · 可选局域网服务器
 *
 * 当前已实现：
 *   GET    /api/health
 *   GET    /api/banks
 *   POST   /api/banks
 *   GET    /api/banks/:id
 *   DELETE /api/banks/:id
 * 已预留但未启用：
 *   /api/rooms*  → 501（联机房间/对局/SSE 等，协议见《联机接口协议.md》）
 * 后续房间实现的建议路由（当前统一由 /api/rooms* 兜底返回 501）：
 *   GET    /api/rooms                 大厅列表
 *   POST   /api/rooms                 建房（房主带上所选词库）
 *   POST   /api/rooms/:code/join      加入
 *   POST   /api/rooms/:code/ready     准备
 *   POST   /api/rooms/:code/start     房主开始
 *   POST   /api/rooms/:code/progress  上报消除进度
 *   POST   /api/rooms/:code/finish    上报完成
 *   POST   /api/rooms/:code/leave     离开
 *   GET    /api/rooms/:code/events    SSE 事件流
 * 房间状态、SSE 事件信封和客户端适配器契约已在协议文档中定义。
 *
 * 零依赖，Node.js 18+ 即可运行：
 *   node server.js [端口]
 *   PORT=8081 node server.js
 * 仅用于可信局域网；当前没有登录/权限系统。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const VERSION = '3.0.0';
const ROOT_DIR = __dirname;
const INDEX_FILE = path.join(ROOT_DIR, 'index.html');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');
const BANKS_DIR = path.join(DATA_DIR, 'banks');
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_WORDS = 50000;
const MAX_WORD_LEN = 300;
const MAX_ANSWER_LEN = 2000;
const BANK_ID_RE = /^bank_[a-f0-9]{16,40}$/;
const BANK_FILE_RE = /^bank_[a-f0-9]{16,40}\.json$/;
const HOST = process.env.HOST || '0.0.0.0';
const LEVELS = { '简单': '简单', '基础': '简单', '初级': '简单', 'easy': '简单', 'basic': '简单', '中等': '中等', '中级': '中等', 'medium': '中等', 'normal': '中等', '困难': '困难', '难': '困难', 'hard': '困难', 'difficult': '困难', '全部': '全部', 'all': '全部', '任意': '全部', '混合': '全部' };
const FIELD_ALIASES = {
  word: ['word', 'english', 'en', 'term', '单词', '英文', '英文单词', '词汇', '词条'],
  answer: ['answer', 'meaning', 'translation', 'definition', 'chinese', 'cn', 'zh', '中文', '中文释义', '中文意思', '汉语', '释义', '意思', '解释', '翻译'],
  ipa: ['ipa', 'phonetic', 'pronunciation', '音标', '发音', '音标(美式KK)', '音标（美式KK）', '音标(英式)', '美式音标', '英式音标'],
  pos: ['pos', 'partofspeech', 'part of speech', '词性', '词类'],
  level: ['level', 'difficulty', 'grade', '难度', '分级', '级别', '等级'],
  no: ['no', 'number', 'index', 'id', '序号', '编号']
};
const ALIAS_TO_FIELD = new Map();
Object.keys(FIELD_ALIASES).forEach(field => {
  FIELD_ALIASES[field].forEach(alias => ALIAS_TO_FIELD.set(normKey(alias), field));
});

let storageReady = false;
let storageMessage = '';

function normKey(value) {
  return String(value == null ? '' : value)
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[\s_\-()（）\[\]【】{}<>《》]/g, '');
}

function cleanText(value, maxLen) {
  if (value == null) return '';
  let s = String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
  return s;
}

function normalizeLevel(value) {
  const raw = cleanText(value, 40);
  if (!raw) return '全部';
  return LEVELS[raw] || LEVELS[raw.toLowerCase()] || '全部';
}

function getField(obj, field) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
  const keys = Object.keys(obj);
  for (const key of keys) {
    if (ALIAS_TO_FIELD.get(normKey(key)) !== field) continue;
    const value = obj[key];
    if (value != null && String(value).trim() !== '') return value;
  }
  return '';
}

function normalizeWords(input) {
  if (!Array.isArray(input)) throw apiError(400, 'INVALID_WORDS', 'words 必须是数组');
  const words = [];
  const seen = new Set();
  let skipped = 0;
  let duplicates = 0;
  for (let i = 0; i < input.length; i++) {
    if (words.length >= MAX_WORDS) break;
    const item = input[i];
    if (!item || typeof item !== 'object') { skipped++; continue; }
    const word = cleanText(getField(item, 'word'), MAX_WORD_LEN);
    const answer = cleanText(getField(item, 'answer'), MAX_ANSWER_LEN);
    if (!word || !answer) { skipped++; continue; }
    const key = word + '\u001F' + answer;
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    const no = Number.parseInt(getField(item, 'no'), 10);
    words.push({
      word: word,
      answer: answer,
      ipa: cleanText(getField(item, 'ipa'), 120),
      pos: cleanText(getField(item, 'pos'), 80),
      level: normalizeLevel(getField(item, 'level')),
      no: Number.isFinite(no) && no > 0 ? no : words.length + 1
    });
  }
  return { words: words, skipped: skipped, duplicates: duplicates };
}

function summarizeLevels(words) {
  const counts = { '简单': 0, '中等': 0, '困难': 0, '全部': 0 };
  for (const word of words) {
    const level = ['简单', '中等', '困难'].includes(word.level) ? word.level : '全部';
    counts[level]++;
  }
  return counts;
}

function apiError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

function sendError(res, err) {
  const status = Number(err && err.status) || 500;
  const expose = status < 500 || !!(err && err.expose);
  const payload = {
    ok: false,
    error: expose ? (err.code || 'BAD_REQUEST') : 'INTERNAL_ERROR',
    message: expose ? (err.message || '请求失败') : '服务器内部错误'
  };
  if (!expose) console.error('[server]', err);
  if (!res.headersSent) sendJson(res, status, payload);
  else { try { res.end(); } catch (e) { /* ignore */ } }
}

function requireStorage() {
  if (!storageReady) throw apiError(503, 'STORAGE_UNAVAILABLE', '服务器词库存储不可用：' + (storageMessage || '未知原因'));
}

async function initStorage() {
  try {
    await fsp.mkdir(BANKS_DIR, { recursive: true });
    const probe = path.join(BANKS_DIR, '.write-test-' + process.pid);
    await fsp.writeFile(probe, 'ok');
    await fsp.unlink(probe);
    storageReady = true;
    storageMessage = '';
  } catch (err) {
    storageReady = false;
    storageMessage = err.message || String(err);
    console.error('[server] 词库存储不可用：' + storageMessage);
    console.error('[server] 页面仍可访问，但 /api/banks* 会返回 503。请检查目录写权限或设置 DATA_DIR。');
  }
}

function bankMeta(bank) {
  return {
    id: bank.id,
    name: bank.name,
    count: Array.isArray(bank.words) ? bank.words.length : Number(bank.count) || 0,
    levels: bank.levels || summarizeLevels(bank.words || []),
    createdAt: Number(bank.createdAt) || 0,
    updatedAt: Number(bank.updatedAt) || 0
  };
}

async function listBanks() {
  requireStorage();
  let names = [];
  try {
    names = await fsp.readdir(BANKS_DIR);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const metas = [];
  for (const name of names) {
    if (!BANK_FILE_RE.test(name)) continue;
    try {
      const raw = await fsp.readFile(path.join(BANKS_DIR, name), 'utf8');
      const bank = JSON.parse(raw);
      if (!bank || typeof bank.id !== 'string') continue;
      const meta = bankMeta(bank);
      if (meta.id + '.json' === name) metas.push(meta);
    } catch (err) {
      // 坏文件不影响其它词库
      console.warn('[server] 跳过无法读取的词库文件 ' + name + '：' + err.message);
    }
  }
  metas.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return metas;
}

async function readBank(id) {
  requireStorage();
  if (!BANK_ID_RE.test(id)) throw apiError(400, 'INVALID_BANK_ID', '词库 ID 格式不正确');
  try {
    const raw = await fsp.readFile(path.join(BANKS_DIR, id + '.json'), 'utf8');
    const bank = JSON.parse(raw);
    if (!bank || typeof bank !== 'object' || !Array.isArray(bank.words)) {
      throw apiError(500, 'CORRUPT_BANK', '服务器上的词库文件损坏');
    }
    return bank;
  } catch (err) {
    if (err.code === 'ENOENT') throw apiError(404, 'BANK_NOT_FOUND', '找不到该词库');
    throw err;
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      req.resume();
      return reject(apiError(413, 'PAYLOAD_TOO_LARGE', '请求体过大（上限 16MB）'));
    }
    let size = 0;
    let finished = false;
    const chunks = [];
    const fail = (err) => {
      if (finished) return;
      finished = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (finished) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(apiError(413, 'PAYLOAD_TOO_LARGE', '请求体过大（上限 16MB）'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (finished) return;
      finished = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(apiError(400, 'INVALID_JSON', '请求体不是有效的 JSON'));
      }
    });
    req.on('error', (err) => fail(err));
    req.on('aborted', () => fail(apiError(400, 'REQUEST_ABORTED', '请求被中断')));
  });
}

async function createBank(req) {
  requireStorage();
  const body = await readJsonBody(req);
  const name = cleanText(body && body.name, 60) || '未命名词库';
  const normalized = normalizeWords(body && body.words);
  if (!normalized.words.length) {
    throw apiError(400, 'NO_VALID_WORDS', '没有解析到有效词条（需要 word 和 answer）');
  }
  const id = 'bank_' + crypto.randomBytes(12).toString('hex');
  const now = Date.now();
  const bank = {
    id: id,
    name: name,
    count: normalized.words.length,
    levels: summarizeLevels(normalized.words),
    createdAt: now,
    updatedAt: now,
    words: normalized.words
  };
  const file = path.join(BANKS_DIR, id + '.json');
  const tmp = file + '.' + process.pid + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(bank), 'utf8');
  await fsp.rename(tmp, file);
  console.log('[server] 已保存词库：' + id + '，' + normalized.words.length + ' 词，跳过 ' + normalized.skipped + ' 条');
  return bank;
}

async function deleteBank(id) {
  requireStorage();
  if (!BANK_ID_RE.test(id)) throw apiError(400, 'INVALID_BANK_ID', '词库 ID 格式不正确');
  try {
    await fsp.unlink(path.join(BANKS_DIR, id + '.json'));
  } catch (err) {
    if (err.code === 'ENOENT') throw apiError(404, 'BANK_NOT_FOUND', '找不到该词库');
    throw err;
  }
  console.log('[server] 已删除词库：' + id);
}

async function handleApi(req, res, pathname) {
  if (pathname === '/api/health') {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw apiError(405, 'METHOD_NOT_ALLOWED', '只支持 GET');
    return sendJson(res, 200, {
      ok: true,
      name: '词汇消消乐 · 局域网服务器',
      version: VERSION,
      protocolVersion: 1,
      capabilities: { wordBanks: storageReady, rooms: false },
      storageReady: storageReady,
      storageMessage: storageReady ? '' : storageMessage,
      time: new Date().toISOString()
    });
  }

  if (pathname === '/api/rooms' || pathname.startsWith('/api/rooms/')) {
    const err = apiError(501, 'NOT_IMPLEMENTED', '局域网房间与实时对局同步接口已预留，当前版本未启用');
    err.expose = true;
    throw err;
  }

  if (pathname === '/api/banks') {
    if (req.method === 'GET') {
      const banks = await listBanks();
      return sendJson(res, 200, { ok: true, banks: banks });
    }
    if (req.method === 'POST') {
      const bank = await createBank(req);
      return sendJson(res, 200, {
        ok: true,
        bank: {
          id: bank.id,
          name: bank.name,
          count: bank.words.length,
          levels: bank.levels,
          createdAt: bank.createdAt,
          updatedAt: bank.updatedAt
        }
      });
    }
    throw apiError(405, 'METHOD_NOT_ALLOWED', '只支持 GET 和 POST');
  }

  if (pathname.startsWith('/api/banks/')) {
    let rawId = pathname.slice('/api/banks/'.length);
    let id;
    try { id = decodeURIComponent(rawId); } catch (err) { throw apiError(400, 'INVALID_BANK_ID', '词库 ID 无法解码'); }
    if (req.method === 'GET') {
      const bank = await readBank(id);
      return sendJson(res, 200, { ok: true, bank: bank });
    }
    if (req.method === 'DELETE') {
      await deleteBank(id);
      return sendJson(res, 200, { ok: true, deleted: id });
    }
    throw apiError(405, 'METHOD_NOT_ALLOWED', '只支持 GET 和 DELETE');
  }

  throw apiError(404, 'NOT_FOUND', '接口不存在');
}

async function sendIndex(res, method) {
  let data;
  try {
    data = await fsp.readFile(INDEX_FILE);
  } catch (err) {
    if (err.code === 'ENOENT') throw apiError(404, 'INDEX_NOT_FOUND', '找不到 index.html，请确认它与 server.js 在同一目录');
    throw err;
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  if (method === 'HEAD') res.end();
  else res.end(data);
}

async function handleRequest(req, res) {
  let url;
  try { url = new URL(req.url || '/', 'http://localhost'); }
  catch (err) { throw apiError(400, 'BAD_URL', '请求地址无效'); }
  const pathname = url.pathname || '/';

  if (pathname.startsWith('/api/')) return await handleApi(req, res, pathname);
  if (pathname === '/' || pathname === '/index.html') {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw apiError(405, 'METHOD_NOT_ALLOWED', '只支持 GET');
    return await sendIndex(res, req.method);
  }
  if (pathname === '/favicon.ico') {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Allow': 'GET, HEAD, POST, DELETE' });
    res.end();
    return;
  }
  throw apiError(404, 'NOT_FOUND', '页面不存在（服务器只提供 / 和 /index.html）');
}

function printUrls(port) {
  console.log('');
  console.log('  词汇消消乐 · 局域网服务器 v' + VERSION);
  console.log('  本机打开： http://localhost:' + port + '/');
  const ifaces = os.networkInterfaces();
  const urls = [];
  Object.keys(ifaces).forEach((name) => {
    (ifaces[name] || []).forEach((addr) => {
      if (addr.family !== 'IPv4' || addr.internal) return;
      urls.push('  ' + name + '： http://' + addr.address + ':' + port + '/');
    });
  });
  if (urls.length) {
    console.log('  同一 WiFi 下的手机/电脑可打开：');
    urls.forEach((line) => console.log(line));
  } else {
    console.log('  没有检测到局域网 IPv4 地址，请确认设备已连接 WiFi/热点。');
  }
  console.log('');
  console.log('  当前状态：词库接口 ' + (storageReady ? '可用' : '不可用（' + storageMessage + '）') +
    '；联机房间/对局接口已预留但未启用（返回 501）。');
  console.log('  按 Ctrl+C 停止服务器。');
  console.log('');
}

function parsePort() {
  const arg = process.argv.slice(2).find((a) => /^\d+$/.test(a));
  const raw = process.env.PORT || arg || '8080';
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 8080;
}

function start() {
  initStorage().then(() => {
    const explicitPort = !!(process.env.PORT || process.argv.slice(2).some((a) => /^\d+$/.test(a)));
    const server = http.createServer((req, res) => {
      handleRequest(req, res).catch((err) => sendError(res, err));
    });
    let attempts = 0;
    const port = parsePort();
    const tryListen = (candidate) => {
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && !explicitPort && attempts < 10) {
          attempts++;
          console.log('[server] 端口 ' + candidate + ' 已被占用，尝试 ' + (candidate + 1) + '…');
          tryListen(candidate + 1);
          return;
        }
        console.error('[server] 无法监听：' + err.message);
        process.exit(1);
      });
      server.listen(candidate, HOST, () => printUrls(candidate));
    };
    tryListen(port);
  });
}

start();
