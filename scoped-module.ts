import { createBiliPgcPreview } from "./services/bilibili/pgc.ts";
import { scopedPartnerSlotDue } from "./services/music/partner-slot.ts";
import { createScopedOfficialVideo } from "./services/official-video/scoped.ts";
import { createOfficialVideoFeed } from "./services/official-video/feed.ts";
import { createBilibiliVideoCommands, biliFeatureNames } from "./services/bilibili/video-command.ts";
import { scopedSubscriptionRedis } from "./services/subscriptions/scoped-redis.ts";
import { subscriptionSession } from "./services/subscriptions/session.ts";
import { createBiliProvider } from "./services/subscriptions/bilibili/index.ts";
import { createWeiboProvider } from "./services/subscriptions/weibo/index.ts";
import { biliSubscriptionLogin } from "./services/subscriptions/bilibili/login.ts";
import { weiboSubscriptionLogin } from "./services/subscriptions/weibo/login.ts";
import { mediaMaintenanceAuthorized } from "./services/media/context.ts";
import type { GetSubscriptionRedis } from "./services/subscriptions/types.ts";
import { protocolBusinessSession } from "../../lib/protocol-business-session.ts";
import { createBilibiliLogin } from "./services/bilibili/login-command.ts";
import { BilibiliService } from "./services/bilibili/service.ts";
import { createScopedSubscriptions } from "./services/subscriptions/scoped.ts";
import type { SubscriptionProviders } from "./services/subscriptions/types.ts";
import type { makeDynamicMessages } from "./services/subscriptions/render.ts";
import { join } from "node:path";
import { isScopedBusinessIdentity, type ScopedBusinessIdentity } from "../../lib/scoped-business-identity.ts";
import type { AcquireRoleArchiveLock } from "@lotus-yunzai/storage";
import type { CommandModule, MessageFallbackContext } from "../../lib/commands.ts";
import type { ProtocolBusinessTaskHandler } from "../../lib/protocol-business-tasks.ts";
import { createMusicCommands } from "./services/music/command.ts";
import { MusicService } from "./services/music/service.ts";
import { TuneWeaveService } from "./services/tuneweave/service.ts";
import { loadGlobalConfig } from "./core/config/global.ts";
import { NeteasePartnerTask, type PartnerConfig } from "./services/music/partner-task.ts";
import { readPartnerLog } from "./services/music/partner-log.ts";

