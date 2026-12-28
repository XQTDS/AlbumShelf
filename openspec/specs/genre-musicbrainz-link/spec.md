## Requirements

### Requirement: 风格标签右键菜单

系统 SHALL 在专辑列表「风格」列与详情面板「风格」区（查看态）的每个风格标签上提供右键菜单入口。右键 SHALL 阻止浏览器默认菜单与事件冒泡，且 SHALL NOT 改变左键点击的筛选行为。

#### Scenario: 右键风格标签弹出菜单

- **WHEN** 用户在专辑列表或详情面板查看态中右键点击一个风格标签
- **THEN** 系统 SHALL 在鼠标位置弹出右键菜单（钳制在视口内，不超出右/下边缘），显示风格名与菜单项「在 MusicBrainz 查看」

#### Scenario: 左键行为不变

- **WHEN** 用户左键点击风格标签
- **THEN** 系统 SHALL 保持原有切换该风格筛选的行为

#### Scenario: 关闭右键菜单

- **WHEN** 右键菜单打开时用户按下 Esc、点击菜单外部或滚动页面/列表
- **THEN** 右键菜单 SHALL 关闭
- **AND** 按 Esc 关闭右键菜单时 SHALL NOT 同时关闭详情面板

#### Scenario: 右键菜单打开时再次右键

- **WHEN** 右键菜单打开时用户在菜单外再次右键
- **THEN** 当前右键菜单 SHALL 关闭

### Requirement: 跳转 MusicBrainz 风格释义页

系统 SHALL 根据风格名解析本地 `genre.mb_genre_id`（MusicBrainz 风格 UUID），并通过系统浏览器打开 `https://musicbrainz.org/genre/<mb_genre_id>`。系统 SHALL NOT 在应用内加载或抓取释义页面内容。

#### Scenario: 已关联 MB 风格 UUID

- **WHEN** 用户点击右键菜单项「在 MusicBrainz 查看」，且该风格（按归一化键匹配）持有合法的 `mb_genre_id`
- **THEN** 系统 SHALL 通过系统浏览器打开 `https://musicbrainz.org/genre/<mb_genre_id>`

#### Scenario: 缺失 UUID 时同步风格库后重试

- **WHEN** 该风格的 `mb_genre_id` 为 NULL，或值不是合法 UUID
- **THEN** 渲染层 SHALL 复用「同步 MusicBrainz 风格库」流程（显示既有进度条）补齐后重新解析一次
- **AND** 重新解析得到链接时 SHALL 打开系统浏览器

#### Scenario: 同步失败或仍无对应词条

- **WHEN** 风格库同步中止/失败，或同步完成后该风格仍无合法 UUID
- **THEN** 系统 SHALL 提示未能找到该风格的 MusicBrainz 词条，且 SHALL NOT 打开浏览器

#### Scenario: 风格库同步进行中

- **WHEN** 缺失 UUID 的跳转触发时，风格库同步已在进行中
- **THEN** 系统 SHALL 提示稍后重试，且 SHALL NOT 重复触发同步

### Requirement: 风格链接解析接口

系统 SHALL 提供 IPC `genre:musicbrainzUrl(genreName)`，返回 `{ success: true, data: { url: string | null } }`；preload SHALL 暴露 `window.api.genreMusicbrainzUrl(genreName)`。名称匹配 SHALL 按归一化键（去首尾空白 + 折叠连续空白 + 忽略大小写）比较。

#### Scenario: 解析成功

- **WHEN** 渲染层以已关联 MB 的风格名调用 `genre:musicbrainzUrl`
- **THEN** 返回的 `data.url` SHALL 为 `https://musicbrainz.org/genre/<mb_genre_id>`

#### Scenario: 未关联或 UUID 非法

- **WHEN** 无匹配的风格行，或匹配行的 `mb_genre_id` 为空/不符合 UUID 格式
- **THEN** 返回的 `data.url` SHALL 为 `null`

#### Scenario: 归一化匹配与多行容错

- **WHEN** 风格名与库中某行仅大小写或空白不同，或同组存在多行
- **THEN** 系统 SHALL 命中该行并优先返回可通过 UUID 校验的 `mb_genre_id`
