/*
 * 词汇消消乐 · 纯逻辑核心
 * 词库解析、编码识别、抽题与难度统计；不依赖 DOM，可在浏览器和 Node 中测试。
 */
(function (root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.VocabCore = core;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const VERSION = '3.0.0';
  const LEVELS = ['简单', '中等', '困难'];
  const ALL_LEVEL = '全部';
  const MAX_WORD_LEN = 300;
  const MAX_ANSWER_LEN = 2000;
  const MAX_WORDS = 50000;
  const MAX_FILE_BYTES = 10 * 1024 * 1024;

  const LEVEL_ALIASES = {
    '简单': '简单', '基础': '简单', '初级': '简单', '容易': '简单',
    'easy': '简单', 'basic': '简单', 'beginner': '简单',
    '中等': '中等', '中级': '中等', '普通': '中等', '一般': '中等',
    'medium': '中等', 'normal': '中等', 'intermediate': '中等',
    '困难': '困难', '高难': '困难', '高级': '困难', '难': '困难',
    'hard': '困难', 'difficult': '困难', 'advanced': '困难',
    '全部': '全部', 'all': '全部', '任意': '全部', '混合': '全部', '未分级': '全部'
  };

  const FIELD_ALIASES = {
    word: ['word', 'english', 'en', 'term', 'vocabulary', 'vocab', '单词', '英文', '英语', '英文单词', '词汇', '词条'],
    answer: ['answer', 'meaning', 'translation', 'definition', 'chinese', 'cn', 'zh', '中文', '中文释义', '中文意思', '汉语', '释义', '意思', '解释', '翻译'],
    ipa: ['ipa', 'phonetic', 'pronunciation', '音标', '发音', '音标(美式KK)', '音标（美式KK）', '音标(英式)', '美式音标', '英式音标'],
    pos: ['pos', 'partofspeech', 'part of speech', '词性', '词类'],
    level: ['level', 'difficulty', 'grade', '难度', '分级', '级别', '等级'],
    no: ['no', 'number', 'index', 'id', '序号', '编号']
  };

  const ALIAS_TO_FIELD = new Map();
  Object.keys(FIELD_ALIASES).forEach(field => {
    FIELD_ALIASES[field].forEach(alias => {
      ALIAS_TO_FIELD.set(normKey(alias), field);
    });
  });

  function normKey(key) {
    return String(key == null ? '' : key)
      .replace(/^\uFEFF/, '')
      .toLowerCase()
      .replace(/[\s_\-()（）\[\]【】{}<>《》]/g, '');
  }

  function normalizeLevel(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return ALL_LEVEL;
    return LEVEL_ALIASES[raw] || LEVEL_ALIASES[raw.toLowerCase()] || ALL_LEVEL;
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

  function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function getField(obj, field) {
    if (!isPlainObject(obj) && !Array.isArray(obj)) return '';
    if (Array.isArray(obj)) return '';
    const keys = Object.keys(obj);
    for (const key of keys) {
      if (ALIAS_TO_FIELD.get(normKey(key)) === field) {
        const value = obj[key];
        if (value != null && String(value).trim() !== '') return value;
      }
    }
    return '';
  }

  function looksLikeWordObject(obj) {
    return isPlainObject(obj) &&
      (getField(obj, 'word') !== '' || getField(obj, 'answer') !== '');
  }

  function entryFromObject(obj, index) {
    const word = cleanText(getField(obj, 'word'), MAX_WORD_LEN);
    const answer = cleanText(getField(obj, 'answer'), MAX_ANSWER_LEN);
    if (!word || !answer) return null;
    const ipa = cleanText(getField(obj, 'ipa'), 120);
    const pos = cleanText(getField(obj, 'pos'), 80);
    const levelRaw = getField(obj, 'level');
    const level = normalizeLevel(levelRaw);
    const noRaw = parseInt(getField(obj, 'no'), 10);
    return { word, answer, ipa, pos, level, no: Number.isFinite(noRaw) && noRaw > 0 ? noRaw : index + 1 };
  }

  function splitLoosePair(line) {
    let s = cleanText(line, 3000);
    if (!s || s.startsWith('#') || s.startsWith('//')) return null;
    s = s.replace(/^[\-*•·]\s*/, '');
    const separators = ['\t', '\uFF5C', '|', '\uFF1D', '=', '：', ':'];
    let at = -1;
    let sep = '';
    for (const candidate of separators) {
      const i = s.indexOf(candidate);
      if (i > 0 && (at === -1 || i < at)) { at = i; sep = candidate; }
    }
    let word = '';
    let answer = '';
    if (at > 0) {
      word = s.slice(0, at);
      answer = s.slice(at + sep.length);
    } else {
      // 兜底：英文部分 + 中文部分，例如 "apple 苹果"
      const m = s.match(/^(.+?)\s+([\u3400-\u9FFF].*)$/);
      if (!m) return null;
      word = m[1];
      answer = m[2];
    }
    word = word.replace(/\s*[\-–—:：=]+\s*$/, '').trim();
    answer = answer.trim();
    if (!word || !answer) return null;
    return { word, answer, ipa: '', pos: '', level: ALL_LEVEL };
  }

  function decodeBuffer(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const decoder = (label, fatal) => new TextDecoder(label, { fatal: !!fatal }).decode(bytes);
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return { text: decoder('utf-8').replace(/^\uFEFF/, ''), encoding: 'utf-8' };
    }
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return { text: decoder('utf-16le'), encoding: 'utf-16le' };
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return { text: decoder('utf-16be'), encoding: 'utf-16be' };
    try {
      return { text: decoder('utf-8', true), encoding: 'utf-8' };
    } catch (e) { /* 继续尝试中文常见编码 */ }
    try {
      return { text: decoder('gb18030', true), encoding: 'gb18030' };
    } catch (e) { /* 交给兜底 */ }
    return { text: decoder('utf-8'), encoding: 'utf-8-有损' };
  }

  function parseDelimitedRows(text, delimiter) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else inQuotes = false;
        } else {
          cell += ch;
        }
        continue;
      }
      if (ch === '"' && cell === '') { inQuotes = true; continue; }
      if (ch === delimiter) { row.push(cell); cell = ''; continue; }
      if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        continue;
      }
      cell += ch;
    }
    if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
    return rows;
  }

  function detectDelimiter(text, fileName) {
    if (/\.(tsv|tab)$/i.test(fileName || '')) return '\t';
    const firstLine = text.split(/\r?\n/).find(line => line.trim() !== '') || '';
    const count = { '\t': 0, ',': 0, ';': 0, '|': 0 };
    for (const ch of firstLine) if (ch in count) count[ch]++;
    if (count['\t'] > 0) return '\t';
    if (count[';'] > count[','] && count[';'] > 0) return ';';
    if (count[','] > 0) return ',';
    if (count['|'] > 0) return '|';
    return '';
  }

  function mapHeaderRow(row) {
    const map = row.map(cell => ALIAS_TO_FIELD.get(normKey(cell)) || null);
    const hasWord = map.includes('word');
    const hasAnswer = map.includes('answer');
    return (hasWord && hasAnswer) ? map : null;
  }

  function rowsToRawItems(rows) {
    const items = [];
    const nonEmpty = rows.filter(row => row.some(cell => String(cell).trim() !== ''));
    if (!nonEmpty.length) return items;
    let header = null;
    let start = 0;
    const first = nonEmpty[0];
    if (first.length >= 2) {
      header = mapHeaderRow(first);
      if (header) start = 1;
    }
    for (let i = start; i < nonEmpty.length; i++) {
      const row = nonEmpty[i];
      if (row.length === 1) {
        const loose = splitLoosePair(row[0]);
        if (loose) items.push(loose);
        continue;
      }
      if (header) {
        const obj = {};
        let hasField = false;
        for (let c = 0; c < row.length; c++) {
          const field = header[c];
          const value = String(row[c] == null ? '' : row[c]).trim();
          if (field && value !== '') { obj[field] = value; hasField = true; }
        }
        if (hasField) items.push(obj);
      } else {
        items.push({
          word: row[0],
          answer: row[1],
          level: row.length > 2 ? row[2] : ALL_LEVEL
        });
      }
    }
    return items;
  }

  function normalizeItem(item, index) {
    if (item == null) return null;
    if (typeof item === 'string') return splitLoosePair(item);
    if (Array.isArray(item)) {
      const obj = {};
      if (item.length > 0) obj.word = item[0];
      if (item.length > 1) obj.answer = item[1];
      if (item.length > 2) obj.level = item[2];
      return entryFromObject(obj, index);
    }
    if (isPlainObject(item)) return entryFromObject(item, index);
    return null;
  }

  function finalizeWords(rawItems, meta) {
    const words = [];
    const seen = new Set();
    let skipped = 0;
    let duplicates = 0;
    for (let index = 0; index < rawItems.length; index++) {
      if (words.length >= MAX_WORDS) break;
      const item = rawItems[index];
      const entry = normalizeItem(item, index);
      if (!entry || !entry.word || !entry.answer) { skipped++; continue; }
      const key = entry.word + '\u001F' + entry.answer;
      if (seen.has(key)) { duplicates++; continue; }
      seen.add(key);
      words.push(entry);
    }
    const levels = summarizeLevels(words);
    return {
      words,
      stats: Object.assign({
        valid: words.length,
        skipped,
        duplicates,
        levels: levels.counts,
        availableLevels: levels.available,
        uniqueWords: new Set(words.map(w => w.word)).size,
        uniqueAnswers: new Set(words.map(w => w.answer)).size
      }, meta || {})
    };
  }

  function parseJSONText(text) {
    let data;
    try {
      data = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new Error('JSON 解析失败：' + e.message);
    }
    let list;
    if (Array.isArray(data)) {
      list = data;
    } else if (isPlainObject(data)) {
      if (Array.isArray(data.words)) list = data.words;
      else if (Array.isArray(data.data)) list = data.data;
      else if (Array.isArray(data.list)) list = data.list;
      else if (looksLikeWordObject(data)) list = [data];
      else {
        list = Object.keys(data).map(key => {
          const value = data[key];
          if (isPlainObject(value)) {
            if (getField(value, 'word') === '') {
              const copy = Object.assign({}, value);
              copy.word = key;
              return copy;
            }
            return value;
          }
          if (Array.isArray(value)) {
            return { word: key, answer: value[0], pos: value[1], ipa: value[2], level: value[3] };
          }
          return { word: key, answer: value };
        });
      }
    } else {
      throw new Error('JSON 顶层必须是数组或对象');
    }
    return finalizeWords(list, { sourceFormat: 'json' });
  }

  function parseDelimitedText(text, fileName) {
    const delimiter = detectDelimiter(text, fileName);
    let items = [];
    let sourceFormat = 'txt';
    if (delimiter) {
      const rows = parseDelimitedRows(text, delimiter);
      const nonEmpty = rows.filter(row => row.some(cell => String(cell).trim() !== ''));
      if (nonEmpty.length) {
        items = rowsToRawItems(nonEmpty);
        sourceFormat = delimiter === '\t' ? 'tsv' : 'csv';
      }
    } else {
      const lines = text.split(/\r?\n/);
      for (const line of lines) {
        const item = splitLoosePair(line);
        if (item) items.push(item);
      }
    }
    return finalizeWords(items, { sourceFormat });
  }

  function parseWordFile(buffer, fileName) {
    if (!buffer) throw new Error('文件为空');
    const byteLength = buffer.byteLength != null ? buffer.byteLength : (buffer.length || 0);
    if (byteLength > MAX_FILE_BYTES) throw new Error('文件超过 10MB 限制');
    const decoded = decodeBuffer(buffer);
    const text = decoded.text;
    if (!text || !text.trim()) throw new Error('文件内容为空');
    const ext = String(fileName || '').toLowerCase().split('.').pop();
    const first = text.replace(/^\uFEFF/, '').trimStart().charAt(0);
    let result;
    if (ext === 'json' || first === '[' || first === '{') {
      result = parseJSONText(text);
    } else if (ext === 'csv' || ext === 'tsv' || ext === 'tab') {
      result = parseDelimitedText(text, fileName);
    } else {
      result = parseDelimitedText(text, fileName);
      if (!result.words.length) {
        const lines = text.split(/\r?\n/);
        const items = [];
        for (const line of lines) {
          const item = splitLoosePair(line);
          if (item) items.push(item);
        }
        result = finalizeWords(items, { sourceFormat: 'txt' });
      }
    }
    result.stats.encoding = decoded.encoding;
    result.stats.bytes = byteLength;
    if (!result.words.length) {
      throw new Error('没有解析到有效词条。请检查文件是否包含单词和释义两列，或使用 JSON/CSV 模板。');
    }
    return result;
  }

  function summarizeLevels(words) {
    const counts = { '简单': 0, '中等': 0, '困难': 0, '全部': 0 };
    for (const w of words || []) {
      const level = w && levelsSetHas(w.level) ? w.level : ALL_LEVEL;
      counts[level]++;
    }
    return { counts, available: LEVELS.filter(level => counts[level] > 0) };
  }

  function levelsSetHas(level) {
    return LEVELS.includes(level);
  }

  function shuffleCopy(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function tryGreedy(pool, count) {
    const usedWords = new Set();
    const usedAnswers = new Set();
    const out = [];
    const order = shuffleCopy(pool);
    for (const entry of order) {
      if (usedWords.has(entry.word) || usedAnswers.has(entry.answer)) continue;
      usedWords.add(entry.word);
      usedAnswers.add(entry.answer);
      out.push(entry);
      if (out.length === count) return out;
    }
    return null;
  }

  function tryMatching(pool, count) {
    if (!pool.length) return null;
    const entries = shuffleCopy(pool);
    const byWord = new Map();
    for (const entry of entries) {
      if (!byWord.has(entry.word)) byWord.set(entry.word, []);
      byWord.get(entry.word).push(entry);
    }
    const words = shuffleCopy(Array.from(byWord.keys()));
    const answerMatched = new Map();
    let steps = 0;
    const LIMIT = 1500000;
    const visited = new Set();
    function visit(word) {
      if (++steps > LIMIT) return false;
      const edges = byWord.get(word) || [];
      for (const entry of edges) {
        if (visited.has(entry.answer)) continue;
        visited.add(entry.answer);
        const previous = answerMatched.get(entry.answer);
        if (!previous || visit(previous.word)) {
          answerMatched.set(entry.answer, entry);
          return true;
        }
      }
      return false;
    }
    for (const word of words) {
      visited.clear();
      visit(word);
      if (answerMatched.size >= count) break;
    }
    if (answerMatched.size < count) return null;
    return Array.from(answerMatched.values()).slice(0, count);
  }

  function pickFromPool(pool, count) {
    if (!Array.isArray(pool) || pool.length < count) return null;
    for (let attempt = 0; attempt < 40; attempt++) {
      const picked = tryGreedy(pool, count);
      if (picked) return picked;
    }
    return tryMatching(pool, count);
  }

  /**
   * 抽取 count 对互不冲突的单词（每个英文单词和中文释义都只出现一次）。
   * 所选难度词条不足时，按既有行为回退到全部词条。
   */
  function pickWords(words, count, level) {
    if (!Array.isArray(words) || !count) return null;
    const wantedLevel = normalizeLevel(level);
    const all = words;
    let filtered = null;
    if (wantedLevel !== ALL_LEVEL) {
      filtered = words.filter(w => w.level === wantedLevel);
      const picked = pickFromPool(filtered, count);
      if (picked) return { words: picked, usedLevel: wantedLevel, levelFallback: false };
    }
    const pickedAll = pickFromPool(all, count);
    if (!pickedAll) return null;
    return { words: pickedAll, usedLevel: ALL_LEVEL, levelFallback: wantedLevel !== ALL_LEVEL };
  }

  function countAvailablePairs(words) {
    return Math.min(
      new Set((words || []).map(w => w.word)).size,
      new Set((words || []).map(w => w.answer)).size
    );
  }

  return {
    VERSION,
    LEVELS,
    ALL_LEVEL,
    MAX_WORD_LEN,
    MAX_ANSWER_LEN,
    MAX_WORDS,
    MAX_FILE_BYTES,
    normalizeLevel,
    normalizeWordInput: function (list) { return finalizeWords(list || [], {}); },
    parseWordFile,
    pickWords,
    summarizeLevels,
    countAvailablePairs,
    _internal: { splitLoosePair, parseDelimitedRows, detectDelimiter, cleanText }
  };
});
