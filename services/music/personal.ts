import { isMusicOwner, type MusicOwner } from "./owner.ts";
import { createTranslator as createTextTranslator } from "../../../../packages/i18n/index.ts";
import messageCatalog from "../../i18n/zh-CN.json";
const $t = createTextTranslator("media", messageCatalog.messages);
import type { TuneWeaveQrProfile } from "../tuneweave/auth.ts"
import { readMusicAccounts, saveMusicAccount, type MusicAccount } from "./accounts.ts"
import type { MusicService, MusicStream, MusicTrack } from "./service.ts"

export type MusicCollection = "radio" | "daily" | "favorites"
type PrivatePlatform = "qq" | "netease"
const refreshPlatforms = ["netease", "qq", "kugou", "soda", "kuwo", "migu"] as const
export type RefreshPlatform = typeof refreshPlatforms[number]

export function canRefreshPublicMusic(platform: string): platform is RefreshPlatform {
  return refreshPlatforms.some(candidate => candidate === platform)
}
interface StoredBinding { platform: RefreshPlatform; alias: string; uid: string; owner?: MusicOwner; saved: MusicAccount }
interface Binding extends StoredBinding { owner: MusicOwner }
interface RefreshResult extends TuneWeaveQrProfile {
  caller_credential?: { value?: string; platform?: string }
  extensions?: { refreshed?: boolean }
}
interface Feed { shelves?: readonly { style?: number; niches?: readonly { cards?: readonly { kind?: string; id?: string; ref?: string }[] }[] }[] }
const refreshing = new Set<string>()

function loginRequired(platform: RefreshPlatform) {
  const message = platform === "kuwo" || platform === "migu"
    ? $t("services.music.personal.text_43c0bcd919")
    : $t("services.music.personal.text_7d822d1ef9")
  return Object.assign(new Error(message), { code: "authentication_required", platform })
}
function errorCode(error: unknown) { return error && typeof error === "object" && "code" in error ? error.code : undefined }
export function musicAuthenticationRequired(error: unknown, platform?: string) {
  return errorCode(error) === "authentication_required" &&
    (platform === undefined || (error !== null && typeof error === "object" && "platform" in error && error.platform === platform))
}

export async function recommendQqSong(api: MusicService, signal: AbortSignal) {
  const feed = await api.tuneweave.request<Feed>("/v1/recommendations/feed?platform=qq&direction=forward&page=1&loaded_count=0", { signal, redirect: "error" })
  const card = feed?.shelves?.filter(shelf => shelf.style === 1).flatMap(shelf => shelf.niches ?? [])
    .flatMap(niche => niche.cards ?? []).find(card => card.kind === "track" && /^[1-9]\d{0,21}$/u.test(card.id ?? "") && card.ref === `qq:${card.id}`)
  if (!card?.id || !card.ref) return
  const track = await api.tuneweave.request<MusicTrack>(`/v1/tracks/${encodeURIComponent(card.ref)}`, { signal, redirect: "error" })
  if (!isQqTrack(track) || (String(track.id) !== card.id && track.extensions?.numeric_id !== card.id)) {
    throw new Error($t("services.music.personal.text_d1e65d60d2"))
  }
  return track
}

function isQqTrack(track: MusicTrack | undefined): track is MusicTrack {
  return Boolean(track?.platform === "qq" && /^(?:qq:)[A-Za-z0-9]{1,32}$/u.test(track.ref) && track.ref === `qq:${track.id}` && track.name?.trim())
}

function checkStream(track: MusicTrack, stream: MusicStream) {
  if (!stream?.url || stream.trial || stream.resolved_platform !== track.platform ||
      stream.origin_track !== track.ref || stream.resolved_track !== track.ref) throw new Error($t("services.music.personal.text_46bac6f803"))
  return stream
}

function streamRoute(track: MusicTrack, api: MusicService) {
  return `/v1/tracks/${encodeURIComponent(track.ref)}/stream?${new URLSearchParams({ quality: api.config.quality, fallback: "false", unblock: "false" })}`
}

export async function openPublicQqStream(api: MusicService, track: MusicTrack, signal: AbortSignal) {
  return checkStream(track, await api.tuneweave.request<MusicStream>(streamRoute(track, api), { signal, redirect: "error" }))
}

async function binding(api: MusicService, platform: RefreshPlatform, owner: MusicOwner, signal: AbortSignal): Promise<Binding> {
  signal.throwIfAborted()
  const accounts = await readMusicAccounts(api.accountsFile).catch(() => { throw new Error($t("services.music.personal.text_692889de95")) })
  const saved = accounts[platform]
  const uid = String(saved?.uid ?? "")
  if (!saved?.alias || !/^[A-Za-z0-9_-]{1,128}$/u.test(saved.alias) || !/^[A-Za-z0-9_-]{1,128}$/u.test(uid) ||
      (saved.owner !== owner && !(platform === "netease" && saved.owner === undefined && saved.alias === `lotus-nep-${owner}`))) throw loginRequired(platform)
  signal.throwIfAborted()
  return { platform, alias: saved.alias, uid, owner, saved }
}

