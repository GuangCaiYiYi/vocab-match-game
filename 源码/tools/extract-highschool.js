#!/usr/bin/env node
/*
 * 把上传的《高中英语单词表_人教版_新课标》CSV 转成 data/highschool.json。
 * 只用于构建；游戏运行不需要此脚本或原始 CSV。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../src/core.js');

const SOURCE = '/storage/emulated/0/网页/高中英语单词表_人教版_新课标';
const OUT = path.join(__dirname, '../data/highschool.json');

function readCsvRows(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  return Core._internal.parseDelimitedRows(text, ',');
}

const indexRows = readCsvRows(path.join(SOURCE, '00_目录索引.csv'));
const header = indexRows[0].map((c) => c.replace(/^\uFEFF/, '').trim());
if (header[0] !== '册次' || header[1] !== '单元' || header[2] !== '文件名') {
  throw new Error('目录索引表头不符合预期：' + header.join(','));
}

const books = new Map();
let listed = 0;
for (const row of indexRows.slice(1)) {
  if (!row.some((c) => String(c).trim() !== '')) continue;
  const bookName = String(row[0]).trim();
  const unitName = String(row[1]).trim();
  const fileName = String(row[2]).trim();
  const expected = Number(row[3]);
  if (!bookName || !unitName || !fileName) continue;
  if (!books.has(bookName)) books.set(bookName, []);
  books.get(bookName).push({ unitName, fileName, expected });
  listed++;
}

const outBooks = [];
let total = 0;
let ipaCount = 0;
let unitCount = 0;
for (const [bookName, units] of books) {
  const bookOut = { name: bookName, units: [] };
  for (const unit of units) {
    const file = path.join(SOURCE, bookName, unit.fileName);
    const parsed = Core.parseWordFile(fs.readFileSync(file), unit.fileName);
    if (Number.isFinite(unit.expected) && parsed.words.length !== unit.expected) {
      throw new Error(bookName + '/' + unit.fileName + ' 词条数不符合索引：' + parsed.words.length + ' != ' + unit.expected);
    }
    bookOut.units.push({ name: unit.unitName, file: unit.fileName, words: parsed.words });
    total += parsed.words.length;
    unitCount++;
    ipaCount += parsed.words.filter((w) => w.ipa).length;
  }
  outBooks.push(bookOut);
}

const payload = {
  id: 'hsen',
  name: '高中英语（人教版·新课标）',
  source: '高中英语单词表_人教版_新课标',
  books: outBooks
};
fs.writeFileSync(OUT, JSON.stringify(payload), 'utf8');
console.log(JSON.stringify({
  out: OUT,
  bytes: fs.statSync(OUT).size,
  books: outBooks.length,
  units: unitCount,
  listed,
  total,
  ipa: ipaCount
}, null, 2));
