#!/usr/bin/env python3
"""把 src/ 与内嵌数据打包成单文件「词汇消消乐」index.html。"""
from __future__ import annotations

import base64
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"
DATA = ROOT / "data"
OUT = ROOT / "index.html"


def read(name: str) -> str:
    return (SRC / name).read_text(encoding="utf-8")


def inline_json(obj) -> str:
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    # 防止内嵌到 <script> 时被提前闭合，也避免 U+2028/U+2029 的兼容问题
    return (
        text.replace("&", "\\u0026")
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def favicon() -> str:
    svg = (
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>"
        "<rect width='64' height='64' rx='16' fill='#111111'/>"
        "<text x='32' y='44' font-size='34' text-anchor='middle' fill='#ffffff' "
        "font-family='Microsoft YaHei,PingFang SC,SimSun,sans-serif'>词</text>"
        "</svg>"
    ).encode("utf-8")
    return "data:image/svg+xml;base64," + base64.b64encode(svg).decode("ascii")


def main() -> int:
    out_path = OUT
    if "--out" in sys.argv:
        index = sys.argv.index("--out")
        if index + 1 >= len(sys.argv):
            raise SystemExit("--out 需要一个输出路径")
        out_path = pathlib.Path(sys.argv[index + 1]).resolve()
    words = json.loads((DATA / "words.json").read_text(encoding="utf-8"))
    high_school = json.loads((DATA / "highschool.json").read_text(encoding="utf-8"))
    junior_high = json.loads((DATA / "juniorhigh.json").read_text(encoding="utf-8"))
    css = read("styles.css")
    body = read("body.html")
    core = read("core.js")
    app_files = [
        "app-util.js",
        "app-banks.js",
        "app-game.js",
        "app-ui-banks.js",
        "app-ui-main.js",
    ]
    app = "\n".join(read(name) for name in app_files)

    html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no,viewport-fit=cover">
<meta name="description" content="词汇消消乐：英文单词与中文释义配对的同屏小游戏。">
<meta name="theme-color" content="#f6f6f4">
<meta name="color-scheme" content="light">
<title>词汇消消乐</title>
<link rel="icon" href="{favicon}">
<style>
{css}
</style>
</head>
<body>
{body}
<script>
window.VOCAB_WORDS = {words};
window.VOCAB_HIGH_SCHOOL = {high_school};
window.VOCAB_JUNIOR_HIGH = {junior_high};
</script>
<script>
{core}
</script>
<script>
(function () {{
'use strict';
{app}
}})();
</script>
</body>
</html>
""".format(
        favicon=favicon(),
        css=css,
        body=body,
        words=inline_json(words),
        high_school=inline_json(high_school),
        junior_high=inline_json(junior_high),
        core=core,
        app=app,
    )
    for label, text in (("app", app), ("core", core), ("body", body), ("css", css)):
        if "</script" in text.lower():
            # 内嵌数据已转义；这些源文件里出现会提前闭合页面脚本
            raise SystemExit("unexpected </script sequence in " + label)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    high_units = sum(len(b.get("units", [])) for b in high_school.get("books", []))
    high_words = sum(len(u.get("words", [])) for b in high_school.get("books", []) for u in b.get("units", []))
    junior_words = len(junior_high.get("words", []))
    print(
        f"built {out_path} ({out_path.stat().st_size} bytes, "
        f"{len(words)} base words, {len(high_school.get('books', []))} high-school books / "
        f"{high_units} units / {high_words} rows, {junior_words} junior-high words)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
