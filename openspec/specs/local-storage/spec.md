## Requirements

### Requirement: SQLite 数据库初始化

系统 SHALL 在首次启动时自动创建 SQLite 数据库文件，并初始化所有表结构。

#### Scenario: 首次启动

- **WHEN** 应用首次启动且数据库文件不存在
- **THEN** 系统 SHALL 在用户应用数据目录下创建 SQLite 数据库文件，并执行建表语句创建 Album、Artist、Track、Genre、album_genre、followed_artist、artist_update 表

#### Scenario: 后续启动

- **WHEN** 应用启动且数据库文件已存在
- **THEN** 系统 SHALL 直接连接已有数据库，不重复建表

### Requirement: Album 表结构

系统 SHALL 维护 Album 表，存储专辑的核心信息。

#### Scenario: Album 表字段

- **WHEN** Album 表被创建
- **THEN** 表 SHALL 包含以下字段：id（主键，自增）、netease_album_id（网易云加密专辑ID，唯一）、netease_original_id（网易云原始专辑ID，可空）、musicbrainz_id（MusicBrainz Release Group ID，可空）、title（专辑名）、artist（艺术家名，派生展示文本，多艺术家以 ' / ' 连接）、artists（结构化艺术家 JSON [{name, originalId, id}]，真源，可空；NULL = 未回填）、cover_url（封面URL，可空）、release_date（发行日期，可空）、mb_rating（MusicBrainz 评分，可空）、mb_rating_count（评分人数，可空）、user_rating（用户个人评分，REAL 类型，可空，范围 0.5~5.0 步长 0.5）、physical_media（实体介质标记，TEXT 类型，可空，逗号分隔的 vinyl/cd/cassette 枚举组合）、external_links（外部站点链接 JSON，可空）、primary_artist_mbid（主艺人 MBID，历史/迁移字段，可空；查询与展示不使用）、primary_artist_id（主艺人网易云明文 ID，地区 JOIN artist.netease_artist_id，可空）、region_checked_at（专辑级地区最近一次解析尝试时间，可空）、track_count（曲目数，可空）、synced_at（同步时间）、enriched_at（补全时间，可空）、created_at（创建时间）

#### Scenario: user_rating 字段迁移

- **WHEN** 应用启动且 album 表尚无 user_rating 列
- **THEN** 系统 SHALL 通过 ALTER TABLE 添加 `user_rating REAL` 列，默认值为 NULL

#### Scenario: physical_media 字段迁移

- **WHEN** 应用启动且 album 表尚无 physical_media 列
- **THEN** 系统 SHALL 通过 ALTER TABLE 添加 `physical_media TEXT` 列，默认值为 NULL

#### Scenario: artists 字段迁移

- **WHEN** 应用启动且 album 表尚无 artists 列
- **THEN** 系统 SHALL 通过 ALTER TABLE 添加 `artists TEXT` 列（JSON 数组 `[{name, originalId, id}]`），默认值为 NULL（NULL = 未回填）
- **AND** artist 文本列 SHALL 保留为其派生展示文本（多艺术家以 ' / ' 连接），继续服务于搜索与补全

#### Scenario: artist_ids 冗余列移除

- **WHEN** 应用启动且 album 表仍存在 artist_ids 列（历史开发版遗留，从未随版本发布）
- **THEN** 系统 SHALL 尝试 ALTER TABLE DROP COLUMN artist_ids
- **AND** 删除失败时 SHALL 仅记录警告并继续启动（列保留无害）

#### Scenario: external_links 字段迁移

- **WHEN** 应用启动且 album 表尚无 external_links 列
- **THEN** 系统 SHALL 通过 ALTER TABLE 添加 `external_links TEXT` 列，默认值为 NULL

#### Scenario: external_links 的 NULL 与空对象语义

- **WHEN** 专辑的 external_links 为 NULL
- **THEN** 表示**未回填**，详情面板打开时 SHALL 触发惰性查询
- **WHEN** 专辑的 external_links 为 `'{}'`
- **THEN** 表示**已查询过但无任何链接**，SHALL NOT 再次查询
- **AND** 两者 SHALL 严格区分——否则「确实没有链接」的专辑每次打开面板都会重查一遍

