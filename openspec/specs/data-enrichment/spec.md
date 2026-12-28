## Requirements

### Requirement: 新专辑自动补全

系统 SHALL 在新专辑入库后，自动通过 MusicBrainz API 匹配并补全该专辑的评分和风格标签。

#### Scenario: 同步后自动触发补全

- **WHEN** 同步操作完成且有新专辑写入本地数据库
- **THEN** 系统 SHALL 自动对每个尚未补全的新专辑发起 MusicBrainz 匹配，无需用户手动操作

#### Scenario: 自动补全遇到其他批量任务

- **WHEN** 同步完成且有新增专辑，但其他批量补全正在运行
- **THEN** 系统 SHALL 标记自动补全为延后，并在当前批量任务结束后自动补跑一次
- **AND** SHALL NOT 静默丢弃新增专辑的补全

#### Scenario: 匹配成功

- **WHEN** MusicBrainz 搜索 Release Group（按专辑名 + 艺术家名及其别名）返回结果
- **THEN** 系统 SHALL 取 score 最高的结果，获取其 ratings、genres、artist-credits（主艺人地区，见「主艺人地区自动补全」）与 url-rels，写入本地数据库的对应字段（风格标签仅在专辑当前风格为空时写入，见「风格标签保护」；外部站点链接见「外部站点链接的顺带采集」）

#### Scenario: 精确匹配失败后模糊匹配产生候选

- **WHEN** 精确匹配（Q1/Q2/Q3，含别名变体）全部失败，但模糊匹配（F1/F2/F3，含别名变体）产生候选结果
- **THEN** 系统 SHALL 将该专辑加入模糊确认弹窗队列，不阻塞批量补全流程，继续处理下一个专辑
- **AND** 用户确认后由队列消费器异步调用 MusicBrainz lookup 并写入数据库

#### Scenario: 用户确认模糊匹配候选

- **WHEN** 用户在逐条确认弹窗中选择了某个候选
- **THEN** 系统 SHALL 调用 MusicBrainz lookup 获取该候选的 ratings、genres、artist-credits（主艺人地区）与 url-rels，写入数据库，并检查是否需要学习新别名

#### Scenario: 用户拒绝模糊匹配候选

- **WHEN** 用户在逐条确认弹窗中拒绝所有候选
- **THEN** 系统 SHALL 标记该专辑 enriched_at 避免重复尝试

#### Scenario: 补全写入风格时携带 MB 风格 UUID

- **WHEN** 数据补全（精确匹配成功或模糊匹配确认）写入 MusicBrainz 风格标签
- **THEN** 系统 SHALL 从 MB lookup 返回的 genre 对象中同时取得风格 UUID 并随风格标签一并传入写入
- **AND** 新建的风格行 SHALL 直接写入该 UUID；已存在的风格行仅在 `mb_genre_id` 为空时补写，非空值 SHALL NOT 被覆盖

#### Scenario: 匹配失败

- **WHEN** MusicBrainz 精确匹配和模糊匹配均无结果，或 API 调用失败
- **THEN** 该专辑的 mb_rating 和 genres 字段保持为空，不影响其他专辑的补全流程，不阻塞 UI

### Requirement: 主艺人地区自动补全

系统 SHALL 在数据补全匹配专辑时，顺带解析主艺人的 MusicBrainz 地区信息，并写入 artist 表与专辑的主艺人引用。用户手动设置的地区（`region_source = 'manual'`）SHALL 优先，自动补全 SHALL NOT 覆盖。

#### Scenario: 精确匹配时写入地区

- **WHEN** 数据补全精确匹配成功并 lookup release-group（include 含 `artist-credits`）
- **THEN** 系统 SHALL 从 `artist-credit[0].artist` 读取 MBID、名称、country / area
- **AND** 写入共享 artist 行前 SHALL 校验 MB credit 与网易云主艺人可确认为同一实体；无法确认或为群星/Various Artists 等合成实体时 SHALL NOT 写入 MBID/地区
- **AND** 可确认时按专辑的网易云主艺人 ID（`artists[0].originalId`）upsert artist 行：已有地区保留，缺失地区填充
- **AND** 目标 artist 行 `region_source = 'manual'` 时 SHALL NOT 更新 `region` / `country` / `area` / `region_source`
- **AND** 系统 SHALL 写入专辑的 `primary_artist_id` 与 `region_checked_at`

