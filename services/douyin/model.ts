import { createTranslator as createTextTranslator } from "../../../../packages/i18n/index.ts";
import messageCatalog from "../../i18n/zh-CN.json";
const $t = createTextTranslator("media", messageCatalog.messages);
import { imageStickers, type ImageSticker } from "./image-stickers.ts";
import { load } from "cheerio"
import { DouyinError } from "./http.ts"

export interface MediaSource {
  urls: string[]
  quality?: string
  sizeBytes?: number
  width?: number
  height?: number
  bitrate?: number
  codec?: "h264" | "h265"
  format?: string
}

type ArticleBlock =
  | { type: "text"; text: string }
  | { type: "image"; urls: string[]; caption?: string }

interface MediaItem {
  stickers?: ImageSticker[]
  index: number
  type: "image" | "video" | "live_photo"
  urls: string[]
  sources: MediaSource[]
  assetId?: string
  width?: number
  height?: number
  caption?: string
}

interface WireAddress {
  url_key?: string
  uri?: string
  url_list?: unknown
  data_size?: unknown
  width?: unknown
  height?: unknown
}

interface WireVariant {
  play_addr?: WireAddress
  video_extra?: { definition?: string; v_gear_id?: string } | string
  gear_name?: string
  bit_rate?: unknown
  is_bytevc1?: number
  h264?: boolean
  format?: string
}

interface WireVideo {
  bit_rate?: WireVariant[]
  play_addr_h264?: WireAddress
  play_addr_265?: WireAddress
  play_addr?: WireAddress
  download_addr?: WireAddress
  is_h265?: number
  cover_original_scale?: unknown
  animated_cover?: unknown
  origin_cover?: unknown
  cover?: unknown
  duration?: unknown
}

interface WireImage extends WireAddress {
  interaction_stickers?: unknown
  clip_type?: number
  video?: WireVideo
}

interface ArticleContent {
  markdown?: unknown
  blocks?: unknown
  body?: unknown
  content?: unknown
  head_poster_list?: unknown
}

interface ArticleImages {
  image_list?: Array<{
    markdown_url?: string
    ai_high_image_url?: string
    high_image_url?: string
    origin_image_url?: string
  }>
}

interface ArticleNode {
  url_list?: unknown
  image?: { url_list?: unknown }
  url?: unknown
  src?: unknown
  type?: unknown
  tag?: unknown
  text?: unknown
  children?: unknown
  content?: unknown
  body?: unknown
}

interface WireArticle {
  article_title?: string
  article_content?: ArticleContent | string
  fe_data?: ArticleImages | string
}

export interface AwemeDetail {
  interaction_stickers?: unknown
  aweme_id?: string | number
  aweme_type?: number
  images?: WireImage[]
  article_info?: WireArticle
  video?: WireVideo
  duration?: unknown
  create_time?: unknown
  is_aigc_media?: unknown
  risk_infos?: unknown
  ip_attribution?: unknown
  ip_location?: unknown
  city?: unknown
  region?: unknown
  preview_title?: string
  item_title?: string
  desc?: string
  author?: { uid?: string | number; sec_uid?: string; nickname?: string; avatar_thumb?: unknown }
  statistics?: { digg_count?: unknown; comment_count?: unknown; collect_count?: unknown; share_count?: unknown; play_count?: unknown }
  music?: { id?: string | number; title?: string; author?: string; original_musician_display_name?: string; owner_nickname?: string; play_url?: unknown; cover_large?: unknown }
  mix_info?: { mix_id?: string | number; mix_name?: string }
  is_slides?: boolean
}

interface NormalizeOptions {
  source?: "web" | "ssr"
  expectedId?: string
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value))
}

export function douyinWorkId(value: unknown) {
  if (typeof value === "string" && /^[1-9]\d{0,19}$/u.test(value)) return value
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value)
}

function positive(value: unknown) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return
  const number = Number(value)
  if (Number.isFinite(number) && number > 0) return number
}

function count(value: unknown) {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/u.test(value))) return
  const number = Number(value)
  if (Number.isSafeInteger(number) && number >= 0) return number
}

