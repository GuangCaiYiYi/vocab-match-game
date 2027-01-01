/* ============================================================
 * 2. 词库管理：基础词库、初中英语词库、高中英语词库、本机词库、服务器共享词库
 * ============================================================ */
const BankManager = {
  builtin: null,
  highSchool: null,
  juniorHigh: null,
  scopeByBank: {},
  locals: [],
  remote: [],
  activeId: BUILTIN_BANK_ID,
  ready: false,
  activating: false,
  serverLoaded: false,
  serverError: '',
  initPromise: null,
  lastPersistFailed: false
};

(function buildBuiltinBanks() {
  const normalized = Core.normalizeWordInput(RAW_WORDS);
  const words = normalized.words;
  BankManager.builtin = {
    id: BUILTIN_BANK_ID,
    name: '基础词库',
    source: 'builtin',
    serverId: null,
    words: words,
    count: words.length,
    levels: Core.summarizeLevels(words),
    createdAt: 0,
    updatedAt: 0
  };

  if (HIGH_SCHOOL_DATA && Array.isArray(HIGH_SCHOOL_DATA.books)) {
    const scopeGroups = [];
    const scopesById = {};
    const allRaw = [];
    const sourceBooks = HIGH_SCHOOL_DATA.books;
    for (let bi = 0; bi < sourceBooks.length; bi++) {
      const sourceBook = sourceBooks[bi] || {};
      const bookName = sanitizeName(sourceBook.name, 60) || ('分册' + (bi + 1));
      const unitScopes = [];
      const bookRaw = [];
      const sourceUnits = Array.isArray(sourceBook.units) ? sourceBook.units : [];
      for (let ui = 0; ui < sourceUnits.length; ui++) {
        const sourceUnit = sourceUnits[ui] || {};
        const unitName = sanitizeName(sourceUnit.name, 60) || ('Unit ' + (ui + 1));
        const unitWords = Core.normalizeWordInput(sourceUnit.words || []).words;
        for (const word of unitWords) { bookRaw.push(word); allRaw.push(word); }
        const scope = {
          id: 'unit:' + bi + ':' + ui,
          kind: 'unit',
          group: bookName,
          label: unitName,
          displayName: bookName + ' · ' + unitName,
          words: unitWords,
          levels: Core.summarizeLevels(unitWords),
          count: unitWords.length
        };
        unitScopes.push(scope);
        scopesById[scope.id] = scope;
      }
      const bookWords = Core.normalizeWordInput(bookRaw).words;
      const bookScope = {
        id: 'book:' + bi,
        kind: 'book',
        group: bookName,
        label: '整册',
        displayName: bookName,
        words: bookWords,
        levels: Core.summarizeLevels(bookWords),
        count: bookWords.length
      };
      scopesById[bookScope.id] = bookScope;
      scopeGroups.push({ name: bookName, bookScope: bookScope, unitScopes: unitScopes });
    }
    const allWords = Core.normalizeWordInput(allRaw).words;
    const allScope = {
      id: 'all',
      kind: 'all',
      group: null,
      label: '全部',
      displayName: '',
      words: allWords,
      levels: Core.summarizeLevels(allWords),
      count: allWords.length
    };
    scopesById.all = allScope;
    BankManager.highSchool = {
      id: HIGH_SCHOOL_BANK_ID,
      name: sanitizeName(HIGH_SCHOOL_DATA.name, 60) || '高中英语（人教版·新课标）',
      source: 'builtin',
      kind: 'textbook',
      serverId: null,
      words: allWords,
      count: allWords.length,
      levels: Core.summarizeLevels(allWords),
      scopeGroups: scopeGroups,
      scopeAll: allScope,
      scopesById: scopesById,
      createdAt: 0,
      updatedAt: 0
    };
    const savedScope = LS.get(HS_SCOPE_KEY);
    BankManager.scopeByBank[HIGH_SCHOOL_BANK_ID] = (savedScope && scopesById[savedScope]) ? savedScope : 'all';
  }

  if (JUNIOR_HIGH_DATA && Array.isArray(JUNIOR_HIGH_DATA.words)) {
    const juniorWords = Core.normalizeWordInput(JUNIOR_HIGH_DATA.words).words;
    BankManager.juniorHigh = {
      id: JUNIOR_HIGH_BANK_ID,
      name: sanitizeName(JUNIOR_HIGH_DATA.name, 60) || '人教版初中英语（2024新课标）基础词库',
      source: 'builtin',
      serverId: null,
      words: juniorWords,
      count: juniorWords.length,
      levels: Core.summarizeLevels(juniorWords),
      createdAt: 0,
      updatedAt: 0
    };
  }
})();

