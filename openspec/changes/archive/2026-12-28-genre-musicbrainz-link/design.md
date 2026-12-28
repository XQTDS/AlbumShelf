# 技术方案

## 1. 数据来源与解析

### 1.1 本地已有的 `mb_genre_id`

`genre` 表已有可空列 `mb_genre_id TEXT`（MusicBrainz 风格 UUID）：

- 由「同步 MusicBrainz 风格库」（`mergeGenreLibrary`）按归一化名称（`normalizeGenreKey`：trim + 折叠空白 + 忽略大小写）补写到已有行，或随新行插入；
- 导出/导入已携带该字段（导入时只补空值）；
- 专辑查询返回的 `album.genres` 仍然是 `string[]`，不改变结构（被筛选、选中态、编辑等大量逻辑依赖），改用时按名称向主进程解析。

### 1.2 解析方法

`AlbumService` 新增：

```ts
/** 按归一化名称查风格的 MusicBrainz UUID；无记录或值不是合法 UUID 时返回 null */
getGenreMusicBrainzId(genreName: string): string | null
```

实现：读取 `SELECT name, mb_genre_id FROM genre`（约 2200 行，开销可忽略），按 `normalizeGenreKey(row.name) === normalizeGenreKey(genreName)` 匹配；同组若存在多行，优先返回有值且通过 UUID 正则校验的那一行（`/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i`）。非法值视为 `null`，避免把脏数据拼进 URL。

### 1.3 IPC 与 preload

`ipc-handlers.ts`：

```ts
ipcMain.handle('genre:musicbrainzUrl', async (_event, genreName: string) => {
  try {
    const mbGenreId = albumService.getGenreMusicBrainzId(genreName)
    return {
      success: true,
      data: { url: mbGenreId ? `https://musicbrainz.org/genre/${mbGenreId}` : null }
    }
  } catch (error) {
    return { success: false, error: (error as Error).message }
  }
})
```

- `preload/index.ts`：`genreMusicbrainzUrl: (genreName: string) => ipcRenderer.invoke('genre:musicbrainzUrl', genreName)`
- `preload/index.d.ts`：`genreMusicbrainzUrl: (genreName: string) => Promise<IpcResult<{ url: string | null }>>`
- 打开链接复用既有 `window.api.openExternal(url)` → `shell:openExternal` → `shell.openExternal`（系统浏览器）。
- URL 仅由校验过的 UUID 拼接，不接受渲染层传入任意 URL。

## 2. 缺失 `mb_genre_id` 的兜底

以下情况会出现 `url === null`：

1. 用户从未执行过「同步 MusicBrainz 风格库」（本地风格来自历史补全自动建档，`mb_genre_id` 为 NULL）；
2. 同步之后数据补全新建了 MB 风格行（当前 `fillAlbumGenresIfEmpty` 只写名称，不写 UUID）；
3. 历史手工创建、且 MB 词表中不存在的风格名。

处理策略（推荐：自动同步一次再重试）：

```
点击「在 MusicBrainz 查看」
  → close 菜单
  → window.api.genreMusicbrainzUrl(genre)
      ├─ url 非空 → openExternal(url) 结束
      └─ url 为 null
           ├─ 风格库同步进行中 → 提示「风格库正在同步，请稍后重试」
           └─ 调 handleGenreLibrarySync()（复用现有进度条与防重入、完成提示）
                ├─ 同步成功/中止后重新解析
                │    ├─ url 非空 → openExternal(url)
                │    └─ 仍为 null → 提示「未能找到该风格的 MusicBrainz 词条」
                └─ 同步失败 → 已有错误提示，不打开浏览器