export interface ScopedMediaOptions {
  readonly profileScope: ScopedBusinessIdentity;
  readonly signal: AbortSignal;
  readonly lockFile: AcquireRoleArchiveLock;
  readonly loadConfig?: typeof loadGlobalConfig;
  readonly musicService?: MusicService;
  readonly bilibiliService?: BilibiliService;
  readonly fetch?: typeof globalThis.fetch;
  readonly providers?: SubscriptionProviders;
  readonly renderSubscription?: typeof makeDynamicMessages;
  readonly getRedis?: GetSubscriptionRedis;
}
/** Private media business is created separately from global maintenance and shared account sessions. */
export async function createScopedModule({ profileScope, signal: lifecycle, lockFile, loadConfig = loadGlobalConfig, fetch: request = globalThis.fetch, providers, renderSubscription, musicService, bilibiliService, getRedis = () => (globalThis as { redis?: ReturnType<GetSubscriptionRedis> }).redis }: ScopedMediaOptions): Promise<CommandModule & {
  protocolTasks: Readonly<Record<string, ProtocolBusinessTaskHandler>>; dispose(): Promise<void>;
}> {
  if (!isScopedBusinessIdentity(profileScope)) throw new DOMException("media-scope-invalid", "AbortError");
  await profileScope.verify();
  const stopped = new AbortController(), signal = AbortSignal.any([lifecycle, profileScope.signal, stopped.signal]);
  const root = join(profileScope.dataRoot, "media"), musicRoot = join(root, "music"), logs = join(musicRoot, "logs");
  const config = await loadConfig();
  await profileScope.verify();
  const transport: typeof fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    await profileScope.verify(); signal.throwIfAborted();
    const response = await request(input, { ...init, signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]) });
    await profileScope.verify(); signal.throwIfAborted(); return response;
  }, { preconnect: request.preconnect });
  const tuneweave = new TuneWeaveService({ config: config.tuneweave, fetch: transport });
  const api = musicService ?? new MusicService({ tuneweave, config: config.music, fetch: transport,
    accountsFile: join(musicRoot, "accounts.yaml"), partnerAccountsFile: join(musicRoot, "partner.yaml"), tasksDir: join(musicRoot, "tasks") });
  const createTask = () => new NeteasePartnerTask({ tuneweave, accounts: api.partner,
    stateFile: join(musicRoot, "partner-state.json"), legacyStateFiles: [], logDir: logs });
  const authorized = async () => { await profileScope.verify(); signal.throwIfAborted(); if (!profileScope.allows("host-maintenance")) throw new DOMException("media-owner-required", "AbortError"); };
  const music = createMusicCommands({ signal, profileScope, openMusic: async () => {
    await profileScope.verify(); return { api, defaultPlatform: typeof config.music.default_platform === "string" ? config.music.default_platform : "netease", timeoutMs: typeof config.music.session_timeout_ms === "number" ? config.music.session_timeout_ms : 120000 };
  }, privatePartner: { createTask, readLog: () => readPartnerLog(logs), enable: async (context, active) => {
    await authorized(); active.throwIfAborted();
    if (!context.protocolDelivery?.available || !await context.protocolDelivery.subscribe({ key: "media.partner", type: "media.partner", scope: "principal", intervalMs: 60_000, payload: {} })) throw new Error("media-partner-delivery-unavailable");
  } } });
  const privateRedis = scopedSubscriptionRedis(profileScope, getRedis);
  const owner = (context: MessageFallbackContext) => context.profileOwner === profileScope && mediaMaintenanceAuthorized(context);
  const biliCookies = subscriptionSession("bilibili", root, privateRedis), weiboCookies = subscriptionSession("weibo", root, privateRedis);
  const sources = providers ?? { bilibili: createBiliProvider({ fetch: transport, session: biliCookies }), weibo: createWeiboProvider({ fetch: transport, session: weiboCookies }) };
  const createBiliService = () => bilibiliService ?? new BilibiliService({ tuneweave, fetch: transport, tuneAccount: `lotus-bilibili-${profileScope.owner}`, accountFile: join(root, "bilibili", "account.yaml"), legacyAccountFiles: [], tasksDir: join(root, "bilibili", "tasks") });
  const biliLogin = createBilibiliLogin({ signal, profileScope, createService: createBiliService });
  const pgc = createBiliPgcPreview({ signal, fetcher: transport, playback: { cdnFetch: transport, taskRoot: join(root, "bilibili", "pgc-tasks") } });
  const video = createBilibiliVideoCommands({ signal, profileScope, createService: createBiliService, fetch: transport, getRedis: privateRedis, resolvedPgc: pgc.resolved });
  const cookieLogin = biliSubscriptionLogin({ signal, directory: root, lockFile, getRedis: privateRedis, owner, fetch: transport });
  const weiboLogin = weiboSubscriptionLogin({ signal, getRedis: privateRedis, session: weiboCookies, owner, fetch: transport });
  const officialVideo = createScopedOfficialVideo({ scope: profileScope, signal, lockFile, feed: createOfficialVideoFeed(transport) });
  const subscriptions = createScopedSubscriptions({ scope: profileScope, signal, lockFile, providers: sources, render: renderSubscription });
  const contextFor = (context: MessageFallbackContext) => context;
  return { name: "@lotus-yunzai/media", commands: {}, protocolTasks: {
    ...subscriptions.protocolTasks,
    ...officialVideo.protocolTasks,
    "media.partner": async task => {
      await authorized(); task.signal.throwIfAborted();
      const partner = config.netease_partner as PartnerConfig;
      if (!scopedPartnerSlotDue(partner.schedule, new Date(), partner.auto_catch_up === true) || await createTask().hasRunToday()) return;
      const report = await createTask().execute(config.netease_partner as PartnerConfig, "定时任务", { signal: AbortSignal.any([signal, task.signal]), once: true });
      await authorized();
      await task.notify([`Lotus-Yunzai · 网易云音乐合伙人`, ...('accounts' in report ? report.accounts : []).map(row => `${row.nickname}：${row.success} 成功，${row.fail} 失败`)].join("\n"));
    },
  }, fallbackFeatures: context => profileScope.current() ? [...subscriptions.features(context), ...music.features(contextFor(context)), ...video.features(context), ...(biliLogin.matches(context.normalizedMessage) || pgc.matches(context.normalizedMessage, context) ? biliFeatureNames : [])] : [], fallback: async (message, context) => {
    await profileScope.verify(); signal.throwIfAborted();
    if (context.profileOwner !== profileScope || !protocolBusinessSession(context)) return;
    if (/^#?(?:添加|订阅|开启|取消|删除|关闭)B站视频推送\s*$/iu.test(message) && context.reply_id !== undefined) {
      const author = await video.quotedAuthor(context);
      await profileScope.verify(); if (author) message += " " + author;
    }
    if (pgc.matches(message, context)) { const result = await pgc.fallback(message, context); await profileScope.verify(); signal.throwIfAborted(); return result; }
    const result = await biliLogin.fallback(message, context) ?? await cookieLogin(message, context) ?? await weiboLogin(message, context) ?? await officialVideo.fallback(message, context) ?? await subscriptions.fallback(message, context) ?? await music.fallback(message, contextFor(context)) ?? await video.fallback(message, context);
    await profileScope.verify(); signal.throwIfAborted(); return result;
  }, dispose: async () => { stopped.abort(); await Promise.all([music.dispose(), video.dispose()]); } };
}