function jsonObject<T extends object>(value?: T | string): Partial<T> {
  let parsed: unknown = value
  if (typeof value === "string") {
    try { parsed = JSON.parse(value) } catch { return {} }
  }
  return isObject(parsed) ? parsed as Partial<T> : {}
}

export function mediaUrls(value: unknown) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : (value as WireAddress | null | undefined)?.url_list || []
  const candidates = Array.isArray(list) ? list : typeof list === "string" ? [list] : []
  return [...new Set(candidates.filter((url): url is string => {
    if (typeof url !== "string") return false
    try { const parsed = new URL(url); return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password } catch { return false }
  }))]
}

function plainText(value: unknown) {
  if (typeof value !== "string") return ""
  const text = value
  if (!/<\/?[a-z][\s\S]*>/i.test(text)) return text.trim()
  const $ = load(text)
  $("script,style").remove()
  $("br").replaceWith("\n")
  return $.text().trim()
}

export interface DouyinPublication {
  raw: {
    ip_attribution?: string | null
    ip_location?: string | null
    city?: string | number | null
    region?: string | null
  }
  ipAttribution?: string
}

function workPublication(detail: AwemeDetail): DouyinPublication {
  const raw: DouyinPublication["raw"] = {}
  for (const key of ["ip_attribution", "ip_location", "region"] as const) {
    const value = detail[key]
    if (Object.hasOwn(detail, key) && (typeof value === "string" || value === null)) raw[key] = value
  }
  const city = detail.city
  if (Object.hasOwn(detail, "city") && (typeof city === "string" || city === null ||
      (typeof city === "number" && Number.isSafeInteger(city) && city >= 0))) raw.city = city
  const ip = typeof raw.ip_attribution === "string" && raw.ip_attribution.length <= 128
    ? plainText(raw.ip_attribution).replace(/^\s*IP\s*属地[：:]?\s*/iu, "").trim() : ""
  return { raw, ipAttribution: ip || undefined }
}

function workNotices(detail: AwemeDetail): string[] {
  const notices: string[] = []
  if (Object.hasOwn(detail, "is_aigc_media") && detail.is_aigc_media === true) {
    notices.push($t("services.douyin.model.work_ai_notice"))
  }
  const risk = Object.hasOwn(detail, "risk_infos") && isObject(detail.risk_infos) ? detail.risk_infos : undefined
  if (risk && Object.hasOwn(risk, "warn") && Object.hasOwn(risk, "content") &&
      risk.warn === true && typeof risk.content === "string" && risk.content.length <= 512) {
    const notice = plainText(risk.content)
    if (notice && !notices.some(value => value.replace(/\s+/gu, "") === notice.replace(/\s+/gu, ""))) notices.push(notice)
  }
  return [...new Set(notices)]
}

function qualityLabel(entry: WireVariant) {
  const definition = jsonObject<{ definition?: string }>(entry.video_extra).definition
  const known: Record<string, string> = { uhd: "4k", "4k": "4k", "2k": "2k", qhd: "2k", fhd: "1080p", hd: "720p", sd: "540p", ld: "360p" }
  if (definition) return known[definition] || String(definition)
  return String(entry.gear_name || "").match(/(?:^|[_-])(2160|1440|1080|720|540|360)p?(?:[_-]|$)/)?.[1]?.replace(/^(.*)$/, "$1p")
}

function sourceFromAddress(address: WireAddress | undefined, entry: WireVariant = {}): MediaSource | null {
  if (!address) return null
  let urls = mediaUrls(address)
  if (!urls.length && address.uri && !/^https?:/i.test(address.uri)) {
    const params = new URLSearchParams({ video_id: address.uri })
    urls = [`https://www.douyin.com/aweme/v1/play/?${params}`]
  } else if (!urls.length) urls = mediaUrls(address.uri)
  if (!urls.length) return null
  return {
    urls, quality: qualityLabel(entry), sizeBytes: positive(address.data_size),
    width: positive(address.width), height: positive(address.height), bitrate: positive(entry.bit_rate),
    codec: entry.is_bytevc1 === 1 ? "h265" : entry.is_bytevc1 === 0 || entry.h264 ? "h264" : undefined,
    format: entry.format || undefined,
  }
}