async function assertCurrent(api: MusicService, expected: StoredBinding, signal: AbortSignal) {
  signal.throwIfAborted()
  const actual = expected.owner === undefined ? (await readMusicAccounts(api.accountsFile))[expected.platform]
    : (await binding(api, expected.platform, expected.owner, signal)).saved
  signal.throwIfAborted()
  if (!actual || actual.alias !== expected.alias || actual.uid !== expected.saved.uid || actual.owner !== expected.saved.owner ||
      actual.credential !== expected.saved.credential) {
    throw new Error($t("services.music.personal.text_a5426976e6"))
  }
}

async function accountRequest<T>(api: MusicService, expected: Binding, route: string, signal: AbortSignal) {
  const target = `${route}${route.includes("?") ? "&" : "?"}account=${encodeURIComponent(expected.alias)}`
  const response = await api.tuneweave.request<T>(target, { signal, redirect: "error",
    accountSelection: { platform: expected.platform, alias: expected.alias } })
  signal.throwIfAborted()
  if (!response.accountSelected) throw new Error($t("services.music.personal.text_332b954191"))
  return response.data
}

async function verify(api: MusicService, expected: Binding, signal: AbortSignal) {
  const profile = await accountRequest<TuneWeaveQrProfile>(api, expected, `/v1/account?platform=${expected.platform}`, signal)
  if (profile?.platform !== expected.platform || profile.account !== expected.alias ||
      profile.user_id != null && String(profile.user_id) !== expected.uid) throw new Error($t("services.music.personal.text_8ea41cb434"))
  if (profile.authenticated === false) throw loginRequired(expected.platform)
  if (profile.authenticated !== true || String(profile.user_id) !== expected.uid) throw new Error($t("services.music.personal.text_8ea41cb434"))
  await assertCurrent(api, expected, signal)
  return profile
}

async function refreshMusicBinding(api: MusicService, expected: StoredBinding, signal: AbortSignal,
  mode: "both" | "server" = "both") {
  const key = JSON.stringify([api.tuneweave.config.api_url, api.accountsFile, expected.platform])
  if (refreshing.has(key)) throw new Error($t("services.music.personal.text_09307791c2"))
  refreshing.add(key)
  try { return await renew(api, expected, signal, mode) }
  finally { refreshing.delete(key) }
}

export async function refreshPublicMusicAccount(api: MusicService, platform: RefreshPlatform, saved: MusicAccount, signal: AbortSignal) {
  const { alias, credential } = saved
  const uid = String(saved.uid ?? "")
  const mode = credential?.startsWith("twc1_") ? "both" : "server"
  if (!alias || !/^[A-Za-z0-9_-]{1,128}$/u.test(alias) || !/^[A-Za-z0-9_-]{1,128}$/u.test(uid) ||
      mode === "server" && (platform !== "netease" || credential)) throw loginRequired(platform)
  return refreshMusicBinding(api, { platform, alias, uid, saved }, signal, mode)
}

export async function refreshOwnMusicAccount(api: MusicService, platform: RefreshPlatform, owner: MusicOwner, signal: AbortSignal,
  selection?: { alias: string; uid: string; credential?: string }) {
  const current = await binding(api, platform, owner, signal)
  if (selection && (current.alias !== selection.alias || current.uid !== selection.uid ||
      selection.credential !== undefined && current.saved.credential !== selection.credential)) throw new Error($t("services.music.personal.text_a5426976e6"))
  return refreshMusicBinding(api, current, signal)
}

