import { createTranslator } from "../../../../packages/i18n/index.ts"
import messageCatalog from "../../i18n/zh-CN.json"
import type { MusicService } from "./service.ts"
import type { MusicOwner } from "./owner.ts"
import { findOwnedNeteaseAccount, verifyOrRenewNeteaseAccount, type OwnedNeteaseAccount } from "./netease-account.ts"

const $t = createTranslator("media", messageCatalog.messages)
export const musicCatalogPageSize = 10
export const catalogPlatforms = ["netease", "qq", "kugou", "kuwo", "migu", "soda"] as const
export type CatalogPlatform = typeof catalogPlatforms[number]
export type CatalogOrder = "hot" | "time" | "platform_default"
export interface CatalogItem {
  readonly platform: string
  readonly id: string | number
  readonly ref: string
  readonly name: string
  readonly artists?: readonly { readonly name: string }[]
  readonly release_date?: string
  readonly extensions?: { readonly recommendation_date?: string }
}
export interface CatalogPage {
  readonly items: readonly CatalogItem[]
  readonly nextOffset?: number
  readonly total?: number
}
export interface ArtistCatalogQuery {
  readonly kind: "tracks" | "albums"
  readonly ref: string
  readonly order?: CatalogOrder
  readonly albumType?: number
}
export class MusicCatalogError extends Error {}
const invalid = () => new MusicCatalogError($t("services.music.catalog.invalidResult"))
export function musicCatalogErrorText(error: unknown) {
  if (error instanceof MusicCatalogError) return error.message
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined
  if (code === "authentication_required") return $t("services.music.catalog.privateRequired")
  if (typeof code === "string" && ["capability_not_supported", "upstream_error", "upstream_timeout", "rate_limited",
    "resource_not_found", "invalid_request", "conflict", "tuneweave_unavailable"].includes(code)) {
    return $t("services.tuneweave.service.text_7be467bfba", { reason: code })
  }
  return $t("services.music.catalog.invalidResult")
}
export function catalogPlatform(value: string): value is CatalogPlatform {
  return catalogPlatforms.some(platform => platform === value)
}
export function catalogReference(value: string) {
  const match = /^(netease|qq|kugou|kuwo|migu|soda):([A-Za-z0-9_-]{1,128})$/u.exec(value)
  return match ? { platform: match[1] as CatalogPlatform, ref: value } : undefined
}
export function recommendationDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u.test(value) || value.startsWith("0000")) return false
  const time = Date.parse(value + "T00:00:00Z")
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
function offsetValue(offset: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 0xffff_ffff - musicCatalogPageSize) throw invalid()
}
function checkedItem(item: unknown, platform: string): item is CatalogItem {
  if (!item || typeof item !== "object") return false
  const value = item as CatalogItem
  return value.platform === platform && (typeof value.id === "string" || Number.isSafeInteger(value.id)) &&
    catalogReference(value.ref)?.platform === platform && value.ref === `${platform}:${value.id}` &&
    typeof value.name === "string" && value.name.trim().length > 0 && value.name.length <= 2000 &&
    (value.artists === undefined || Array.isArray(value.artists) && value.artists.length <= 100 &&
      value.artists.every(artist => artist && typeof artist.name === "string" && artist.name.length <= 2000))
}
function checkedPage(data: unknown, pagination: unknown, platform: string, offset: number): CatalogPage {
  if (!Array.isArray(data) || data.length > musicCatalogPageSize || !data.every(item => checkedItem(item, platform)) ||
      !pagination || typeof pagination !== "object") throw invalid()
  const page = pagination as { limit?: unknown; offset?: unknown; has_more?: unknown; next_offset?: unknown; total?: unknown }
  if (page.limit !== musicCatalogPageSize || page.offset !== offset || typeof page.has_more !== "boolean" ||
      page.total !== undefined && page.total !== null && (!Number.isSafeInteger(page.total) || Number(page.total) < 0)) throw invalid()
  const next = page.next_offset
  if (page.has_more ? !Number.isSafeInteger(next) || Number(next) <= offset || Number(next) > 0xffff_ffff - musicCatalogPageSize
    : next !== null && next !== undefined) throw invalid()
  return { items: data, ...(page.has_more && { nextOffset: Number(next) }),
    ...(typeof page.total === "number" && { total: page.total }) }
}

/** Public metadata requests never inherit the bot's stored music credentials. */
export async function searchCatalogArtists(api: MusicService, platform: CatalogPlatform, keyword: string, offset: number, signal: AbortSignal) {
  offsetValue(offset)
  const query = new URLSearchParams({ platform, type: "artist", q: keyword, limit: String(musicCatalogPageSize), offset: String(offset) })
  const result = await api.tuneweave.request<unknown>(`/v1/search?${query}`, { signal, redirect: "error", accountSelection: { platform } })
  signal.throwIfAborted()
  if (!Array.isArray(result.data) || result.data.some(item => item?.type !== "artist")) throw invalid()
  return checkedPage(result.data.map(item => item.data), result.pagination, platform, offset)
}