```

- 同步耗时：WS/2 `/genre/all` 分页 23 页、1 req/s 限流约 20–30 秒；期间既有进度条（`genreLibrarySyncProgress`）会展示进度，用户可见。
- 为让 `handleGenreLibrarySync()` 可被复用，将其返回值改为 `GenreLibrarySyncResult | null`（渲染层内部的 `showMessage` 与刷新逻辑保留），现有菜单入口忽略返回值即可。
- 同步成功后 `fetchGenreLibrary()` / `fetchFilters()` 已由原函数刷新，无需额外处理。

### 2.1 补全路径顺带写入 UUID（减少未来缺失）

MusicBrainz release-group lookup 的 genre 对象带 `id`（见归档变更 `2026-09-16-merge-duplicate-genres` 记录）。当前 `enrich-service.ts` 只取 `name`，现改为同时保留 ID：

```ts
export interface MbGenreRef {
  name: string
  mbGenreId: string | null
}
// MbMatchResult.genres: string[] → MbGenreRef[]
```

- `matchAlbum()` 返回 `genres: genres?.map((g) => ({ name: g.name, mbGenreId: g.id ?? null })).filter((g) => g.name) ?? []`；
- `processConfirmedMatch()` 同理构造 `genreRefs`；
- `AlbumService.setAlbumGenres` / `fillAlbumGenresIfEmpty` 的入参改为 `GenreInput[]`（`string | { name: string; mbGenreId?: string | null }`），保持既有调用方（手动编辑 `album:setGenres` 仍传 `string[]`）兼容：
  - 命中已有行：若本次带 `mbGenreId` 且该行 `mb_genre_id IS NULL`，执行 `UPDATE genre SET mb_genre_id = ? WHERE id = ? AND mb_genre_id IS NULL`；已有非空值不覆盖；
  - 未命中新建行：有 `mbGenreId` 时随 INSERT 写入，否则为 NULL。
- 这不影响「风格库同步只增不改不删」不变量（同步路径 `mergeGenreLibrary` 不变）。

## 3. 右键菜单 UI

### 3.1 组件

新增 `src/renderer/src/GenreContextMenu.vue`，结构与 `ArtistActionPopover.vue` 同构：

- Props：`visible: boolean`、`genre: string`、`x: number`、`y: number`
- Emits：`close`、`open-musicbrainz`
- Template：
  - `<Teleport to="body">`
  - 透明遮罩 `position: fixed; inset: 0; z-index: 999`，点击 / `contextmenu.prevent` 关闭
  - 菜单 `position: fixed; z-index: 1000`，坐标由调用方钳制；顶部显示风格名（`title` 防溢出），下方按钮 `🌐 在 MusicBrainz 查看`
- 行为：`visible` 变 true 时监听 `keydown`（Esc 关闭）与 `scroll`（捕获，滚动即关闭）；卸载时清理监听。
- 样式沿用 `ArtistActionPopover` 的变量（`--bg-panel` / `--border-color` / `--hover-bg`）与圆角阴影。

### 3.2 App.vue 接线

- `reactive` 状态：

```ts
const genreMenu = reactive({
  visible: false,
  genre: '',
  x: 0,
  y: 0
})
```

- 打开（使用鼠标坐标，钳制到视口内，菜单约 200×96）：

```ts
function openGenreMenu(genre: string, event: MouseEvent) {
  const x = Math.min(event.clientX, window.innerWidth - 210)
  const y = Math.min(event.clientY, window.innerHeight - 110)
  genreMenu.genre = genre
  genreMenu.x = Math.max(8, x)
  genreMenu.y = Math.max(8, y)
  genreMenu.visible = true
}
function closeGenreMenu() { genreMenu.visible = false }
```

- 绑定位置（两处查看态风格标签）：
  - 专辑列表表格 `col-genre` 的 `.genre-tag`（`App.vue` 约 277–283 行）
  - 详情面板风格区查看态的 `.genre-tag`（约 476–483 行）
  - 统一加 `@contextmenu.prevent.stop="openGenreMenu(genre, $event)"`
  - 左键 `@click.stop="toggleGenre(genre)"` 保持不变
- 跳转处理：

```ts
async function handleGenreMenuOpenMusicBrainz() {
  const genre = genreMenu.genre
  closeGenreMenu()
  try {
    const result = await window.api.genreMusicbrainzUrl(genre)
    if (!result.success) { showMessage(`解析风格链接失败：${result.error}`, 'error'); return }
    if (result.data?.url) { window.api.openExternal(result.data.url); return }
    // 缺失 UUID：自动同步风格库后重试（见第 2 节）
    await handleGenreLibrarySync()
    const retry = await window.api.genreMusicbrainzUrl(genre)
    if (retry.success && retry.data?.url) {
      window.api.openExternal(retry.data.url)
    } else {
      showMessage(`未能找到风格「${genre}」的 MusicBrainz 词条`, 'error')
    }
  } catch (error) {
    showMessage(`打开 MusicBrainz 失败：${error instanceof Error ? error.message : '未知错误'}`, 'error')
  }
}
```

- 模板挂载 `<GenreContextMenu :visible="genreMenu.visible" :genre="genreMenu.genre" :x="genreMenu.x" :y="genreMenu.y" @close="closeGenreMenu" @open-musicbrainz="handleGenreMenuOpenMusicBrainz" />`（与 `ArtistActionPopover` 并列）。
- Esc 冲突：`handleDetailKeydown` 的屏蔽列表加入 `genreMenu.visible`，避免关闭右键菜单的同时把详情面板关掉（菜单组件自身处理 Esc 关闭）。

## 4. 边界与规则

| 场景 | 规则 |
|---|---|
| 左键点击风格标签 | 行为不变：切换风格筛选 |
| 右键点击风格标签 | 阻止浏览器默认菜单与事件冒泡，在鼠标位置弹出菜单 |
| 右键菜单打开时按 Esc | 仅关闭菜单，不关闭详情面板 |
| 右键菜单打开时点击别处 / 滚动列表 | 关闭菜单 |
| 快速连续右键不同标签 | 复用同一状态，坐标与风格名更新 |
| 风格名在 `genre` 表按归一化键命中且 `mb_genre_id` 合法 | 直接打开 `https://musicbrainz.org/genre/<uuid>` |
| `mb_genre_id` 缺失 | 复用风格库同步补齐后重试一次；同步中则提示稍后重试 |
| 同步后仍无该风格或同步失败 | 错误提示，不打开浏览器 |
| 风格库同步结束后列表/候选 | 由既有同步逻辑刷新（`fetchGenreLibrary` / `fetchFilters`） |
| 详情面板编辑态标签 | 不绑定右键菜单（第一期仅查看态） |
| 风格统计弹窗 / 已选筛选栏 / 编辑候选 | 不在本期范围，后续可复用同一组件与 IPC |