export function videoSources(video: WireVideo = {}): MediaSource[] {
  const variants = Array.isArray(video.bit_rate) ? video.bit_rate : []
  const rows = variants.filter((entry): entry is WireVariant => isObject(entry))
  const marked = (value: unknown) => typeof value === "string" && /bytevc2|bvc2/iu.test(value)
  const unsupported = rows.filter(entry => (entry.is_bytevc1 ?? 0) > 1 || marked(entry.play_addr?.url_key) ||
    marked(jsonObject<{ v_gear_id?: string }>(entry.video_extra).v_gear_id))
  const blockedUrls = new Set(unsupported.flatMap(entry => sourceFromAddress(entry.play_addr, entry)?.urls ?? []))
  if ((video.is_h265 ?? 0) > 1) {
    for (const url of sourceFromAddress(video.play_addr)?.urls ?? []) blockedUrls.add(url)
  }
  const compatible = (address?: WireAddress) => !marked(address?.url_key) &&
    !(sourceFromAddress(address)?.urls.some(url => blockedUrls.has(url)))
  const sources = rows.filter(entry => !unsupported.includes(entry) && compatible(entry.play_addr))
    .map(entry => sourceFromAddress(entry.play_addr, entry)).filter((source): source is MediaSource => Boolean(source))
  for (const [key, h264] of [["play_addr_h264", true], ["play_addr_265", false], ["play_addr", false], ["download_addr", false]] as const) {
    if (!compatible(video[key])) continue
    const codec = key === "play_addr_265" ? 1 : key === "play_addr" ? video.is_h265 : undefined
    const source = sourceFromAddress(video[key], { h264, is_bytevc1: codec })
    if (source && !sources.some(item => item.urls.join("\n") === source.urls.join("\n"))) sources.push(source)
  }
  return sources
}

export function selectVideoSources(sources: MediaSource[], config: { quality?: string; video_size_limit_mb?: number } = {}) {
  const sizes: Record<string, number> = { "4k": 2160, "2160p": 2160, "2k": 1440, "1440p": 1440, "1080p": 1080, "720p": 720, "540p": 540, "360p": 360 }
  const preferred = (config.quality || "adapt").toLowerCase()
  const rank = (quality?: string) => sizes[quality?.toLowerCase() ?? ""] || 0
  const candidates = sources.filter(source => !source.format || source.format.toLowerCase() === "mp4")
  const ordered = [...candidates].sort((a, b) => rank(b.quality) - rank(a.quality)
    || Number(b.codec === "h264") - Number(a.codec === "h264") || (b.bitrate || 0) - (a.bitrate || 0))
  if (preferred !== "adapt") {
    const target = rank(preferred)
    const exact = (source: MediaSource) => target ? rank(source.quality) === target : source.quality?.toLowerCase() === preferred
    return [...ordered.filter(exact), ...ordered.filter(source => !exact(source))]
  }
  const limit = Number(config.video_size_limit_mb || 100) * 1024 * 1024
  const fits = ordered.filter(source => source.sizeBytes && source.sizeBytes <= limit)
  if (fits.length) return [...fits, ...ordered.filter(source => !fits.includes(source))]
  const known = ordered.filter((source): source is MediaSource & { sizeBytes: number } => Boolean(source.sizeBytes)).sort((a, b) => a.sizeBytes - b.sizeBytes)
  return [...known, ...ordered.filter(source => !source.sizeBytes)]
}

export function staticImageUrls(...candidates: unknown[]): string[] {
  return [...new Set(candidates.flatMap(mediaUrls))].filter(value => {
    let normalized = value;
    try { normalized = decodeURIComponent(value); } catch {}
    try {
      const url = new URL(normalized);
      if (/\.(?:heic|heif)$/iu.test(url.pathname)) return false;
      for (const [key, value] of url.searchParams) {
        if (!/^(?:fmt|format|image[_-]?format|file[_-]?format|type|image[_-]?type|mime(?:[_-]?type)?|content[_-]?type)$/iu.test(key)) continue;
        if (/^(?:heic|heif)$/iu.test(value.trim()) || /^image\/(?:x-)?(?:heic|heif)(?:\s*;|$)/iu.test(value.trim()) || /\.(?:heic|heif)$/iu.test(value.trim())) return false;
      }
      return true;
    } catch { return false; }
  });
}

