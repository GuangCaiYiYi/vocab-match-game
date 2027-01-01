# 词汇消消乐

单机同屏配对游戏 + 同一域名下独立运行的 Cloudflare 联机版。单机版内置基础词库 2,366 词和《高中英语·人教版新课标》7 册 36 单元词库，支持电脑/手机、10 指触控、主题强调色和本机/服务器词库；联机版支持 2–10 人各用一台设备进行房间对战。

- 单机版：<https://word.589155.xyz/>
- 联机版：<https://word.589155.xyz/online/>
- 仓库：<https://github.com/GuangCaiYiYi/vocab-match-game/>
- 联机版源码仓库：<https://github.com/GuangCaiYiYi/vocab-match-online/>
- 打开 `index.html` 即可离线玩单机版；单机版顶部的「联机对战」会直接打开联机版。
- 选「高中英语（人教版·新课标）」后，可按全部 / 整册 / 单元选择抽题范围；联机版房主也能选择同一套范围。
- 界面默认黑白浅色，右上角「主题」可切换强调色或使用自定义颜色。
- 联机版使用 Cloudflare Workers + Durable Objects + WebSocket；2–10 人、房间号加入、断线重连、房主设置和先清空题板者胜。
- 本地 `server.js` 是单机版的可选词库服务器，只提供词库接口；`/api/rooms*` 仍返回 501。联机版不需要运行 `server.js`。
- 详细玩法、部署说明、词库格式见 [使用说明.md](./使用说明.md)；本地服务器预留接口见 [联机接口协议.md](./联机接口协议.md)。