## 5. 受影响 Spec

- **新增** `openspec/specs/genre-musicbrainz-link/spec.md`：右键菜单、跳转解析、缺失兜底、IPC。
- 修改 `openspec/specs/local-storage/spec.md`：`mb_genre_id` 语义补充「同时用于构建 MusicBrainz 风格页链接」。
- 修改 `openspec/specs/data-enrichment/spec.md`：补全写入风格时携带 MB genre UUID（新建档写入，已有行只补空值）。
- README：功能列表「个性化」或「外部站点链接」附近补充风格标签右键跳转说明。

## 6. 验证（用户手动 `npm run dev`）

1. 右键专辑列表某张专辑的 `electroclash`（或任一有 `mb_genre_id` 的风格）标签 → 光标位置出现菜单；点击「在 MusicBrainz 查看」→ 系统浏览器打开 `https://musicbrainz.org/genre/<对应 UUID>`，页面即该风格释义页。
2. 详情面板风格标签同样可右键跳转；左键点击筛选行为与之前一致。
3. 右键菜单靠窗口右下边缘时不会超出视口；按 Esc 只关菜单不关详情；点空白处/滚动关闭。
4. 找一个 `mb_genre_id` 为 NULL 的历史风格（或清空某行 `mb_genre_id` 后重启测试）→ 右键跳转触发风格库同步进度条，完成后打开对应页面。
5. 断网时点击缺失 UUID 的跳转 → 同步中止并报错，不打开浏览器，已写入部分保留。
6. 新补全一张专辑后检查其新建风格行的 `mb_genre_id` 是否已写入（无需再手动同步）。