#### Scenario: external_links 的导出导入

- **WHEN** 用户导出数据
- **THEN** 导出 JSON SHALL 包含 album 的 external_links 字段（`SELECT *` 全列导出，无需额外处理）
- **WHEN** 导入数据
- **THEN** 系统 SHALL 在 album 的 UPDATE 与 INSERT 列清单中包含 external_links，SHALL NOT 因遗漏该列而静默丢弃
- **AND** 导入旧版导出（album 元素无 external_links 字段）时 SHALL 按 NULL 处理，即视为未回填，由惰性查询补齐

#### Scenario: primary_artist_mbid 字段迁移

- **WHEN** 应用启动且 album 表尚无 primary_artist_mbid 列
- **THEN** 系统 SHALL 通过 ALTER TABLE 添加 `primary_artist_mbid TEXT` 列，默认值为 NULL
- **AND** 该列 SHALL 以 `REFERENCES artist(musicbrainz_artist_id)` 声明逻辑外键（不影响既有行）
- **AND** 系统 SHALL 建立 `idx_album_primary_artist_mbid` 索引
- **AND** 该列 SHALL 仅作为历史/迁移数据保留：查询与地区展示不再使用；启动迁移会读取它以选择各网易云艺人的主 MBID，导入与补全时只写入目标库中有效的 MBID 以维持旧外键与旧版备份的地区关联

#### Scenario: primary_artist_id 字段迁移

- **WHEN** 应用启动且 album 表尚无 primary_artist_id 列
- **THEN** 系统 SHALL 通过 ALTER TABLE 添加 `primary_artist_id INTEGER` 列，默认值为 NULL
- **AND** 系统 SHALL 建立 `idx_album_primary_artist_id` 索引
- **AND** 启动迁移 SHALL 按 `album.artists[0].originalId` 回填该列

#### Scenario: region_checked_at 字段迁移

- **WHEN** 应用启动且 album 表尚无 region_checked_at 列
- **THEN** 系统 SHALL 通过 ALTER TABLE 添加 `region_checked_at TEXT` 列，默认值为 NULL
- **AND** NULL SHALL 表示该专辑尚未记录地区解析时间；写入后表示最近一次地区解析尝试的时间

#### Scenario: 地区字段不冗余存储

- **WHEN** 专辑表被创建或迁移
- **THEN** album 表 SHALL NOT 包含 region / country / area 等地区值列
- **AND** 专辑地区 SHALL 始终通过 `primary_artist_id JOIN artist.netease_artist_id` 得到

### Requirement: Track 表结构

系统 SHALL 维护 Track 表，存储曲目信息并关联到专辑。

#### Scenario: Track 表字段

- **WHEN** Track 表被创建
- **THEN** 表 SHALL 包含以下字段：id（主键，自增）、album_id（外键关联 Album.id）、netease_id（网易云曲目ID，可空）、title（曲目名）、artist（艺术家名，可空）、track_number（曲目编号）、disc_number（碟片编号，默认1）、duration_ms（时长毫秒，可空）、created_at（创建时间）

### Requirement: Genre 表与多对多关联

系统 SHALL 维护 Genre 表和 album_genre 关联表，实现专辑与风格标签的多对多关系。

#### Scenario: Genre 表字段

- **WHEN** Genre 表被创建
- **THEN** 表 SHALL 包含以下字段：id（主键，自增）、name（风格名称，唯一）、mb_genre_id（MusicBrainz 风格 UUID，可空）

#### Scenario: mb_genre_id 字段迁移

- **WHEN** 应用启动且 genre 表尚无 mb_genre_id 列
- **THEN** 系统 SHALL 通过 ALTER TABLE 添加 `mb_genre_id TEXT` 列，默认值为 NULL

#### Scenario: mb_genre_id 语义

