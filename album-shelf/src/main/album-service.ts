import Database from 'better-sqlite3'
import { getDatabase } from './database'
import { FollowedArtistService } from './followed-artist-service'
import { albumArtistRefs } from './album-artist'
import { normalizeGenreKey, normalizeGenreName } from './genre-name'
import { regionLabel } from './region'
import type { ExternalLinks } from './enrich/external-links'

// ==================== Types ====================

export interface Album {
  id: number
  netease_album_id: string
  netease_original_id: number | null
  musicbrainz_id: string | null
  title: string
  artist: string
  cover_url: string | null
  release_date: string | null
  mb_rating: number | null
  mb_rating_count: number | null
  user_rating: number | null
  physical_media: string | null
  /** 艺术家结构化 JSON [{name, originalId, id}]（真源）；NULL = 未回填。artist 文本为其派生展示 */
  artists: string | null
  /**
   * 外部站点链接 JSON，如 `{"discogs":"https://www.discogs.com/master/21491"}`。
   * NULL = 未回填（详情面板打开时惰性查询）；`'{}'` = 已查询过但无任何链接。
   */
  external_links: string | null
  /** 主艺人 MusicBrainz Artist MBID（历史字段，已停用；新代码使用 primary_artist_id） */
  primary_artist_mbid?: string | null
  /** 主艺人网易云明文 ID（业务键，地区 JOIN artist.netease_artist_id） */
  primary_artist_id?: number | null
  /** 地区补全水位线；NULL = 尚未尝试 */
  region_checked_at?: string | null
  /** 地区键（JOIN artist 派生，不落 album 表），如 CN / TW / HK */
  region?: string | null
  /** MB area 名称（JOIN 派生），如 Taiwan / Hong Kong / Taipei */
  region_area?: string | null
  /** 地区中文展示名（主进程用 regionLabel 派生） */
  region_label?: string | null
  track_count: number | null
  synced_at: string
  enriched_at: string | null
  created_at: string
  genres?: string[]
}

export interface AlbumInsert {
  netease_album_id: string
  netease_original_id?: number | null
  title: string
  artist: string
  cover_url?: string | null
  release_date?: string | null
  artists?: string | null
  track_count?: number | null
  synced_at: string
}

export interface AlbumUpdate {
  musicbrainz_id?: string | null
  title?: string
  artist?: string
  cover_url?: string | null
  release_date?: string | null
  mb_rating?: number | null
  mb_rating_count?: number | null
  user_rating?: number | null
  physical_media?: string | null
  artists?: string | null
  /** 外部站点链接 JSON（见 {@link Album.external_links}） */
  external_links?: string | null
  track_count?: number | null
  enriched_at?: string | null
  /** 明文专辑 ID（网易云网页跳转用） */
  netease_original_id?: number | null
  /** 主艺人 MusicBrainz Artist MBID（历史字段，已停用） */
  primary_artist_mbid?: string | null
  /** 主艺人网易云明文 ID（地区 JOIN artist.netease_artist_id） */
  primary_artist_id?: number | null
  /** 地区补全水位线；NULL = 尚未尝试 */
  region_checked_at?: string | null
}

/** 风格库条目（MusicBrainz 风格库同步用） */
export interface GenreLibraryEntry {
  name: string
  /** MusicBrainz 风格 UUID */
  mbGenreId: string
}

/** 专辑风格写入条目：携带可选的 MusicBrainz 风格 UUID（数据补全流程用） */
export interface GenreInput {
  name: string
  /** MusicBrainz 风格 UUID；新建行写入，已有行仅在 mb_genre_id 为空时补写，非空不覆盖 */
  mbGenreId?: string | null
}

/** 专辑风格写入入参：纯名称（手动编辑）或携带 UUID 的条目（补全流程） */
export type GenreWriteInput = string | GenreInput

/** MusicBrainz 风格 UUID 格式 */
const MB_GENRE_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 校验并规范化 MusicBrainz 风格 UUID；非法/缺失返回 null */
function normalizeMbGenreId(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return MB_GENRE_UUID_RE.test(trimmed) ? trimmed : null
}

/** 风格库写入结果（仅统计，用于同步进度与完成提示） */
export interface GenreLibraryWriteResult {
  /** 本次新增的风格行数 */
  added: number
  /** 本地已存在、仅补写 / 跳过 mb_genre_id 的风格数 */
  existing: number
}

