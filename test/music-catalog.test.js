import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createTranslator } from "../../../packages/i18n/index.ts"
import catalog from "../i18n/zh-CN.json"
import { CommandRegistry } from "../../../lib/commands.ts"
import { createMusicCommands } from "../services/music/command.ts"
import { musicCatalogAction } from "../services/music/catalog-command.ts"
import { recommendationDate } from "../services/music/catalog.ts"
import { MusicService } from "../services/music/service.ts"
import { saveMusicAccount } from "../services/music/accounts.ts"
import { TuneWeaveService } from "../services/tuneweave/service.ts"

const $t = createTranslator("media", catalog.messages)
const text = key => $t(`services.music.catalog.${key}`)
const context = { message_type: "group", self_id: 99, user_id: 42, group_id: 77, reply: async () => true }
const item = (platform, id, name) => ({ platform, id, ref: `${platform}:${id}`, name })
const page = (offset, next_offset = null, total = null) => ({ offset, limit: 10, has_more: next_offset !== null, next_offset, total })
const open = api => async () => ({ api, defaultPlatform: "netease", timeoutMs: 120000 })

test("catalogue parsing accepts native controls and validates calendar dates", () => {
  expect(musicCatalogAction("#歌手歌曲 netease:6452 最新")).toEqual({ kind: "tracks", ref: "netease:6452", order: "time" })
  expect(musicCatalogAction("#歌手专辑 qq:0025NhlN2yWrP4 热门 类型11")).toEqual({ kind: "albums", ref: "qq:0025NhlN2yWrP4", order: "hot", albumType: 11 })
  expect(musicCatalogAction("#歌手专辑 qq:artist 最新 最新")).toEqual({ kind: "invalid", scope: "artist" })
  expect(musicCatalogAction("#歌手歌曲 https://example.test/artist")).toEqual({ kind: "invalid", scope: "artist" })
  expect(musicCatalogAction("#歌手搜索 咪咕 示例歌手")).toEqual({ kind: "artists", platform: "migu", keyword: "示例歌手" })
  expect(recommendationDate("2024-02-29")).toBe(true)
  expect(recommendationDate("2026-02-29")).toBe(false)
  expect(recommendationDate("0000-01-01")).toBe(false)
  expect(recommendationDate("2026-04-31")).toBe(false)
})

test("artist search and catalogues consume real envelopes and sparse cursors without music credentials or audio", async () => {
  const requests = []
  const service = new TuneWeaveService({ config: { api_url: "http://catalog.fixture.invalid" }, async fetch(address, options) {
    const url = new URL(address)
    const offset = Number(url.searchParams.get("offset"))
    const route = decodeURIComponent(url.pathname)
    requests.push({ route, params: Object.fromEntries(url.searchParams) })
    expect(options.method).toBe("GET")
    expect(options.redirect).toBe("error")
    expect(options.headers).toEqual({})
    expect(url.searchParams.has("account")).toBe(false)
    let result
    if (route === "/v1/search") {
      expect(url.searchParams.get("type")).toBe("artist")
      result = [{ type: "artist", data: item("qq", "artist123", "合成歌手") }]
    } else {
      expect(["/v1/artists/qq:artist123/tracks", "/v1/artists/qq:artist123/albums"]).toContain(route)
      expect(url.searchParams.get("order")).toBe("time")
      if (route.endsWith("/albums")) expect(url.searchParams.get("album_type")).toBe("11")
      result = [item("qq", `work${offset}`, offset === 0 ? "第一页元数据" : "第二页元数据")]
    }
    return Response.json({ ok: true, data: result, meta: { platform: "qq", pagination: page(offset, offset === 0 ? 17 : null) } })
  } })
  const commands = createMusicCommands({ openMusic: open(new MusicService({ tuneweave: service })) })
  const registry = new CommandRegistry()
  registry.registerModule({ name: "@lotus-yunzai/media", commands: {}, fallback: commands.fallback, fallbackFeatures: commands.features })
  try {
    expect(await registry.dispatchFallback({ ...context, msg: "#歌手搜索 QQ 合成" }, () => false, () => false)).toBeUndefined()
    expect(requests).toEqual([])
    expect(await commands.fallback("#歌手搜索 QQ 合成", context)).toContain("qq:artist123")
    expect(await commands.fallback("#歌手歌曲 qq:artist123 最新", context)).toContain("第一页元数据")
    expect(await commands.fallback("#歌手目录下一页", { ...context, user_id: 43 })).toBe(text("noSession"))
    expect(await commands.fallback("#歌手目录下一页", { ...context, self_id: 100 })).toBe(text("noSession"))
    expect(await commands.fallback("#歌手目录下一页", { ...context, adapter: "milky" })).toBe(text("noSession"))
    expect(await commands.fallback("#歌手目录下一页", context)).toContain("第二页元数据")
    expect(requests.at(-1).params.offset).toBe("17")
    expect(await commands.fallback("#歌手目录下一页", context)).toBe(text("noNext"))
    expect(await commands.fallback("#歌手目录上一页", context)).toContain("第一页元数据")
    expect(requests.at(-1).params.offset).toBe("0")
    expect(await commands.fallback("#歌手专辑 qq:artist123 最新 类型11", context)).toContain("第一页元数据")
    expect(await commands.fallback("#歌手目录下一页", context)).toContain("第二页元数据")
    expect(requests.at(-1).params).toMatchObject({ order: "time", album_type: "11", offset: "17" })
    expect(await commands.fallback("#歌手目录上一页", { ...context, isDelegated: true })).toBeUndefined()
    expect(requests.some(request => /stream|download|lyrics/u.test(request.route))).toBe(false)
  } finally { await commands.dispose() }
})