#### Scenario: country 缺失时补 artist lookup

- **WHEN** release-group 的 artist-credit 未返回 `country`，且本地 artist 表没有该 MBID 的有效地区结果
- **THEN** 系统 SHALL 发起一次 `lookup('artist', mbid)` 获取 `country` / `area`
- **AND** 同一 MBID 的结果 SHALL 在服务生命周期内缓存，SHALL NOT 对同一艺人重复查询

#### Scenario: 地区解析失败不影响专辑匹配

- **WHEN** artist lookup 因网络/API 错误失败
- **THEN** 系统 SHALL 仍写入专辑的 MB 匹配、评分、风格与外部链接
- **AND** SHALL 将 `region_checked_at` 置为 NULL，标记本次地区解析未成功，后续重新补全/重新同步可再次尝试
- **AND** SHALL NOT 删除已有 artist 行的地区（界面暂时沿用旧值）

#### Scenario: 无 artist-credit

- **WHEN** release-group lookup 成功但不含 `artist-credit`
- **THEN** 系统 SHALL 写入专辑的 `primary_artist_id` 与 `region_checked_at`，保持 artist 行已有地区不变，避免反复查询

#### Scenario: 无结构化网易云主艺人

- **WHEN** 专辑没有 `artists[0].originalId`
- **THEN** 系统 SHALL 只写 `region_checked_at`，SHALL NOT 创建网易云 artist 行

#### Scenario: 模糊匹配确认时写入地区

- **WHEN** 用户确认模糊匹配候选并完成 release-group lookup
- **THEN** 系统 SHALL 按精确匹配同样的规则解析主艺人地区并写入

#### Scenario: 地区来源限定

- **WHEN** 系统自动判定专辑地区
- **THEN** 自动地区的唯一来源 SHALL 为 MusicBrainz artist 的 country / area
- **AND** SHALL NOT 使用网易云的 language / company / genre / nationality 字段，也不抓取外部站点
- **AND** 用户手动设置的地区 SHALL 优先于自动结果，且自动流程 SHALL NOT 覆盖手动值

### Requirement: 风格标签保护

自动流程（数据补全、重新补全、重新同步）SHALL NOT 覆盖或清空专辑的**非空**风格标签列表；风格标签只能通过手动编辑（`album:setGenres`）修改。

#### Scenario: 补全写入仅限空风格专辑

- **WHEN** 数据补全（精确匹配成功或模糊匹配确认）准备写入 MusicBrainz 风格标签
- **THEN** 若专辑当前风格列表为空，系统 SHALL 写入 MB 风格标签
- **AND** 若专辑当前风格列表非空，系统 SHALL NOT 修改其风格标签（跳过写入）

#### Scenario: 补全写入按归一化键复用风格行

- **WHEN** 补全写入 MB 返回的风格名（含 MB 的小写形式）
- **THEN** 系统 SHALL 按归一化键（去首尾空白 + 折叠连续空白 + 忽略大小写）匹配已有风格行并复用，SHALL NOT 因大小写或空白差异新建重复行（历史上 `Impressionism` / `impressionism` 就是这样分裂成两行的）；仅当归一化后无匹配时才建档，写入归一化后的展示名

#### Scenario: 重新补全不清空风格

- **WHEN** 用户触发「重新补全所有专辑」，系统重置补全状态（enriched_at / musicbrainz_id / mb_rating）
- **THEN** 系统 SHALL NOT 删除任何专辑的风格关联；非空风格列表保持不变

#### Scenario: 重新同步不清空风格

- **WHEN** 用户触发单张专辑重新同步（album:resync）并重置补全状态
- **THEN** 系统 SHALL NOT 清空该专辑的风格标签；后续补全仅在风格为空时写入

#### Scenario: 手动编辑不受限

- **WHEN** 用户通过风格编辑入口（`album:setGenres`）保存或清空风格
- **THEN** 系统 SHALL 无条件写入用户指定的风格列表（允许覆盖与清空）