export interface AlbumQueryOptions {
  search?: string
  artist?: string
  genres?: string  // 逗号分隔的风格列表，如 "Rock,Jazz"
  /** 只看已关注艺术家的专辑（命中 = 专辑任一拆分名在关注列表中） */
  followedOnly?: boolean
  /** 按单个艺术家名部分匹配（"A" 能命中 artist 为 "A/B" 的专辑） */
  artistPartial?: string
  /** 按地区键筛选（ISO 3166-1 alpha-2，如 CN / TW / HK） */
  region?: string
  sortBy?: 'mb_rating' | 'release_date' | 'user_rating'
  sortOrder?: 'asc' | 'desc'
  page?: number
  pageSize?: number
  // 一次性返回完整结果集（忽略 page/pageSize），用于跳转定位与深拖到底
  fetchAll?: boolean
}

export interface AlbumQueryResult {
  albums: Album[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

// ==================== AlbumService ====================

/**
 * 专辑查询的公共 SELECT：地区不在 album 表冗余存储，
 * 通过主艺人 MBID LEFT JOIN artist 派生。
 */
const ALBUM_SELECT_WITH_REGION = `
  SELECT a.*, ar.region AS region, ar.area AS region_area
  FROM album a
  LEFT JOIN artist ar ON ar.netease_artist_id = a.primary_artist_id
`

export class AlbumService {
  private db: Database.Database

  constructor() {
    this.db = getDatabase()
  }

  /**
   * Insert a new album. If netease_album_id already exists, skip (no update).
   * Returns the album id (existing or newly created).
   */
  insertAlbum(album: AlbumInsert): number {
    const existing = this.db
      .prepare('SELECT id FROM album WHERE netease_album_id = ?')
      .get(album.netease_album_id) as { id: number } | undefined

    if (existing) {
      return existing.id
    }

    // 主艺人网易云 ID 是地区 JOIN 的业务键；入库时就写好，避免依赖后续补全
    const primaryArtist = albumArtistRefs({
      artist: album.artist,
      artists: album.artists ?? null
    })[0]
    const primaryArtistId = primaryArtist?.originalId ?? null

    const result = this.db
      .prepare(
        `INSERT INTO album (netease_album_id, netease_original_id, title, artist, cover_url, release_date, artists, track_count, synced_at, primary_artist_id)
         VALUES (@netease_album_id, @netease_original_id, @title, @artist, @cover_url, @release_date, @artists, @track_count, @synced_at, @primary_artist_id)`
      )
      .run({
        netease_album_id: album.netease_album_id,
        netease_original_id: album.netease_original_id ?? null,
        title: album.title,
        artist: album.artist,
        cover_url: album.cover_url ?? null,
        release_date: album.release_date ?? null,
        artists: album.artists ?? null,
        track_count: album.track_count ?? null,
        synced_at: album.synced_at,
        primary_artist_id: primaryArtistId
      })

    return result.lastInsertRowid as number
  }

  /**
   * Batch insert albums using a transaction for performance.
   */
  insertAlbums(albums: AlbumInsert[]): number[] {
    const ids: number[] = []
    const insertMany = this.db.transaction((items: AlbumInsert[]) => {
      for (const album of items) {
        ids.push(this.insertAlbum(album))
      }
    })
    insertMany(albums)
    return ids
  }

  /**
   * 批量补全已有专辑的明文网易云 ID（同步顺带补全跳转链接用）。
   * 仅更新原值为 NULL 的行（SQL 层 `IS NULL` 双保险），已有值不覆盖。
   * @returns 实际补全的行数
   */
  backfillOriginalIds(rows: { id: number; netease_original_id: number }[]): number {
    if (rows.length === 0) return 0

    const update = this.db.prepare(
      'UPDATE album SET netease_original_id = ? WHERE id = ? AND netease_original_id IS NULL'
    )
    const backfillMany = this.db.transaction((items: { id: number; netease_original_id: number }[]) => {
      let count = 0
      for (const row of items) {
        count += update.run(row.netease_original_id, row.id).changes
      }
      return count
    })
    return backfillMany(rows)
  }

  /**
   * Delete albums by netease_album_id.
   * track / album_genre rows are cleaned up by ON DELETE CASCADE.
   * @returns the number of deleted albums
   */
  deleteAlbumsByNeteaseAlbumIds(neteaseAlbumIds: string[]): number {
    if (neteaseAlbumIds.length === 0) return 0

    const placeholders = neteaseAlbumIds.map(() => '?').join(', ')
    const deleteMany = this.db.transaction((ids: string[]) => {
      const result = this.db
        .prepare(`DELETE FROM album WHERE netease_album_id IN (${placeholders})`)
        .run(...ids)
      return result.changes
    })
    return deleteMany(neteaseAlbumIds)
  }

  /**
   * Update an existing album by id.
   */
  updateAlbum(id: number, updates: AlbumUpdate): void {
    const fields: string[] = []
    const values: Record<string, unknown> = { id }

    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined) {
        fields.push(`${key} = @${key}`)
        values[key] = value
      }
    }

    if (fields.length === 0) return

    this.db
      .prepare(`UPDATE album SET ${fields.join(', ')} WHERE id = @id`)
      .run(values)
  }