test("artist controls respect each provider and reject malformed pages without replacing the last cursor", async () => {
  let invalid = false
  const requests = []
  const api = new MusicService({ tuneweave: { async request(route, options) {
    const url = new URL(route, "https://fixture.invalid")
    requests.push(url)
    expect(options.accountSelection).toEqual({ platform: "migu" })
    expect(url.searchParams.get("order")).toBe("platform_default")
    const offset = Number(url.searchParams.get("offset"))
    return { data: [item(invalid ? "qq" : "migu", "12", "元数据")], pagination: page(offset, offset === 0 ? 10 : null) }
  } } })
  const commands = createMusicCommands({ openMusic: open(api) })
  try {
    expect(await commands.fallback("#歌手歌曲 migu:12 热门", context)).toBe(text("unsupportedOrder"))
    expect(await commands.fallback("#歌手专辑 netease:12 最新", context)).toBe(text("unsupportedFilter"))
    expect(await commands.fallback("#歌手专辑 netease:12 类型1", context)).toBe(text("unsupportedFilter"))
    expect(requests).toEqual([])
    expect(await commands.fallback("#歌手歌曲 migu:12", context)).toContain("migu:12")
    invalid = true
    expect(await commands.fallback("#歌手目录下一页", context)).toBe(text("invalidResult"))
    invalid = false
    expect(await commands.fallback("#歌手目录下一页", context)).toContain("migu:12")
    expect(requests.at(-1).searchParams.get("offset")).toBe("10")
  } finally { await commands.dispose() }
})

test("historical recommendations use the verified owner's explicit account and reject unavailable dates and rebinding", async () => {
  const root = await mkdtemp(join(tmpdir(), "lotus-history-catalog-"))
  const accountsFile = join(root, "music.yaml")
  const original = { alias: "lotus-nep-42", uid: "441", owner: 42, credential: "twc1_fixture" }
  const requests = []
  let accountSelected = true
  let returnedDate = "2026-12-12"
  let afterRead
  const api = new MusicService({ accountsFile, partnerAccountsFile: join(root, "partner.json"), tuneweave: { async request(route, options) {
    const url = new URL(route, "https://fixture.invalid")
    requests.push(url)
    expect(options.accountSelection).toEqual({ platform: "netease", alias: original.alias })
    expect(options.credentials).toBeUndefined()
    expect(url.searchParams.get("platform")).toBe("netease")
    expect(url.searchParams.get("account")).toBe(original.alias)
    if (url.pathname === "/v1/account") return { accountSelected, data: { platform: "netease", account: original.alias, authenticated: true, user_id: original.uid } }
    if (url.pathname.endsWith("/dates")) return { accountSelected, data: { dates: [
      ...Array.from({ length: 12 }, (_, index) => `2026-12-${String(12 - index).padStart(2, "0")}`), "2026-12-12",
    ] } }
    expect(url.pathname).toBe("/v1/recommendations/tracks/history")
    expect(url.searchParams.get("date")).toBe("2026-12-12")
    await afterRead?.()
    const offset = Number(url.searchParams.get("offset"))
    return { accountSelected, data: [{ ...item("netease", String(12 + offset), "历史元数据"), extensions: { recommendation_date: returnedDate } }], pagination: page(offset, offset === 0 ? 10 : null) }
  } } })
  const commands = createMusicCommands({ openMusic: open(api) })
  const own = { ...context, message_type: "private", canManagePackages: true, privateCredentialSignal: new AbortController().signal }
  try {
    await saveMusicAccount("netease", original, { file: accountsFile })
    expect(await commands.fallback("#网易云历史日推", context)).toBe(text("privateRequired"))
    expect(await commands.fallback("#网易云历史日推", { ...own, user_id: 43 })).toBe(text("privateRequired"))
    expect(await commands.fallback("#网易云历史日推 2026-02-29", own)).toBe(text("invalidDate"))
    expect(requests).toEqual([])
    expect(await commands.fallback("#网易云历史日推", own)).toContain("2026-12-12")
    expect(await commands.fallback("#历史日推下一页", own)).toContain("2026-12-02")
    expect(await commands.fallback("#历史日推下一页", own)).toBe(text("noNext"))
    expect(await commands.fallback("#历史日推上一页", own)).toContain("2026-12-12")
    expect(await commands.fallback("#网易云历史日推 2026-12-13", own)).toBe(text("dateUnavailable"))
    expect(requests.some(url => url.pathname === "/v1/recommendations/tracks/history")).toBe(false)
    expect(await commands.fallback("#网易云历史日推 2026-12-12", own)).toContain("netease:12")
    expect(await commands.fallback("#历史日推下一页", own)).toContain("netease:22")
    expect(await commands.fallback("#历史日推上一页", own)).toContain("netease:12")
    returnedDate = "2026-12-11"
    expect(await commands.fallback("#历史日推下一页", own)).toBe(text("invalidResult"))
    returnedDate = "2026-12-12"
    accountSelected = false
    expect(await commands.fallback("#网易云历史日推", own)).not.toContain("2026-12-12")
    accountSelected = true
    afterRead = () => saveMusicAccount("netease", { ...original, owner: 43, uid: "443" }, { file: accountsFile })
    expect(await commands.fallback("#历史日推下一页", own)).toBe(text("bindingChanged"))
    expect(requests.some(url => /stream|download|lyrics/u.test(url.pathname))).toBe(false)
  } finally { await commands.dispose(); await rm(root, { recursive: true, force: true }) }
})

