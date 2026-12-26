import { createTranslator } from "../../../../packages/i18n/index.ts"
import messageCatalog from "../../i18n/zh-CN.json"
import type { MessageFallbackContext } from "../../../../lib/commands.ts"
import { mediaBusinessSignal } from "../media/context.ts"
import { isMusicOwner, type MusicOwner } from "./owner.ts"
import { musicSessionKey, type MusicService } from "./service.ts"
import { MusicCatalogError, musicCatalogErrorText, NeteaseRecommendationHistory, catalogPlatforms, catalogReference, musicCatalogPageSize, readArtistCatalog,
  recommendationDate, searchCatalogArtists, validateArtistCatalog, type ArtistCatalogQuery, type CatalogItem,
  type CatalogPage, type CatalogPlatform, type CatalogOrder } from "./catalog.ts"

const $t = createTranslator("media", messageCatalog.messages)
type Context = MessageFallbackContext
const platformAliases: Readonly<Record<string, CatalogPlatform>> = {
  网易云: "netease", 网易: "netease", QQ: "qq", qq: "qq", QQ音乐: "qq", 酷狗: "kugou", 酷我: "kuwo", 咪咕: "migu", 汽水: "soda",
  ...Object.fromEntries(catalogPlatforms.map(platform => [platform, platform])),
}
const orders: Readonly<Record<string, CatalogOrder>> = { 热门: "hot", 最新: "time", 默认: "platform_default", hot: "hot", time: "time", platform_default: "platform_default" }
type HistoryQuery = { readonly kind: "history"; readonly date?: string }
type ArtistSearch = { readonly kind: "artists"; readonly platform: CatalogPlatform; readonly keyword: string }
type Query = HistoryQuery | ArtistSearch | ArtistCatalogQuery
type Action = Query | { readonly kind: "turn"; readonly scope: "history" | "artist"; readonly direction: 1 | -1 } | { readonly kind: "invalid"; readonly scope: "history" | "artist" }
interface Browse {
  readonly query: Query
  readonly controller: AbortController
  readonly account?: Awaited<ReturnType<NeteaseRecommendationHistory["verify"]>>
  readonly offsets: number[]
  index: number
  nextOffset?: number
  expires: number
  loading: boolean
}
export function musicCatalogAction(message: string): Action | undefined {
  const historyTurn = /^#历史日推(下一页|上一页)$/u.exec(message)
  if (historyTurn) return { kind: "turn", scope: "history", direction: historyTurn[1] === "下一页" ? 1 : -1 }
  const artistTurn = /^#歌手目录(下一页|上一页)$/u.exec(message)
  if (artistTurn) return { kind: "turn", scope: "artist", direction: artistTurn[1] === "下一页" ? 1 : -1 }
  const history = /^#(?:网易云|网易)历史日推(?:\s+(\S+))?$/u.exec(message)
  if (history) return { kind: "history", ...(history[1] && { date: history[1] }) }
  if (/^#(?:网易云|网易)历史日推(?:\s|$)/u.test(message)) return { kind: "invalid", scope: "history" }
  const search = /^#歌手搜索\s+(\S+)\s+([^\r\n]+)$/u.exec(message)
  if (search && platformAliases[search[1]!] && search[2]!.trim().length <= 150) {
    return { kind: "artists", platform: platformAliases[search[1]!]!, keyword: search[2]!.trim() }
  }
  const catalog = /^#歌手(歌曲|专辑)\s+(\S+)((?:\s+\S+)*)$/u.exec(message)
  if (catalog && catalogReference(catalog[2]!)) {
    const query: { kind: "tracks" | "albums"; ref: string; order?: CatalogOrder; albumType?: number } = {
      kind: catalog[1] === "歌曲" ? "tracks" : "albums", ref: catalog[2]!,
    }
    for (const option of catalog[3]!.trim().split(/\s+/u).filter(Boolean)) {
      const order = orders[option]
      const albumType = /^(?:类型|album_type=)(0|1|11)$/u.exec(option)
      if (order && query.order === undefined) query.order = order
      else if (albumType && query.albumType === undefined) query.albumType = Number(albumType[1])
      else return { kind: "invalid", scope: "artist" }
    }
    return query
  }
  if (/^#歌手(?:歌曲|专辑|搜索)(?:\s|$)/u.test(message)) return { kind: "invalid", scope: "artist" }
}

interface Options {
  readonly signal: AbortSignal
  readonly ownerSignal: (context: Context) => AbortSignal | undefined
  readonly owner: (context: Context) => MusicOwner | undefined
  readonly open: () => Promise<MusicService>
}
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/gu, " ").trim().slice(0, 200)
function itemLine(item: CatalogItem, index: number) {
  const artists = item.artists?.map(artist => clean(artist.name)).filter(Boolean).join(" / ")
  return `${index + 1}. ${clean(item.name)}${artists ? ` · ${artists}` : ""}\n${item.ref}`
}

export function createMusicCatalogCommands({ signal, ownerSignal, owner, open }: Options) {
  const history = new NeteaseRecommendationHistory()
  const histories = new Map<string, Browse>()
  const artists = new Map<string, Browse>()
  const pending = new Map<string, AbortController>()
  const ttl = 120_000
  function forget(map: Map<string, Browse>, key: string) {
    map.get(key)?.controller.abort()
    map.delete(key)
  }
  function prune(map: Map<string, Browse>) {
    for (const [key, browse] of map) if (browse.expires <= Date.now()) forget(map, key)
    if (map.size >= 1024) forget(map, map.keys().next().value!)
  }
  async function show(api: MusicService, browse: Browse, offset: number, active: AbortSignal) {
    const { query, account } = browse
    let page: CatalogPage
    let title: string
    if (query.kind === "history") {
      if (!account) throw new MusicCatalogError($t("services.music.catalog.privateRequired"))
      if (!query.date) {
        const dates = await history.dates(api, account, active)
        const shown = dates.slice(offset, offset + musicCatalogPageSize)
        const nextOffset = offset + musicCatalogPageSize < dates.length ? offset + musicCatalogPageSize : undefined
        return { text: [$t("services.music.catalog.datesTitle"), $t("services.music.catalog.page", { page: browse.index + 1 }),
          ...shown.map((date, index) => `${index + 1}. ${date}`), ...(shown.length ? [] : [$t("services.music.catalog.empty")]),
          $t("services.music.catalog.historyUsage"), $t("services.music.catalog.nextHintHistory")].join("\n"), nextOffset }
      }
      page = await history.tracks(api, account, query.date, offset, active)
      title = $t("services.music.catalog.historyTitle", { date: query.date })
    } else if (query.kind === "artists") {
      page = await searchCatalogArtists(api, query.platform, query.keyword, offset, active)
      title = $t("services.music.catalog.artistsTitle")
    } else {
      page = await readArtistCatalog(api, query, offset, active)
      title = $t(`services.music.catalog.${query.kind === "tracks" ? "tracksTitle" : "albumsTitle"}`, { ref: query.ref })
    }
    const hint = query.kind === "history" ? $t("services.music.catalog.nextHintHistory") : $t("services.music.catalog.nextHintArtist")
    return { text: [title, $t("services.music.catalog.page", { page: browse.index + 1 }), ...page.items.map(itemLine),
      ...(page.items.length ? [] : [$t("services.music.catalog.empty")]), hint].join("\n"), nextOffset: page.nextOffset }
  }
  async function handle(message: string, context: Context) {
    const action = musicCatalogAction(message)
    if (!action || context.isDelegated || context.message_type !== "group" && context.message_type !== "private") return
    if (action.kind === "invalid") return $t(`services.music.catalog.${action.scope === "history" ? "historyUsage" : "artistUsage"}`)
    const privateQuery = action.kind === "history" || action.kind === "turn" && action.scope === "history"
    const friend = privateQuery ? ownerSignal(context) : undefined
    const actor = privateQuery ? owner(context) : undefined
    if (privateQuery && (!friend || friend.aborted || !isMusicOwner(actor))) return $t("services.music.catalog.privateRequired")
    if (action.kind === "history" && action.date && !recommendationDate(action.date)) return $t("services.music.catalog.invalidDate")
    const map = privateQuery ? histories : artists
    const key = musicSessionKey(context)
    const pendingKey = `${privateQuery ? "history" : "artist"}:${key}`
    prune(map)
    let browse = action.kind === "turn" ? map.get(key) : undefined
    if (action.kind === "turn" && (!browse || browse.expires <= Date.now())) return $t("services.music.catalog.noSession")
    if (browse?.loading) return []
    const controller = new AbortController()
    pending.get(pendingKey)?.abort()
    pending.set(pendingKey, controller)
    const active = AbortSignal.any([mediaBusinessSignal(context, signal), controller.signal, ...(friend ? [friend] : []), ...(browse ? [browse.controller.signal] : [])])
    const existing = browse
    try {
      if (action.kind === "tracks" || action.kind === "albums") validateArtistCatalog(action)
      const api = await open()
      active.throwIfAborted()
      const account = privateQuery ? await history.verify(api, actor!, active) : undefined
      if (browse && account && (browse.account?.alias !== account.alias || browse.account.uid !== account.uid)) {
        forget(map, key)
        return $t("services.music.catalog.bindingChanged")
      }
      let targetIndex = browse?.index ?? 0
      if (action.kind === "turn" && browse) {
        targetIndex += action.direction
        if (targetIndex < 0) return $t("services.music.catalog.noPrevious")
        if (action.direction === 1 && browse.nextOffset === undefined) return $t("services.music.catalog.noNext")
      } else if (action.kind !== "turn") {
        if (action.kind === "history" && action.date && account) {
          const available = await history.dates(api, account, active)
          if (!available.includes(action.date)) return $t("services.music.catalog.dateUnavailable")
        }
        browse = { query: action, controller: new AbortController(), account, offsets: [0], index: 0, expires: Date.now() + ttl, loading: false }
      }
      if (!browse) return $t("services.music.catalog.noSession")
      browse.loading = true
      const offset = action.kind === "turn" && action.direction === 1 ? browse.nextOffset! : browse.offsets[targetIndex]!
      const result = await show(api, { ...browse, index: targetIndex }, offset, active)
      if (account) await history.assertCurrent(api, account, active)
      active.throwIfAborted()
      if (pending.get(pendingKey) !== controller || existing && map.get(key) !== existing) return []
      if (map.get(key) !== browse) forget(map, key)
      browse.offsets[targetIndex] = offset
      browse.offsets.length = targetIndex + 1
      browse.index = targetIndex
      browse.nextOffset = result.nextOffset
      browse.expires = Date.now() + ttl
      map.set(key, browse)
      return result.text
    } catch (error) {
      if (!active.aborted) return musicCatalogErrorText(error)
      return []
    } finally {
      if (browse) browse.loading = false
      if (pending.get(pendingKey) === controller) pending.delete(pendingKey)
    }
  }
  return { matches: (message: string) => musicCatalogAction(message) !== undefined, handle,
    dispose() {
      for (const controller of pending.values()) controller.abort()
      pending.clear()
      for (const map of [histories, artists]) for (const key of map.keys()) forget(map, key)
    } }
}