  /**
   * 写入专辑的外部站点链接。
   *
   * 传空对象会落库为 `'{}'`（= 已查询过但无链接），用于避免对「确实没有链接」的专辑
   * 反复查询；查询失败时**不要调用本方法**，保持 NULL 以便下次重试。
   */
  setAlbumExternalLinks(id: number, links: ExternalLinks): void {
    this.updateAlbum(id, { external_links: JSON.stringify(links) })
  }

  /**
   * 读取专辑的外部站点链接。
   *
   * - 返回 `null` —— 列值为 NULL（**未回填**）或数据损坏
   * - 返回 `{}` —— 已查询过但无任何链接
   *
   * 「未回填」与「已查过但无链接」的判定请直接看 {@link Album.external_links} 是否为 null。
   */
  getAlbumExternalLinks(id: number): ExternalLinks | null {
    const row = this.db
      .prepare('SELECT external_links FROM album WHERE id = ?')
      .get(id) as { external_links: string | null } | undefined

    if (!row?.external_links) return null

    try {
      return JSON.parse(row.external_links) as ExternalLinks
    } catch {
      // 数据损坏时按未回填处理，让惰性查询重新写入
      return null
    }
  }

  /**
   * Get a single album by id, with genres attached.
   */
  getAlbumById(id: number): Album | null {
    const row = this.db
      .prepare(`${ALBUM_SELECT_WITH_REGION} WHERE a.id = ?`)
      .get(id) as Album | undefined

    if (!row) return null

    row.genres = this.getGenresForAlbum(id)
    row.region_label = regionLabel(row.region)
    return row
  }

  /**
   * 仅查询专辑封面 URL（供 cover:// 协议处理器使用，避免附带 genres 查询）。
   */
  getCoverUrlById(id: number): string | null {
    const row = this.db
      .prepare('SELECT cover_url FROM album WHERE id = ?')
      .get(id) as { cover_url: string | null } | undefined

    return row?.cover_url ?? null
  }

  /**
   * Get a single album by netease_album_id (加密专辑 ID).
   */
  getAlbumByNeteaseAlbumId(neteaseAlbumId: string): Album | null {
    const row = this.db
      .prepare(`${ALBUM_SELECT_WITH_REGION} WHERE a.netease_album_id = ?`)
      .get(neteaseAlbumId) as Album | undefined

    if (!row) return null

    row.genres = this.getGenresForAlbum(row.id)
    row.region_label = regionLabel(row.region)
    return row
  }