test("returning to a prior page replaces stale forward cursors", async () => {
  const offsets = []
  let firstPageReads = 0
  const commands = createMusicCommands({ openMusic: open(new MusicService({ tuneweave: { async request(route) {
    const offset = Number(new URL(route, "https://fixture.invalid").searchParams.get("offset"))
    offsets.push(offset)
    const next = offset === 0 ? (++firstPageReads === 1 ? 17 : 18) : null
    return { data: [item("netease", "12", "目录")], pagination: page(offset, next) }
  } } })) })
  try {
    await commands.fallback("#歌手歌曲 netease:12", context)
    await commands.fallback("#歌手目录下一页", context)
    await commands.fallback("#歌手目录上一页", context)
    await commands.fallback("#歌手目录下一页", context)
    expect(offsets).toEqual([0, 17, 0, 18])
  } finally { await commands.dispose() }
})

test("history never exposes malformed private account files or arbitrary exception messages", async () => {
  const root = await mkdtemp(join(tmpdir(), "lotus-history-invalid-"))
  const accountsFile = join(root, "private.yaml")
  const api = new MusicService({ accountsFile, partnerAccountsFile: join(root, "partner.yaml"), tuneweave: { async request() { throw Error("No network expected") } } })
  const commands = createMusicCommands({ openMusic: open(api) })
  const own = { ...context, message_type: "private", canManagePackages: true, privateCredentialSignal: new AbortController().signal }
  try {
    await writeFile(accountsFile, "accounts:\n  netease: [\n    credential: twc1_SYNTHETIC_ONLY\n")
    const result = await commands.fallback("#网易云历史日推", own)
    expect(result).toBe(text("invalidResult"))
    expect(result).not.toContain("twc1_")
    expect(result).not.toContain(root)
    const failed = createMusicCommands({ openMusic: async () => { throw Error("Cookie=synthetic_private") } })
    try { expect(await failed.fallback("#歌手歌曲 netease:12", context)).toBe(text("invalidResult")) }
    finally { await failed.dispose() }
  } finally { await commands.dispose(); await rm(root, { recursive: true, force: true }) }
})

test.each(["disconnect", "replace", "dispose"])("%s stops late catalogue results", async scenario => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const lease = new AbortController()
  const commands = createMusicCommands({ openMusic: open(new MusicService({ tuneweave: { async request(route, { signal }) {
    if (route.includes("old")) { started.resolve(signal); await release.promise }
    return { data: [item("netease", "12", "目录元数据")], pagination: page(0) }
  } } })) })
  const event = { ...context, groupActivitySignal: lease.signal }
  const pending = commands.fallback("#歌手歌曲 netease:old", event)
  try {
    const active = await started.promise
    if (scenario === "disconnect") lease.abort()
    else if (scenario === "replace") expect(await commands.fallback("#歌手歌曲 netease:new", event)).toContain("目录元数据")
    else await commands.dispose()
    expect(active.aborted).toBe(true)
    release.resolve()
    expect(await pending).toEqual([])
  } finally { release.resolve(); await pending; await commands.dispose() }
})