### Requirement: MusicBrainz 认证

系统 SHALL 支持 MusicBrainz 用户名/密码认证，认证凭据通过应用设置配置。

#### Scenario: 凭据配置

- **WHEN** 用户在设置中输入 MusicBrainz 用户名和密码
- **THEN** 系统 SHALL 使用 Electron safeStorage API 加密存储凭据到本地配置文件

#### Scenario: 未配置凭据时补全

- **WHEN** 用户未配置 MusicBrainz 凭据且触发数据补全
- **THEN** 系统 SHALL 提示用户先配置 MusicBrainz 账号

### Requirement: 补全进度反馈

系统 SHALL 在批量补全时向用户展示进度信息。

#### Scenario: 批量补全进行中

- **WHEN** 有多个专辑需要补全且补全正在进行
- **THEN** 系统 SHALL 显示当前进度（如"正在补全 3/15"）

#### Scenario: 模糊匹配逐条确认

- **WHEN** 批量补全过程中某个专辑进入模糊匹配确认环节
- **THEN** 系统 SHALL 将该专辑加入确认队列，按队列顺序依次弹出单条确认弹窗（同一时刻最多一个），不阻塞补全扫描流程

### Requirement: 请求频率控制

系统 SHALL 以不超过 5 req/s 的频率调用 MusicBrainz API，并设置自定义 User-Agent。

#### Scenario: 正常请求

- **WHEN** 系统向 MusicBrainz API 发送请求
- **THEN** 请求间隔 SHALL 不小于 200ms，User-Agent SHALL 设置为 `AlbumShelf/<version> (<contact>)`

#### Scenario: 使用 musicbrainz-api 库

- **WHEN** 系统调用 MusicBrainz API
- **THEN** 系统 SHALL 使用 `musicbrainz-api` npm 包（官方推荐的 Node.js 库）进行所有 API 交互

### Requirement: 外部站点链接的顺带采集

数据补全 SHALL 在获取专辑详情的同一次 lookup 中顺带取回外部站点链接（`inc=url-rels`），SHALL NOT 为此额外发起 MusicBrainz 请求。

采集范围 SHALL 限于白名单站点的 URL：RYM / Discogs / AllMusic / Last.fm / Wikipedia。站点识别 SHALL 按 **URL host** 匹配（含子域），SHALL NOT 按关系的 `type` 字段匹配——实测 RYM 链接的 type 是通用的 `other databases`，同一 type 下混有大量无关站点（last.fm、musik-sammler、offiziellecharts 等），按 type 筛会同时漏收与误收。

其中 `rym` 字段**照常采集但没有消费方**：详情面板的 RYM 入口恒用搜索页（实测 MB 存的 release 直链点不开，见 `album-detail-expand`）。保留采集是因为它与其余字段共用同一次 lookup，零额外成本，且记录了「MB 是否收录了这张专辑的 RYM 链接」这一信息。

系统 SHALL NOT 请求这些站点本身以校验链接有效性。

#### Scenario: 匹配成功时写入

- **WHEN** 数据补全精确匹配成功并完成 lookup
- **THEN** 系统 SHALL 从返回的 relations 中按 host 白名单抽取链接并写入 external_links
- **AND** 即使未抽到任何链接，SHALL 写入空对象 `'{}'`（表示已查询过），避免详情面板对该专辑反复发起惰性查询

#### Scenario: 模糊匹配确认时写入

- **WHEN** 用户确认模糊匹配候选并完成 lookup
- **THEN** 系统 SHALL 同样抽取并写入 external_links

#### Scenario: 不按 type 匹配

- **WHEN** 关系的 `type` 为 `other databases` 且 URL host 为 rateyourmusic.com
- **THEN** 系统 SHALL 抽取该链接并归入 rym
- **WHEN** 同一 `type` 下 URL host 为 musik-sammler.de 等白名单外站点
- **THEN** 系统 SHALL 忽略该链接

#### Scenario: 同站点多条链接

- **WHEN** 同一站点在 relations 中出现多条
- **THEN** 系统 SHALL 取第一条