  /**
   * Query albums with filtering, sorting, searching, and pagination.
   */
  queryAlbums(options: AlbumQueryOptions = {}): AlbumQueryResult {
    const {
      search,
      artist,
      genres,
      followedOnly,
      artistPartial,
      region,
      sortBy,
      sortOrder = 'desc',
      page = 1,
      pageSize = 20,
      fetchAll = false
    } = options

    const conditions: string[] = []
    const params: Record<string, unknown> = {}

    // Search filter (case-insensitive on title and artist)
    if (search) {
      conditions.push('(LOWER(a.title) LIKE @search OR LOWER(a.artist) LIKE @search)')
      params.search = `%${search.toLowerCase()}%`
    }

    // Multi-genre filter with AND logic
    // 使用子查询实现：专辑必须同时包含所有选中的风格
    if (genres) {
      const genreList = genres.split(',').map(g => g.trim()).filter(g => g.length > 0)
      if (genreList.length > 0) {
        // 构建 IN 子句的占位符
        const placeholders = genreList.map((_, i) => `@genre${i}`).join(', ')
        genreList.forEach((g, i) => {
          params[`genre${i}`] = g
        })
        params.genreCount = genreList.length

        conditions.push(`a.id IN (
          SELECT ag.album_id FROM album_genre ag
          JOIN genre g ON ag.genre_id = g.id
          WHERE g.name IN (${placeholders})
          GROUP BY ag.album_id
          HAVING COUNT(DISTINCT g.name) = @genreCount
        )`)
      }
    }

    // 地区筛选：album 不存 region，条件落在 JOIN 后的 artist 表上
    if (region) {
      conditions.push('ar.region = @region')
      params.region = region
    }

    // 已关注艺术家筛选 / 艺术家筛选（精确名或部分匹配）：JS 预计算命中专辑 id 集合 → id IN (...)。
    // 结构化 artists 优先、未回填行回退文本拆分（albumArtistRefs），逐个名字匹配，
    // 保证 "A / B" 合作专辑能被 A 或 B 任一名字命中；
    // 各条件独立计算后取交集（组合筛选保持 AND 语义），单次全表扫描。
    // 库规模千级时全表扫描 + 拆分匹配为微秒级；若未来库增长到万级，可演进为 LIKE-OR 或 album_artist 正规化表。
    if (followedOnly || artist || artistPartial) {
      const rows = this.db
        .prepare('SELECT id, artist, artists FROM album')
        .all() as { id: number; artist: string; artists: string | null }[]
      let matchedIds: number[] | null = null
      const intersect = (ids: number[]): void => {
        const idSet = new Set(ids)
        matchedIds = matchedIds === null ? ids : matchedIds.filter((id) => idSet.has(id))
      }
      if (followedOnly) {
        const followedNames = new Set(new FollowedArtistService().getFollowedNames())
        intersect(
          followedNames.size === 0
            ? [] // 没有关注任何艺术家 → 空结果
            : rows
                .filter((r) => albumArtistRefs(r).some((a) => followedNames.has(a.name)))
                .map((r) => r.id)
        )
      }
      // artist（下拉选择）与 artistPartial（关注窗口/艺术家菜单筛选）UI 互斥、语义一致：拆分后单名匹配
      const singleArtistName = (artist || artistPartial || '').trim()
      if (singleArtistName) {
        intersect(
          rows
            .filter((r) => albumArtistRefs(r).some((a) => a.name === singleArtistName))
            .map((r) => r.id)
        )
      }
      const finalIds = matchedIds ?? []
      if (finalIds.length === 0) {
        return { albums: [], total: 0, page: 1, pageSize, totalPages: 1 }
      }
      finalIds.forEach((id, i) => {
        params[`aid${i}`] = id
      })
      conditions.push(`a.id IN (${finalIds.map((_, i) => `@aid${i}`).join(', ')})`)
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    // Count total（join artist 以支持地区筛选；artist 按 MBID 唯一，不影响计数）
    const countSql = `
      SELECT COUNT(DISTINCT a.id) as total
      FROM album a
      LEFT JOIN artist ar ON ar.netease_artist_id = a.primary_artist_id
      ${whereClause}
    `
    const { total } = this.db.prepare(countSql).get(params) as { total: number }

    // Sort clause (with id DESC as secondary sort key)
    let orderClause = 'ORDER BY a.id DESC'
    if (sortBy === 'mb_rating') {
      // Null ratings go last
      const dir = sortOrder === 'asc' ? 'ASC' : 'DESC'
      orderClause = `ORDER BY CASE WHEN a.mb_rating IS NULL THEN 1 ELSE 0 END, a.mb_rating ${dir}, a.id DESC`
    } else if (sortBy === 'release_date') {
      // Null dates go last
      const dir = sortOrder === 'asc' ? 'ASC' : 'DESC'
      orderClause = `ORDER BY CASE WHEN a.release_date IS NULL THEN 1 ELSE 0 END, a.release_date ${dir}, a.id DESC`
    } else if (sortBy === 'user_rating') {
      // Null user ratings go last
      const dir = sortOrder === 'asc' ? 'ASC' : 'DESC'
      orderClause = `ORDER BY CASE WHEN a.user_rating IS NULL THEN 1 ELSE 0 END, a.user_rating ${dir}, a.id DESC`
    }

    // Pagination（fetchAll 时跳过 LIMIT/OFFSET，一次返回完整结果集）
    let dataSql: string
    if (fetchAll) {
      dataSql = `
        ${ALBUM_SELECT_WITH_REGION}
        ${whereClause}
        ${orderClause}
      `
    } else {
      const offset = (page - 1) * pageSize
      params.limit = pageSize
      params.offset = offset
      dataSql = `
        ${ALBUM_SELECT_WITH_REGION}
        ${whereClause}
        ${orderClause}
        LIMIT @limit OFFSET @offset
      `
    }

    const rows = this.db.prepare(dataSql).all(params) as Album[]

    // Attach genres + 地区展示名
    for (const row of rows) {
      row.genres = this.getGenresForAlbum(row.id)
      row.region_label = regionLabel(row.region)
    }

    if (fetchAll) {
      return {
        albums: rows,
        total,
        page: 1,
        pageSize: total,
        totalPages: 1
      }
    }

    const totalPages = Math.max(1, Math.ceil(total / pageSize))

    return {
      albums: rows,
      total,
      page,
      pageSize,
      totalPages
    }
  }

  /**
   * Get all distinct artists from the database.
   * 多艺术家专辑（如 "A / B"）拆分为单个艺术家名后去重返回（结构化 artists 优先），
   * 避免筛选建议列表出现 "A / B" 这类组合串选项。
   */
  getAllArtists(): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT artist, artists FROM album')
      .all() as { artist: string; artists: string | null }[]
    return [...new Set(rows.flatMap((r) => albumArtistRefs(r).map((a) => a.name)))].sort()
  }