export function validateArtistCatalog(query: ArtistCatalogQuery) {
  const target = catalogReference(query.ref)
  if (!target) throw new MusicCatalogError($t("services.music.catalog.invalidInput"))
  if (query.kind === "tracks") {
    if (query.albumType !== undefined) throw new MusicCatalogError($t("services.music.catalog.unsupportedFilter"))
    const ranked = ["netease", "qq", "kugou"].includes(target.platform)
    const order = query.order ?? (ranked ? "hot" : "platform_default")
    if (ranked ? !["hot", "time"].includes(order) : order !== "platform_default") {
      throw new MusicCatalogError($t("services.music.catalog.unsupportedOrder"))
    }
    return { ...target, order }
  }
  if (target.platform !== "qq" && (query.order !== undefined || query.albumType !== undefined) ||
      query.order !== undefined && !["hot", "time"].includes(query.order)) throw new MusicCatalogError($t("services.music.catalog.unsupportedFilter"))
  if (query.albumType !== undefined && ![0, 1, 11].includes(query.albumType)) throw new MusicCatalogError($t("services.music.catalog.unsupportedFilter"))
  return target
}

export async function readArtistCatalog(api: MusicService, query: ArtistCatalogQuery, offset: number, signal: AbortSignal) {
  const target = validateArtistCatalog(query)
  offsetValue(offset)
  const params = new URLSearchParams({ limit: String(musicCatalogPageSize), offset: String(offset) })
  const order = "order" in target ? target.order : query.order
  if (order) params.set("order", order)
  if (query.albumType !== undefined) params.set("album_type", String(query.albumType))
  const result = await api.tuneweave.request<unknown>(`/v1/artists/${encodeURIComponent(query.ref)}/${query.kind}?${params}`, {
    signal, redirect: "error", accountSelection: { platform: target.platform },
  })
  signal.throwIfAborted()
  return checkedPage(result.data, result.pagination, target.platform, offset)
}

export class NeteaseRecommendationHistory {
  async assertCurrent(api: MusicService, expected: OwnedNeteaseAccount, signal: AbortSignal) {
    const actual = await findOwnedNeteaseAccount(api, expected.owner, signal)
    if (!actual || actual.alias !== expected.alias || actual.uid !== expected.uid) throw new MusicCatalogError($t("services.music.catalog.bindingChanged"))
    signal.throwIfAborted()
  }
  async verify(api: MusicService, owner: MusicOwner, signal: AbortSignal) {
    const account = await findOwnedNeteaseAccount(api, owner, signal)
    if (!account) throw new MusicCatalogError($t("services.music.catalog.privateRequired"))
    await verifyOrRenewNeteaseAccount(api, account, signal)
    await this.assertCurrent(api, account, signal)
    return account
  }
  private async request<T>(api: MusicService, account: OwnedNeteaseAccount, route: string, signal: AbortSignal) {
    await this.assertCurrent(api, account, signal)
    const query = new URLSearchParams({ platform: "netease", account: account.alias })
    const result = await api.tuneweave.request<T>(`${route}${route.includes("?") ? "&" : "?"}${query}`, {
      signal, redirect: "error", accountSelection: { platform: "netease", alias: account.alias },
    })
    signal.throwIfAborted()
    if (!result.accountSelected) throw invalid()
    await this.assertCurrent(api, account, signal)
    return result
  }
  async dates(api: MusicService, account: OwnedNeteaseAccount, signal: AbortSignal) {
    const result = await this.request<{ dates?: unknown }>(api, account, "/v1/recommendations/tracks/history/dates", signal)
    if (!Array.isArray(result.data?.dates) || result.data.dates.length > 10000 || !result.data.dates.every(recommendationDate)) throw invalid()
    return [...new Set(result.data.dates)] as string[]
  }
  async tracks(api: MusicService, account: OwnedNeteaseAccount, date: string, offset: number, signal: AbortSignal) {
    if (!recommendationDate(date)) throw new MusicCatalogError($t("services.music.catalog.invalidDate"))
    offsetValue(offset)
    const params = new URLSearchParams({ date, offset: String(offset), limit: String(musicCatalogPageSize) })
    const result = await this.request<unknown>(api, account, `/v1/recommendations/tracks/history?${params}`, signal)
    const page = checkedPage(result.data, result.pagination, "netease", offset)
    if (page.items.some(item => item.extensions?.recommendation_date !== date)) throw invalid()
    return page
  }
}
