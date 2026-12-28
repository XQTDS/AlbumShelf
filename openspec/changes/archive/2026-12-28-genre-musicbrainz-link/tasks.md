# Tasks

## 1. 数据层

- [x] 1.1 `album-service.ts`：新增 `getGenreMusicBrainzId(genreName)`（按 `normalizeGenreKey` 匹配 `genre` 表 + UUID 正则校验）。
- [x] 1.2 `album-service.ts`：`setAlbumGenres` / `fillAlbumGenresIfEmpty` 支持携带 `mbGenreId`（新增 `GenreInput` 类型：`string | { name: string; mbGenreId?: string | null }`）；新建行写入、已有行仅 `mb_genre_id IS NULL` 时补写。
- [x] 1.3 `enrich/enrich-service.ts`：`MbMatchResult.genres` 改为携带 `{ name, mbGenreId }`；`matchAlbum` 与 `processConfirmedMatch` 两处传入 MB genre `id`。

## 2. IPC / preload

- [x] 2.1 `ipc-handlers.ts`：新增 `genre:musicbrainzUrl` handler，返回 `{ success, data: { url } }`（无 UUID 为 `null`）。
- [x] 2.2 `preload/index.ts`：新增 `genreMusicbrainzUrl(genreName)`。
- [x] 2.3 `preload/index.d.ts`：补全 `genreMusicbrainzUrl` 类型。

## 3. 渲染层

- [x] 3.1 新增 `GenreContextMenu.vue`（Teleport + 透明遮罩 + 固定定位 + 风格名头 + 「在 MusicBrainz 查看」；Esc/滚动/点击外部关闭）。
- [x] 3.2 `App.vue`：import 组件、`genreMenu` 状态、`openGenreMenu` / `closeGenreMenu` / `handleGenreMenuOpenMusicBrainz`（含缺失 UUID 时复用 `handleGenreLibrarySync` 重试）。
- [x] 3.3 `App.vue`：`handleGenreLibrarySync` 返回结果以便复用；现有菜单触发不受影响。
- [x] 3.4 `App.vue`：专辑列表风格标签与详情面板查看态风格标签绑定 `@contextmenu.prevent.stop`；模板挂载 `GenreContextMenu`。
- [x] 3.5 `App.vue`：`handleDetailKeydown` 的 Esc 屏蔽列表加入 `genreMenu.visible`。

## 4. 文档与收尾

- [x] 4.1 新增 `openspec/specs/genre-musicbrainz-link/spec.md`。
- [x] 4.2 更新 `openspec/specs/local-storage/spec.md`（`mb_genre_id` 语义）与 `openspec/specs/data-enrichment/spec.md`（补全写入携带 UUID）。
- [x] 4.3 更新 `README.md` 功能说明。
- [x] 4.4 用户手动 `npm run dev` 验证（见 design.md 第 6 节）通过后归档 change 到 `openspec/changes/archive/`。