  /**
   * Get all genre names from the database (全量风格库，供手动分配风格时的候选)。
   * 含尚未被任何专辑使用的风格（如 MusicBrainz 风格库同步写入的行）。
   */
  getAllGenres(): string[] {
    const rows = this.db
      .prepare('SELECT name FROM genre ORDER BY name')
      .all() as { name: string }[]
    return rows.map((r) => r.name)
  }

  /**
   * 按归一化名称查风格的 MusicBrainz UUID（用于构建风格释义页链接）。
   * 同组若存在多行，取第一条通过 UUID 校验的值；无记录或值非法时返回 null。
   */
  getGenreMusicBrainzId(genreName: string): string | null {
    const targetKey = normalizeGenreKey(genreName)
    if (!targetKey) return null

    const rows = this.db
      .prepare('SELECT name, mb_genre_id FROM genre')
      .all() as { name: string; mb_genre_id: string | null }[]

    for (const row of rows) {
      if (normalizeGenreKey(row.name) !== targetKey) continue
      const mbGenreId = normalizeMbGenreId(row.mb_genre_id)
      if (mbGenreId) return mbGenreId
    }
    return null
  }

  /**
   * Get genre names that are actually attached to at least one album (在用风格)。
   * 供工具栏风格筛选建议使用：全量风格库里绝大多数尚未被使用，
   * 列进筛选建议只会筛出空结果。同步风格库之前，本方法与 getAllGenres 结果一致。
   */
  getUsedGenres(): string[] {
    const rows = this.db
      .prepare(`
        SELECT DISTINCT g.name FROM genre g
        INNER JOIN album_genre ag ON g.id = ag.genre_id
        ORDER BY g.name
      `)
      .all() as { name: string }[]
    return rows.map((r) => r.name)
  }

  /**
   * Get albums that have not been enriched yet.
   */
  getUnenrichedAlbums(): Album[] {
    const rows = this.db
      .prepare('SELECT * FROM album WHERE enriched_at IS NULL ORDER BY id')
      .all() as Album[]
    return rows
  }