- **WHEN** 某风格行的 mb_genre_id 为 NULL
- **THEN** 表示该风格尚未关联 MusicBrainz 词表 UUID（历史手动标签、补全流程自动建档或补全后尚未同步）
- **AND** 该列不参与专辑↔风格映射；用于来源标记与构建 MusicBrainz 风格释义页链接（见 `genre-musicbrainz-link` spec）
- **AND** 写入路径（风格库同步、补全流程、手动编辑）只补写空值，SHALL NOT 覆盖已有非空值，也不改 name 与 id

#### Scenario: 启动期合并重复风格行

- **WHEN** 应用启动执行迁移
- **THEN** 系统 SHALL 按归一化键（去首尾空白 + 折叠连续空白 + 忽略大小写，见 `genre-name.ts`）对 genre 表分组，同组多行时合并为一行：胜者优先「持有 mb_genre_id」的行，并列取最小 id
- **AND** 合并 SHALL 单事务完成：败者的专辑关联先改指胜者（`INSERT OR IGNORE`，不丢失任何专辑↔风格映射）再删败者行；无重复时 SHALL 不产生任何写入（幂等，重复启动结果一致）

#### Scenario: album_genre 关联

- **WHEN** album_genre 关联表被创建
- **THEN** 表 SHALL 包含 album_id（外键关联 Album.id）和 genre_id（外键关联 Genre.id），联合唯一约束

#### Scenario: 风格的导出导入

- **WHEN** 用户导出数据
- **THEN** 导出 JSON SHALL 包含 genres 数组，每条含 name 与 mb_genre_id
- **WHEN** 导入数据
- **THEN** 系统 SHALL 按 name upsert 风格记录，已存在时 SHALL 仅用导入值补写空着的 mb_genre_id（`COALESCE` 语义），SHALL NOT 修改已存在的 name 与 id，以免破坏库中既有的 album_genre 映射
- **WHEN** 导入旧版导出（genres 元素无 mb_genre_id 字段）
- **THEN** 系统 SHALL 按 NULL 处理，导入 SHALL 正常完成

### Requirement: artist 表结构

系统 SHALL 维护 `artist` 表，以网易云艺人 ID（`netease_artist_id`）为业务唯一键，并存储 MusicBrainz 来源地区。该表是专辑地区的唯一数据来源，专辑行 SHALL NOT 冗余存储地区值。

#### Scenario: artist 表字段

- **WHEN** artist 表被创建
- **THEN** 表 SHALL 包含以下字段：id（主键，自增）、netease_artist_id（网易云明文艺人 ID，业务唯一键，可空以兼容历史行）、netease_encrypted_id（网易云加密艺人 ID，可空）、musicbrainz_artist_id（MusicBrainz Artist MBID，地区来源属性，可空且唯一）、name（网易云展示名，非空）、sort_name（MB 排序名，可空）、country（MB 原始 country 或手动地区 ISO 代码，可空）、area（MB area 名称，可空）、region（归一化地区键，可空）、region_source（地区来源：NULL = 自动/MB；`'manual'` = 用户手动设置或清除，可空）、region_fetched_at（地区首次解析时间，已有值保留，可空）、created_at（创建时间）、updated_at（更新时间，可空）
- **AND** 表 SHALL 建立 `idx_artist_region(region)` 索引与 `idx_artist_netease_id(netease_artist_id)` 唯一索引

#### Scenario: 旧表结构迁移

- **WHEN** 应用启动且 artist 表的 `musicbrainz_artist_id` 仍为 NOT NULL
- **THEN** 系统 SHALL 在 `foreign_keys=OFF` 下重建该表，保留所有行与 id，仅把 MBID 约束放宽为可空（仍保持 UNIQUE）
- **AND** 专辑的 `primary_artist_mbid` 旧外键 SHALL 继续指向重建后的表

#### Scenario: region_source 字段迁移

- **WHEN** 应用启动且 artist 表缺少 `region_source` 列
- **THEN** 系统 SHALL 通过守卫式 ALTER 添加 `region_source TEXT`，默认 NULL
- **AND** NULL SHALL 表示自动/MusicBrainz 来源；`'manual'` SHALL 表示用户手动设置或清除