function articleBlocks(info: WireArticle, warnings: string[]) {
  const content = jsonObject<ArticleContent>(info.article_content)
  const fe = jsonObject<ArticleImages>(info.fe_data)
  const images = Array.isArray(fe.image_list) ? fe.image_list.filter(isObject) : []
  const replacements = new Map(images.map(image => [image.markdown_url, staticImageUrls(image.ai_high_image_url, image.high_image_url, image.origin_image_url, image.markdown_url)]))
  const blocks: ArticleBlock[] = []
  const markdown = typeof content.markdown === "string" ? content.markdown : ""
  if (markdown) {
    const expression = /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)(?:[^)]*)\)/g
    let offset = 0
    for (const match of markdown.matchAll(expression)) {
      const text = plainText(markdown.slice(offset, match.index))
      if (text) blocks.push({ type: "text", text })
      const urls = staticImageUrls(replacements.get(match[2]), match[2])
      if (urls.length) blocks.push({ type: "image", urls, caption: match[1] })
      offset = match.index + match[0].length
    }
    const text = plainText(markdown.slice(offset))
    if (text) blocks.push({ type: "text", text })
  } else {
    const nodes = content.blocks || content.body || content.content
    const visit = (node: unknown, depth = 0): void => {
      if (depth > 12 || !node) return
      if (Array.isArray(node)) { for (const item of node) visit(item, depth + 1); return }
      if (typeof node === "string") { const text = plainText(node); if (text) blocks.push({ type: "text", text }); return }
      if (typeof node !== "object") return
      const { url_list, image, url, src, type, tag, text, children, content, body } = node as ArticleNode
      const urls = staticImageUrls(url_list, image?.url_list, url, src)
      if (urls.length && /image|img|picture/.test(String(type || tag || ""))) blocks.push({ type: "image", urls })
      else if (typeof text === "string") visit(text, depth + 1)
      else visit(children || content || body, depth + 1)
    }
    visit(nodes)
    if (!blocks.length) {
      warnings.push($t("services.douyin.model.text_627d2c0d56"))
      if (typeof info.article_content === "string" && !Object.keys(content).length) visit(info.article_content)
      for (const image of images) {
        const urls = staticImageUrls(image.ai_high_image_url, image.high_image_url, image.origin_image_url, image.markdown_url)
        if (urls.length) blocks.push({ type: "image", urls })
      }
    }
  }
  return { blocks, cover: staticImageUrls(content.head_poster_list)[0], markdown }
}

function videoCover(video?: WireVideo) {
  for (const field of [video?.origin_cover, video?.cover_original_scale, video?.cover, video?.animated_cover]) {
    const urls = staticImageUrls(field)
    if (urls.length) return urls.find(url => !/(?:^|[~:_/-])(?:thumb|[1-3]?\d{2}x[1-3]?\d{2})(?:[.?:_/-]|$)/iu.test(url)) ?? urls[0]
  }
}