  /**
   * Get albums without genres (风格标签缺失的专辑).
   * 这些是已经尝试补全过，但没有获得任何风格标签的专辑。
   * 按 id 倒序排列，最新收藏的在前面。
   */
  getAlbumsWithoutMbData(): Album[] {
    const rows = this.db
      .prepare(`
        SELECT a.* FROM album a
        WHERE a.musicbrainz_id IS NULL
        ORDER BY a.id DESC
      `)
      .all() as Album[]
    return rows
  }

  /**
   * Get all albums (for re-enrichment).
   */
  getAllAlbumsForEnrich(): Album[] {
    const rows = this.db
      .prepare('SELECT * FROM album ORDER BY id')
      .all() as Album[]
    return rows
  }

  /**
   * Reset enrichment status for all albums (clear enriched_at, mb_rating, musicbrainz_id).
   * 注意：不清空风格标签——非空风格列表受保护，只能手动修改。
   */
  resetAllEnrichment(): void {
    this.db
      .prepare('UPDATE album SET enriched_at = NULL, musicbrainz_id = NULL, mb_rating = NULL, mb_rating_count = NULL')
      .run()
  }

  /**
   * Set genres for an album. Replaces existing genre associations.
   *
   * 风格名按归一化键（trim + 折叠空白 + 忽略大小写）匹配已有行，命中即复用其 id，
   * 未命中才以归一化后的名字建档 —— 避免 MB 补全返回的小写名与本地大写行
   * （如 `impressionism` / `Impressionism`）各占一行。
   */
  setAlbumGenres(albumId: number, genres: GenreWriteInput[]): void {
    const setGenres = this.db.transaction((items: GenreWriteInput[]) => {
      // Remove existing associations
      this.db.prepare('DELETE FROM album_genre WHERE album_id = ?').run(albumId)

      // 归一化索引（2200 行规模，构建开销可忽略）；事务内重建，自动看到本批新建的行
      const index = new Map<string, { id: number; mbGenreId: string | null }>()
      const rows = this.db
        .prepare('SELECT id, name, mb_genre_id FROM genre')
        .all() as {
        id: number
        name: string
        mb_genre_id: string | null
      }[]
      for (const row of rows) {
        index.set(normalizeGenreKey(row.name), {
          id: row.id,
          mbGenreId: normalizeMbGenreId(row.mb_genre_id)
        })
      }

      const insertGenre = this.db.prepare(
        'INSERT INTO genre (name, mb_genre_id) VALUES (?, ?)'
      )
      const fillMbGenreId = this.db.prepare(
        'UPDATE genre SET mb_genre_id = ? WHERE id = ? AND mb_genre_id IS NULL'
      )
      const insertLink = this.db.prepare(
        'INSERT OR IGNORE INTO album_genre (album_id, genre_id) VALUES (?, ?)'
      )

      for (const raw of items) {
        const entry: GenreInput = typeof raw === 'string' ? { name: raw } : raw
        const name = normalizeGenreName(entry.name)
        if (!name) continue

        const mbGenreId = normalizeMbGenreId(entry.mbGenreId)
        const key = normalizeGenreKey(name)
        let genre = index.get(key)

        if (genre === undefined) {
          const info = insertGenre.run(name, mbGenreId)
          genre = { id: info.lastInsertRowid as number, mbGenreId }
          index.set(key, genre)
        } else if (mbGenreId && !genre.mbGenreId) {
          // 已有行只补空值，不覆盖同步路径写入的 UUID
          fillMbGenreId.run(mbGenreId, genre.id)
          genre.mbGenreId = mbGenreId
        }

        insertLink.run(albumId, genre.id)
      }
    })

    setGenres(genres)
  }

  /**
   * 仅在专辑当前没有风格标签时写入（保护手动编辑的风格不被自动流程覆盖）。
   * 供数据补全等自动流程使用；手动编辑请直接使用 setAlbumGenres。
   * @returns 是否实际写入
   */
  fillAlbumGenresIfEmpty(albumId: number, genres: GenreWriteInput[]): boolean {
    if (this.getGenresForAlbum(albumId).length > 0) return false
    this.setAlbumGenres(albumId, genres)
    return true
  }