function sanitizeStoredRecord(rec) {
  if (!rec || typeof rec !== 'object') return null;
  if (typeof rec.id !== 'string' || !rec.id || rec.id === BUILTIN_BANK_ID || rec.id === HIGH_SCHOOL_BANK_ID || rec.id === JUNIOR_HIGH_BANK_ID) return null;
  if (!Array.isArray(rec.words) || !rec.words.length) return null;
  const normalized = Core.normalizeWordInput(rec.words);
  if (!normalized.words.length) return null;
  const serverId = typeof rec.serverId === 'string' && rec.serverId ? rec.serverId : null;
  return {
    id: rec.id,
    name: sanitizeName(rec.name, 60) || '未命名词库',
    source: serverId ? 'server' : 'local',
    serverId: serverId,
    words: normalized.words,
    count: normalized.words.length,
    levels: Core.summarizeLevels(normalized.words),
    createdAt: Number(rec.createdAt) || Date.now(),
    updatedAt: Number(rec.updatedAt) || Date.now()
  };
}

function descriptorForRecord(rec) {
  const desc = {
    id: rec.id,
    name: rec.name,
    source: rec.source,
    kind: rec.kind || '',
    serverId: rec.serverId || null,
    count: rec.words.length,
    levels: rec.levels || Core.summarizeLevels(rec.words),
    words: rec.words,
    createdAt: rec.createdAt || 0,
    updatedAt: rec.updatedAt || 0
  };
  if (rec.scopeGroups) {
    desc.hasScopes = true;
    desc.currentScopeId = BankManager.scopeByBank[rec.id] || 'all';
    const currentScope = rec.scopesById && rec.scopesById[desc.currentScopeId];
    desc.currentScopeLabel = currentScope ? (currentScope.kind === 'all' ? '全部' : currentScope.displayName) : '全部';
  }
  return desc;
}

function normalizeServerMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  if (typeof meta.id !== 'string' || !meta.id) return null;
  const count = Number(meta.count);
  return {
    id: meta.id,
    name: sanitizeName(meta.name, 60) || '服务器词库',
    count: Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0,
    levels: levelsToCounts(meta.levels && meta.levels.counts ? meta.levels.counts : meta.levels),
    createdAt: Number(meta.createdAt) || 0,
    updatedAt: Number(meta.updatedAt) || 0
  };
}

BankManager.initLocal = function () {
  if (this.initPromise) return this.initPromise;
  this.initPromise = (async function () {
    let records = [];
    try {
      records = await BankDB.init();
    } catch (err) {
      records = [];
    }
    this.locals = [];
    const seen = new Set();
    for (const raw of records || []) {
      const rec = sanitizeStoredRecord(raw);
      if (!rec || seen.has(rec.id)) continue;
      seen.add(rec.id);
      this.locals.push(rec);
    }
    this.locals.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    const saved = LS.get(ACTIVE_BANK_KEY);
    const savedIsBuiltin = saved === BUILTIN_BANK_ID ||
      (!!this.highSchool && saved === HIGH_SCHOOL_BANK_ID) ||
      (!!this.juniorHigh && saved === JUNIOR_HIGH_BANK_ID);
    if (savedIsBuiltin || this.locals.some(function (r) { return r.id === saved; })) {
      this.activeId = saved;
    } else {
      this.activeId = BUILTIN_BANK_ID;
    }
    this.ready = true;
    return this;
  }).bind(this)();
  return this.initPromise;
};

BankManager.getHighSchoolActiveBank = function () {
  const high = this.highSchool;
  if (!high) return null;
  const scopeId = this.scopeByBank[HIGH_SCHOOL_BANK_ID] || 'all';
  const scope = (high.scopesById && high.scopesById[scopeId]) || high.scopeAll;
  return {
    id: high.id,
    name: high.name,
    source: 'builtin',
    kind: 'textbook',
    serverId: null,
    words: scope.words,
    levels: scope.levels,
    count: scope.words.length,
    createdAt: 0,
    updatedAt: 0,
    activeScope: scope,
    scopeAll: high.scopeAll,
    scopeGroups: high.scopeGroups,
    scopesById: high.scopesById,
    totalCount: high.words.length
  };
};