async function renew(api: MusicService, expected: StoredBinding, signal: AbortSignal, mode: "both" | "server") {
  const { platform } = expected
  const credential = expected.saved.credential
  if (mode === "both" && !credential?.startsWith("twc1_")) throw loginRequired(platform)
  await assertCurrent(api, expected, signal)
  let updatedCredential: string | undefined
  const { data, accountSelected } = await api.tuneweave.request<RefreshResult>("/v1/auth/session/refresh", { method: "POST", signal,
    redirect: "error", body: { platform, account: expected.alias, credential_mode: mode },
    ...(mode === "both" && credential && { credentials: [credential] }),
    accountSelection: { platform, alias: expected.alias },
    onCredentialUpdates(updates) {
      const selected = updates.filter(update => update.platform === platform)
      if (selected.length === 1 && selected[0]?.credential.startsWith("twc1_")) updatedCredential = selected[0].credential
    },
  }).catch(async error => {
    // These providers can confirm a credential rotation before a later step fails.
    if ((platform === "kugou" || platform === "soda") && updatedCredential &&
        !musicAuthenticationRequired(error) && errorCode(error) !== "conflict") {
      await assertCurrent(api, expected, signal)
      await saveMusicAccount(platform, { credential: updatedCredential }, { file: api.accountsFile, expected: expected.saved, signal })
    }
    throw error
  })
  if (!accountSelected || data?.platform !== platform || data.account !== expected.alias ||
      data.user_id != null && String(data.user_id) !== expected.uid) throw new Error($t("services.music.personal.text_8ea41cb434"))
  if (data.authenticated === false) throw loginRequired(platform)
  if (data.authenticated !== true || String(data.user_id) !== expected.uid) throw new Error($t("services.music.personal.text_8ea41cb434"))
  await assertCurrent(api, expected, signal)
  if (mode === "server") return data
  if (data.caller_credential?.platform !== platform || !data.caller_credential.value?.startsWith("twc1_")) {
    throw new Error($t("services.music.personal.text_8ea41cb434"))
  }
  const saved = await saveMusicAccount(platform, { credential: data.caller_credential.value }, { file: api.accountsFile, expected: expected.saved, signal })
    .catch(() => { throw new Error($t("services.music.personal.text_f6a2e27b7c")) })
  if (!saved) {
    throw new Error($t("services.music.personal.text_dab2f27db4"))
  }
  return data
}

export async function ownMusicStatus(api: MusicService, platform: PrivatePlatform, owner: MusicOwner, signal: AbortSignal) {
  return verify(api, await binding(api, platform, owner, signal), signal)
}

async function withQqRenewal<T>(api: MusicService, expected: Binding, signal: AbortSignal,
  action: (account: Binding) => Promise<T>) {
  await assertCurrent(api, expected, signal)
  try {
    return { result: await action(expected), binding: expected, renewed: false }
  } catch (error) {
    // Only QQ routes are passed here. Older responses can omit platform.
    if (!musicAuthenticationRequired(error) ||
        error && typeof error === "object" && "platform" in error && error.platform !== undefined && error.platform !== "qq") throw error
    const profile = await refreshMusicBinding(api, expected, signal)
    const current = await binding(api, "qq", expected.owner, signal)
    if (current.alias !== expected.alias || current.uid !== expected.uid ||
        current.saved.credential !== profile.caller_credential?.value) throw new Error($t("services.music.personal.text_a5426976e6"))
    return { result: await action(current), binding: current, renewed: true }
  }
}

export async function readQqCollection(api: MusicService, kind: MusicCollection, owner: MusicOwner, page: number, signal: AbortSignal) {
  const expected = await binding(api, "qq", owner, signal)
  const limit = kind === "radio" ? 5 : kind === "daily" || page === 0 ? 30 : 10
  const offset = kind === "favorites" ? Math.max(0, page - 1) * limit : 0
  const route = kind === "radio" ? "/v1/recommendations/tracks?platform=qq&source=personalized&limit=5" :
    kind === "daily" ? `/v1/playlists/${encodeURIComponent("qq:dir:202")}/tracks?limit=${limit}&offset=0` :
      `/v1/account/favorites/tracks?platform=qq&limit=${limit}&offset=${offset}`
  const result = await withQqRenewal(api, expected, signal, async current => {
    await verify(api, current, signal)
    const items = await accountRequest<MusicTrack[]>(api, current, route, signal)
    await verify(api, current, signal)
    if (!Array.isArray(items) || items.some(item => !isQqTrack(item))) throw new Error($t("services.music.personal.text_bec2fd50c1"))
    return items.slice(0, limit)
  })
  return { tracks: result.result, binding: result.binding }
}

export async function prepareOwnQqTrack(api: MusicService, expected: Binding, track: MusicTrack, signal: AbortSignal,
  onPreparing: () => Promise<void>) {
  let announced = false
  const prepared = await withQqRenewal(api, expected, signal, async current => {
    await verify(api, current, signal)
    const stream = checkStream(track, await accountRequest<MusicStream>(api, current, streamRoute(track, api), signal))
    await verify(api, current, signal)
    if (!announced) {
      announced = true
      await onPreparing()
    }
    const media = await api.prepareStream(track, stream, { signal })
    try {
      await verify(api, current, signal)
      return media
    } catch (error) {
      await api.cleanup(media)
      throw error
    }
  })
  let current = prepared.binding
  let renewed = prepared.renewed
  return { media: prepared.result, async verifyDelivery() {
    if (renewed) {
      await verify(api, current, signal)
      return
    }
    const checked = await withQqRenewal(api, current, signal, account => verify(api, account, signal))
    current = checked.binding
    renewed = checked.renewed
  } }
}

export async function verifyQqSelection(api: MusicService, expected: Binding, signal: AbortSignal) {
  await verify(api, expected, signal)
}