  /**
   * 把 MusicBrainz 风格库条目并入本地风格库（仅增量写入）。
   *
   * **只增不改不删**：绝不 DELETE genre / album_genre，绝不 UPDATE genre.name ——
   * 已有专辑↔风格的映射（album_genre 引用 genre.id）零风险。已有行只在
   * mb_genre_id 为空时补写该列（WHERE ... IS NULL 双保险）。
   *
   * 名称去重与专辑写入路径共用 `normalizeGenreKey`（trim + 折叠空白 + 忽略大小写）。
   * 逐页调用，每页重建一次索引（2201 行规模下开销可忽略），从而自动看到上一页写入的新行。
   */
  mergeGenreLibrary(entries: GenreLibraryEntry[]): GenreLibraryWriteResult {
    if (entries.length === 0) return { added: 0, existing: 0 }

    const index = new Map<string, number>()
    const rows = this.db.prepare('SELECT id, name FROM genre').all() as {
      id: number
      name: string
    }[]
    for (const row of rows) index.set(normalizeGenreKey(row.name), row.id)

    const insertGenre = this.db.prepare(
      'INSERT INTO genre (name, mb_genre_id) VALUES (?, ?)'
    )
    const fillMbGenreId = this.db.prepare(
      'UPDATE genre SET mb_genre_id = ? WHERE id = ? AND mb_genre_id IS NULL'
    )

    let added = 0
    let existing = 0

    const merge = this.db.transaction((items: GenreLibraryEntry[]) => {
      for (const entry of items) {
        const name = normalizeGenreName(entry.name)
        const key = normalizeGenreKey(name)
        const knownId = index.get(key)

        if (knownId !== undefined) {
          fillMbGenreId.run(entry.mbGenreId, knownId)
          existing++
        } else {
          const info = insertGenre.run(name, entry.mbGenreId)
          // 回填索引：同批次（同页）内出现重名时不重复插入
          index.set(key, info.lastInsertRowid as number)
          added++
        }
      }
    })

    merge(entries)
    return { added, existing }
  }

  /**
   * Get genre statistics: each genre name with its album count,
   * plus total albums and albums that have at least one genre.
   */
  getGenreStats(): { stats: { name: string; count: number }[]; totalAlbums: number; albumsWithGenre: number } {
    // 各风格关联的专辑数量（降序）
    const stats = this.db
      .prepare(
        `SELECT g.name, COUNT(ag.album_id) as count
         FROM genre g
         JOIN album_genre ag ON g.id = ag.genre_id
         GROUP BY g.id, g.name
         ORDER BY count DESC`
      )
      .all() as { name: string; count: number }[]

    // 收藏总数
    const { totalAlbums } = this.db
      .prepare('SELECT COUNT(*) as totalAlbums FROM album')
      .get() as { totalAlbums: number }

    // 有风格标签的专辑数（至少关联一个 genre 的专辑）
    const { albumsWithGenre } = this.db
      .prepare('SELECT COUNT(DISTINCT album_id) as albumsWithGenre FROM album_genre')
      .get() as { albumsWithGenre: number }

    return { stats, totalAlbums, albumsWithGenre }
  }

  /**
   * Get genre names for a specific album.
   */
  private getGenresForAlbum(albumId: number): string[] {
    const rows = this.db
      .prepare(
        `SELECT g.name FROM genre g
         INNER JOIN album_genre ag ON g.id = ag.genre_id
         WHERE ag.album_id = ?
         ORDER BY g.name`
      )
      .all(albumId) as { name: string }[]
    return rows.map((r) => r.name)
  }

  /**
   * Get all collected netease IDs for duplicate detection.
   * Returns both original IDs and encrypted album IDs.
   */
  /**
   * Get a random album id from the database.
   * Returns null if no albums exist.
   */
  getRandomAlbumId(): number | null {
    const row = this.db
      .prepare('SELECT id FROM album ORDER BY RANDOM() LIMIT 1')
      .get() as { id: number } | undefined
    return row ? row.id : null
  }

  getCollectedNeteaseIds(): { originalIds: number[], albumIds: string[] } {
    const rows = this.db
      .prepare('SELECT netease_original_id, netease_album_id FROM album')
      .all() as { netease_original_id: number | null, netease_album_id: string }[]
    
    const originalIds = rows
      .filter((r) => r.netease_original_id !== null)
      .map((r) => r.netease_original_id as number)
    
    const albumIds = rows.map((r) => r.netease_album_id)
    
    return { originalIds, albumIds }
  }
}