#### Scenario: artist 表创建时机

- **WHEN** 应用启动初始化数据库
- **THEN** 系统 SHALL 在 album 表的地区字段迁移之前创建/重建 artist 表（保证外键目标存在）

#### Scenario: 网易云艺人身份迁移

- **WHEN** 应用启动执行数据迁移
- **THEN** 系统 SHALL 按 `album.artists[0].originalId` 分组，为每个网易云艺人确保一行
- **AND** SHALL 优先复用尚无网易云 ID 的历史 MBID 行
- **AND** SHALL 回填所有有结构化主艺人 ID 的专辑的 `primary_artist_id`
- **AND** 迁移 SHALL 幂等，重复启动不重复写入

#### Scenario: 地区的导出导入

- **WHEN** 用户导出数据
- **THEN** 导出 JSON SHALL 为 version 5 格式，包含 `artists` 数组（artist 表完整字段，含 `netease_artist_id` / `netease_encrypted_id` / `musicbrainz_artist_id` / 地区字段 / `region_source`）
- **WHEN** 导入数据
- **THEN** artist 行有 `netease_artist_id` 时 SHALL 按网易云 ID upsert；没有时 SHALL 按 `musicbrainz_artist_id` upsert
- **AND** 目标行 `region_source = 'manual'` 时 SHALL 保留目标地区值；入站 `region_source = 'manual'` 可填充目标自动/空行
- **AND** 再导入 album，并在 album 的 UPDATE / INSERT 列清单中包含 `primary_artist_id`、`primary_artist_mbid` 与 `region_checked_at`
- **AND** 导入完成后 SHALL 执行一次网易云艺人身份迁移
- **WHEN** 导入 version 1–4 旧版导出（无 artists 字段或无 region_source 字段）
- **THEN** 系统 SHALL 按空数组处理缺失的 artists；artist 的 `region_source` 缺失时按 NULL（自动来源）处理
- **AND** 对已存在专辑，UPDATE SHALL 用 COALESCE 保留库中已有的地区列与结构化 `artists`（旧版文件不含这些列，不应抹掉已有数据）
- **AND** 对新专辑，缺失列 SHALL 按 NULL 落库，导入正常完成

### Requirement: followed_artist 表结构

系统 SHALL 维护 followed_artist 表，存储用户关注的艺术家（关注粒度 = 拆分后的单个艺术家名）。

#### Scenario: followed_artist 表字段

- **WHEN** followed_artist 表被创建
- **THEN** 表 SHALL 包含以下字段：id（主键，自增）、name（艺术家名，唯一）、original_id（网易云明文艺术家 ID，可空）、encrypted_id（网易云加密艺术家 ID，可空）、followed_at（关注时间，默认 UTC 当前时间）

#### Scenario: last_checked_at 字段迁移

- **WHEN** 应用启动且 followed_artist 表缺少 last_checked_at 列
- **THEN** 系统 SHALL 通过守卫式 ALTER 添加该列（TEXT，可空），NULL 表示该艺术家从未执行过新专辑检查

#### Scenario: 导出导入包含关注数据

- **WHEN** 用户导出数据
- **THEN** 导出 JSON SHALL 为 version 5 格式，包含 followedArtists 数组（完整字段）
- **WHEN** 导入 v2 数据
- **THEN** 系统 SHALL 按 name 去重 upsert 关注记录，已存在记录 SHALL 仅补缺失的 ID 字段，并在导入结果中返回导入的关注数
- **WHEN** 导入 v1 数据（无 followedArtists 字段）
- **THEN** 系统 SHALL 按空数组处理，导入 SHALL 正常完成

### Requirement: artist_update 表结构

系统 SHALL 维护 artist_update 表，存储关注艺术家的新专辑动态条目。该表 SHALL 独立于 album 表——手动同步会删除不在网易云收藏列表中的本地专辑，动态条目若写入 album 会被同步整片删除。