export function normalizeDouyinWork(detail: AwemeDetail, { source = "web", expectedId }: NormalizeOptions = {}) {
  const id = douyinWorkId(detail?.aweme_id)
  if (!id || expectedId && id !== expectedId) throw new DouyinError("invalid_detail", $t("services.douyin.model.text_2e903c4bb5"))
  const warnings = source === "ssr" ? [$t("services.douyin.model.text_b7d0bb226e")] : []
  const images = Array.isArray(detail.images) ? detail.images : []
  const articleInfo = isObject(detail.article_info) ? detail.article_info : undefined
  const isArticle = detail.aweme_type === 163 || Boolean(articleInfo)
  const media = images.map((entry, index): MediaItem => {
    const image: WireImage = isObject(entry) ? entry : {}
    const ownUrls = mediaUrls(image)
    const cover = [image.video?.cover, image.video?.origin_cover].find(candidate => staticImageUrls(candidate).length)
    const urls = ownUrls.length ? ownUrls : staticImageUrls(cover)
    const dimensions = ownUrls.length ? image : isObject(cover) ? cover : image
    const motion = videoSources(image.video || {})
    const type = image.clip_type === 4 && motion.length ? "video" : motion.length || image.clip_type === 5 ? "live_photo" : "image"
    if (!urls.length && !motion.length) warnings.push($t("services.douyin.model.text_a8a80c974c", { "value1": index + 1 }))
    if ((type === "live_photo" || image.clip_type === 4) && !motion.length) warnings.push($t("services.douyin.model.text_8118ce59de", { "value1": index + 1 }))
    const stickers = imageStickers(detail.interaction_stickers, image.interaction_stickers, index)
    const assetId = typeof image.uri === "string" && /^[a-zA-Z0-9_/.~-]{1,240}$/u.test(image.uri) ? image.uri : undefined
    return { index: index + 1, type, urls, sources: motion, ...(assetId ? { assetId } : {}),
      width: positive(dimensions.width), height: positive(dimensions.height),
      ...(stickers.length ? { stickers } : {}) }
  })
  const article = isArticle ? articleBlocks(articleInfo || {}, warnings) : undefined
  const sources = isArticle || images.length ? [] : videoSources(detail.video || {})
  const type = isArticle ? "article" : images.length ? (media.some(item => item.type === "live_photo") ? "live_photo" : "gallery") : "video"
  if (type === "video") media.push({ index: 1, type: "video", sources, urls: [] })
  if (article) {
    media.splice(0, media.length, ...article.blocks.filter(block => block.type === "image").map((block, index) => ({ ...block, index: index + 1, sources: [] })))
    const description = plainText(detail.desc)
    if (!article.blocks.length && description) article.blocks.push({ type: "text", text: description })
    if (!article.blocks.length) throw new DouyinError("no_media", $t("services.douyin.model.text_b4c633ad0f"))
  }
  if ((type === "video" && !sources.length) || (type !== "video" && !isArticle && !media.some(item => item.urls.length || item.sources.length))) {
    throw new DouyinError("no_media", $t("services.douyin.model.text_2f9401e5b2"))
  }
  const author = detail.author || {}
  const statistics = detail.statistics || {}
  const createdAt = positive(detail.create_time)
  const title = [articleInfo?.article_title, detail.preview_title, detail.item_title, detail.desc].map(plainText).find(Boolean) || $t("services.douyin.model.text_d3da49380e", { "id": id })
  const owner = plainText(author.nickname)
  return {
    platform: "douyin" as const, id, type, title, desc: plainText(detail.desc), owner,
    author: { id: String(author.uid || ""), secUid: author.sec_uid || "", name: owner, avatar: staticImageUrls(author.avatar_thumb)[0] },
    cover: article?.cover || videoCover(detail.video) || staticImageUrls(...media.map(item => item.urls))[0] || "",
    url: `https://www.douyin.com/${isArticle ? "article" : images.length ? "note" : "video"}/${id}`,
    createdAt, duration: (positive(detail.video?.duration || detail.duration) || 0) / 1000,
    publication: workPublication(detail), notices: workNotices(detail),
    stat: { like: count(statistics.digg_count), reply: count(statistics.comment_count), favorite: count(statistics.collect_count), share: count(statistics.share_count), view: count(statistics.play_count) },
    music: detail.music ? { id: String(detail.music.id || ""), title: detail.music.title || "", author: [detail.music.original_musician_display_name, detail.music.owner_nickname, detail.music.author].map(plainText).find(Boolean) || "", urls: mediaUrls(detail.music.play_url), cover: staticImageUrls(detail.music.cover_large)[0] } : undefined,
    collection: detail.mix_info ? { id: String(detail.mix_info.mix_id || ""), title: detail.mix_info.mix_name || "" } : undefined,
    isCollection: detail.is_slides === true, media, sources, article, source, warnings,
  }
}

export type DouyinWork = ReturnType<typeof normalizeDouyinWork>