BankManager.getActiveBank = function () {
  if (this.activeId === BUILTIN_BANK_ID) return this.builtin;
  if (this.activeId === HIGH_SCHOOL_BANK_ID && this.highSchool) return this.getHighSchoolActiveBank();
  if (this.activeId === JUNIOR_HIGH_BANK_ID && this.juniorHigh) return this.juniorHigh;
  const found = this.locals.find(function (r) { return r.id === this.activeId; }, this);
  if (found) return found;
  this.activeId = BUILTIN_BANK_ID;
  LS.set(ACTIVE_BANK_KEY, BUILTIN_BANK_ID);
  return this.builtin;
};

BankManager.getDisplayName = function (bank) {
  if (!bank) return '';
  if (bank.kind === 'textbook' && bank.activeScope && bank.activeScope.kind !== 'all') {
    return bank.name + ' · ' + bank.activeScope.displayName;
  }
  return bank.name;
};

BankManager.setScope = function (scopeId) {
  if (this.activeId !== HIGH_SCHOOL_BANK_ID || !this.highSchool) return false;
  if (!this.highSchool.scopesById || !this.highSchool.scopesById[scopeId]) return false;
  this.scopeByBank[HIGH_SCHOOL_BANK_ID] = scopeId;
  LS.set(HS_SCOPE_KEY, scopeId);
  return true;
};

BankManager.getDescriptors = function () {
  const list = [descriptorForRecord(this.builtin)];
  if (this.juniorHigh) list.push(descriptorForRecord(this.juniorHigh));
  if (this.highSchool) list.push(descriptorForRecord(this.highSchool));
  const localServerIds = new Set();
  for (const rec of this.locals) {
    list.push(descriptorForRecord(rec));
    if (rec.serverId) localServerIds.add(rec.serverId);
  }
  for (const meta of this.remote) {
    if (!meta || localServerIds.has(meta.id)) continue;
    list.push({
      id: 'remote:' + meta.id,
      name: meta.name,
      source: 'remote',
      serverId: meta.id,
      count: meta.count,
      levels: meta.levels,
      words: null,
      createdAt: meta.createdAt || 0,
      updatedAt: meta.updatedAt || 0
    });
  }
  return list;
};

BankManager.findDescriptor = function (id) {
  return this.getDescriptors().find(function (d) { return d.id === id; }) || null;
};

BankManager.activate = async function (id) {
  if (id === this.activeId) return this.getActiveBank();
  const desc = this.findDescriptor(id);
  if (!desc) throw new Error('找不到该词库');
  if (this.activating) throw new Error('正在切换词库，请稍候');
  this.activating = true;
  try {
    if (desc.source === 'remote') {
      if (!Api.supportsWordBanks()) throw new Error('当前未连接词库服务器，无法下载该词库');
      const bank = await Api.getBank(desc.serverId);
      if (!bank || !Array.isArray(bank.words)) throw new Error('服务器返回的词库格式不正确');
      const normalized = Core.normalizeWordInput(bank.words);
      if (!normalized.words.length) throw new Error('服务器词库为空');
      const now = Date.now();
      const record = sanitizeStoredRecord({
        id: 'srv:' + desc.serverId,
        name: bank.name || desc.name,
        source: 'server',
        serverId: desc.serverId,
        words: normalized.words,
        createdAt: bank.createdAt || now,
        updatedAt: now
      });
      if (!record) throw new Error('服务器词库无法解析');
      const persisted = await BankDB.put(record);
      if (!persisted) this.lastPersistFailed = true;
      this.locals = [record].concat(this.locals.filter(function (r) { return r.id !== record.id; }));
      this.locals.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      this.activeId = record.id;
      LS.set(ACTIVE_BANK_KEY, record.id);
      return record;
    }
    this.activeId = id;
    LS.set(ACTIVE_BANK_KEY, id);
    return this.getActiveBank();
  } finally {
    this.activating = false;
  }
};