#### Scenario: artist_update 表字段

- **WHEN** artist_update 表被创建
- **THEN** 表 SHALL 包含以下字段：id（主键，自增）、artist_name（关注粒度，对齐 followed_artist.name）、album_id（加密专辑 ID，与 album.netease_album_id 同域）、original_id（明文专辑 ID，可空，供网易云跳转）、title、publish_time（原始毫秒时间戳，可空）、release_date（按北京时间换算，可空）、cover_url（远程直链，可空）、category（own / participation）、track_count（可空）、duration_ms（可空）、found_at（默认 UTC 当前时间）、seen_at（可空，NULL = 未读）
- **AND** 表 SHALL 建立唯一约束 `UNIQUE(artist_name, album_id)`
- **AND** 表 SHALL 建立索引 `idx_artist_update_seen(seen_at)` 与 `idx_artist_update_found(found_at DESC)`

#### Scenario: track_count / duration_ms 字段迁移

- **WHEN** 应用启动且 artist_update 表缺少 track_count 或 duration_ms 列
- **THEN** 系统 SHALL 通过守卫式 ALTER 添加缺失列（INTEGER，可空），已有行保持 NULL 并由后续检查的自愈路径补齐

#### Scenario: 不进入导出导入

- **WHEN** 用户导出数据
- **THEN** 导出 JSON SHALL NOT 包含 artist_update 数据（动态条目为可重新拉取的派生数据，不纳入版本化导出）

#### Scenario: 未入库条目的封面不落本地缓存

- **WHEN** 动态条目对应的专辑尚未进入 album 表
- **THEN** 其封面 SHALL 使用远程 https 直链渲染，SHALL NOT 写入 `cover://` 本地缓存（缓存强依赖 album 行的数字 id）

### Requirement: 数据库存储位置

系统 SHALL 将 SQLite 数据库文件存储在 Electron 的用户应用数据目录下。

#### Scenario: 存储路径

- **WHEN** 系统初始化数据库
- **THEN** 数据库文件 SHALL 位于 `app.getPath('userData')` 下，文件名为 `album-shelf.db`

### Requirement: 封面图片本地缓存

系统 SHALL 将专辑封面图片下载并缓存到本地磁盘，渲染层通过 `cover://` 自定义协议加载，实现离线可用的封面显示。

#### Scenario: 缓存存储位置与命名

- **WHEN** 系统缓存一张封面图片
- **THEN** 图片文件 SHALL 位于 `app.getPath('userData')/covers/` 目录下，文件名为 `<albumId>_<cover_url 的 SHA-1 前 12 位>.<jpg|jpeg|png|webp|gif>`

#### Scenario: 缓存未命中时懒下载

- **WHEN** 渲染层请求 `cover://album/<albumId>` 且对应缓存文件不存在
- **THEN** 系统 SHALL 从数据库中该专辑的 `cover_url` 下载图片（15 秒超时），写入缓存目录后返回该图片
- **AND** 下载失败或专辑/URL 不存在时 SHALL 返回 404

#### Scenario: 缓存命中

- **WHEN** 渲染层请求 `cover://album/<albumId>` 且对应缓存文件存在
- **THEN** 系统 SHALL 直接返回本地缓存文件，不发起网络请求

#### Scenario: 封面 URL 变更后缓存失效

- **WHEN** 专辑的 `cover_url` 更新为新值
- **THEN** 新 URL 生成的缓存路径与旧文件不同，下次请求将下载新封面
- **AND** 写入新缓存文件后 SHALL 删除该专辑的旧缓存文件

#### Scenario: 渲染层回退链

- **WHEN** `cover://` 协议加载失败
- **THEN** 渲染层 SHALL 回退为直接加载远程 `cover_url`
- **AND** 远程 URL 也失败时 SHALL 显示占位符并触发现有封面补全流程

#### Scenario: 并发去重

- **WHEN** 同一专辑的多个图片请求同时到达且缓存未命中
- **THEN** 系统 SHALL 仅发起一次下载，其余请求共享同一结果