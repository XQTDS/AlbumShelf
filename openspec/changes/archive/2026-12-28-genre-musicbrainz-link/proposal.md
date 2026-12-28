# 风格标签右键跳转 MusicBrainz（genre-musicbrainz-link）

## Why

浏览专辑时经常看到不熟悉的风格标签（如 `electroclash`），想快速了解它是什么风格。MusicBrainz 为官方受控风格词表的每个风格维护了独立的释义页面 `https://musicbrainz.org/genre/<mb_genre_id>`（例如 `electroclash` → `https://musicbrainz.org/genre/cae57e98-c939-4b0e-ae49-8e0cb1bdc91d`）。

所需的 UUID 其实已经在本地：`genre.mb_genre_id` 列在「同步 MusicBrainz 风格库」时按归一化名称回填，导出/导入也会保留。因此本需求不需要新增数据结构或网络接口，核心只是**给风格标签增加右键入口 + 一个按名称查 UUID 的 IPC + 用系统浏览器打开链接**。

## What Changes

- 新增 `GenreContextMenu.vue` 右键菜单组件（Teleport + 遮罩 + 固定定位，交互模式与既有 `ArtistActionPopover.vue` 一致），菜单项「在 MusicBrainz 查看」。
- 专辑列表「风格」列与详情面板「风格」区域的风格标签绑定 `@contextmenu.prevent.stop`，弹出右键菜单；左键点击筛选行为不变。
- 新增 `AlbumService.getGenreMusicBrainzId(genreName)`：按 `normalizeGenreKey` 匹配 `genre` 表，返回校验过的 `mb_genre_id`（无效/缺失返回 `null`）。
- 新增 IPC `genre:musicbrainzUrl(genreName)`，返回 `https://musicbrainz.org/genre/<uuid>` 或 `null`；preload 增加对应 API。
- 缺失 `mb_genre_id` 时的兜底：自动复用现有风格库同步（`genre:librarySyncStart`，有进度条）补全后重试一次；仍失败则提示，不打开浏览器。
- 数据补全写入风格时顺带写入 MB genre `id`（MB lookup 的 genre 对象带 `id`）：新建行直接写入；已有行仅在 `mb_genre_id IS NULL` 时补写，维持「只补空值」不变量，减少未来缺失。
- 新增 `openspec/specs/genre-musicbrainz-link/spec.md`；更新 `local-storage`（`mb_genre_id` 语义补充「用于构建风格链接」）与 `data-enrichment`（补全写入风格时携带 MB genre id）spec；同步 README。

## Capabilities

### New Capabilities

- `genre-musicbrainz-link`：风格标签右键菜单、MusicBrainz 风格页 URL 解析与跳转、缺失 UUID 的兜底流程。

### Modified Capabilities

- `local-storage`：`mb_genre_id` 从「仅来源标记」扩展为「来源标记 + 构建 MusicBrainz 风格页链接的键」。
- `data-enrichment`：补全写入风格标签时携带 MB genre UUID（新建档写入 / 已有行只补空值）。

## Non-goals

- 不在应用内抓取或展示 MusicBrainz 风格释义正文，只做系统浏览器跳转。
- 不改数据库表结构、迁移与导出格式（`mb_genre_id` 列与导出字段已存在）。
- 不改左键点击风格标签的筛选行为。
- 第一期不覆盖风格编辑态标签、风格编辑候选、风格统计弹窗条目与已选筛选栏 tag（这些位置若后续需要可复用同一组件与 IPC）。
- 不引入 Electron 原生 `Menu.popup` 或新依赖；右键菜单沿用现有 HTML 浮层模式。
- 不做菜单中的「复制风格名」「按此风格筛选」等额外项（左键已可筛选）。

## Impact

- **主进程**：`album-service.ts`（新增 `getGenreMusicBrainzId`、`setAlbumGenres`/`fillAlbumGenresIfEmpty` 支持携带 `mbGenreId`）、`ipc-handlers.ts`（新增 `genre:musicbrainzUrl`）、`enrich/enrich-service.ts`（`MbMatchResult.genres` 携带 ID 并传给写入方法）。
- **preload**：`index.ts` / `index.d.ts` 新增 `genreMusicbrainzUrl()`。
- **渲染层**：新增 `GenreContextMenu.vue`；`App.vue` 新增菜单状态、打开/关闭/跳转处理、两个风格标签位置的 `contextmenu` 绑定、Esc 屏蔽列表补充。
- **文档**：新增 `openspec/specs/genre-musicbrainz-link/spec.md`；更新 `local-storage` / `data-enrichment` spec 与 `README.md`。