BankManager.loadServer = async function () {
  this.serverError = '';
  if (!Api.supportsWordBanks()) {
    this.remote = [];
    this.serverLoaded = true;
    return [];
  }
  try {
    const list = await Api.listBanks();
    this.remote = list.map(normalizeServerMeta).filter(Boolean);
    this.remote.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    this.serverLoaded = true;
    return this.remote;
  } catch (err) {
    this.remote = [];
    this.serverLoaded = true;
    this.serverError = messageOf(err);
    throw err;
  }
};

BankManager.createBankFromWords = async function (options) {
  const wordsInput = options && Array.isArray(options.words) ? options.words : [];
  const normalized = Core.normalizeWordInput(wordsInput);
  if (!normalized.words.length) throw new Error('没有可导入的有效词条');
  const name = sanitizeName(options && options.name, 60) || '未命名词库';
  let serverId = null;
  let uploadError = null;
  const wantsShare = !!(options && options.share);
  if (wantsShare) {
    if (!Api.supportsWordBanks()) {
      uploadError = new Error('未连接词库服务器，已仅保存到本机');
    } else {
      try {
        const meta = await Api.uploadBank(name, normalized.words);
        if (!meta || typeof meta.id !== 'string') throw new Error('服务器返回的词库 ID 无效');
        serverId = meta.id;
      } catch (err) {
        uploadError = err;
      }
    }
  }
  const now = Date.now();
  const record = {
    id: serverId ? 'srv:' + serverId : uid('local-'),
    name: name,
    source: serverId ? 'server' : 'local',
    serverId: serverId,
    words: normalized.words,
    count: normalized.words.length,
    levels: Core.summarizeLevels(normalized.words),
    createdAt: now,
    updatedAt: now
  };
  const persisted = await BankDB.put(record);
  if (!persisted) this.lastPersistFailed = true;
  this.locals = [record].concat(this.locals.filter(function (r) {
    return r.id !== record.id && !(serverId && r.serverId === serverId);
  }));
  this.locals.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
  if (serverId) this.remote = this.remote.filter(function (m) { return m.id !== serverId; });
  this.activeId = record.id;
  LS.set(ACTIVE_BANK_KEY, record.id);
  return {
    record: record,
    shared: !!serverId,
    uploadError: uploadError,
    persisted: persisted
  };
};

BankManager.shareExistingBank = async function (id) {
  const rec = this.locals.find(function (r) { return r.id === id; });
  if (!rec) throw new Error('找不到该本机词库');
  if (rec.serverId) return rec;
  if (!Api.supportsWordBanks()) throw new Error('未连接词库服务器');
  const meta = await Api.uploadBank(rec.name, rec.words);
  if (!meta || typeof meta.id !== 'string') throw new Error('服务器返回的词库 ID 无效');
  rec.serverId = meta.id;
  rec.source = 'server';
  rec.updatedAt = Date.now();
  const persisted = await BankDB.put(rec);
  if (!persisted) this.lastPersistFailed = true;
  this.remote = this.remote.filter(function (m) { return m.id !== meta.id; });
  return rec;
};

BankManager.deleteBank = async function (desc) {
  if (!desc) throw new Error('找不到该词库');
  if (desc.source === 'builtin') throw new Error('内置词库不能删除');

  if (desc.source === 'remote') {
    await Api.deleteBank(desc.serverId);
    this.remote = this.remote.filter(function (m) { return m.id !== desc.serverId; });
    return { localRemoved: false, serverRemoved: true, persisted: true };
  }

  const rec = this.locals.find(function (r) { return r.id === desc.id; });
  if (!rec) throw new Error('找不到该词库');
  let serverRemoved = false;
  let offline = false;
  if (rec.serverId) {
    if (Api.supportsWordBanks()) {
      await Api.deleteBank(rec.serverId);
      serverRemoved = true;
      this.remote = this.remote.filter(function (m) { return m.id !== rec.serverId; });
    } else {
      offline = true;
    }
  }
  const persisted = await BankDB.remove(rec.id);
  if (!persisted) this.lastPersistFailed = true;
  this.locals = this.locals.filter(function (r) { return r.id !== rec.id; });
  if (this.activeId === rec.id) {
    this.activeId = BUILTIN_BANK_ID;
    LS.set(ACTIVE_BANK_KEY, BUILTIN_BANK_ID);
  }
  return { localRemoved: true, serverRemoved: serverRemoved, offline: offline, persisted: persisted };
};
