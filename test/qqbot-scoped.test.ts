import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProfileStore } from "@lotus-yunzai/account";
import { issueScopedBusinessIdentity } from "../../../lib/scoped-business-identity.ts";
import { protocolConversationKey, type ProtocolIncomingMessage } from "../../../lib/adapters/optional-protocol.ts";
import type { MessageFallbackContext } from "../../../lib/commands.ts";
import { lockFile } from "../../../lib/file-lock.ts";
import { createScopedSubscriptions } from "../services/subscriptions/scoped.ts";
import type { DynamicPost, SubscriptionProvider } from "../services/subscriptions/types.ts";
import { MusicService } from "../services/music/service.ts";
import { TuneWeaveService } from "../services/tuneweave/service.ts";
import { findOwnedNeteaseAccount } from "../services/music/netease-account.ts";

async function fixture(run: (root: string, scope: ReturnType<typeof issueScopedBusinessIdentity>, context: MessageFallbackContext, revoke: () => void) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "media-opaque-")), lifecycle = new AbortController(); let current = true;
  const owner = "qqbot_" + "a".repeat(64), profileScope = createProfileStore(root, { scopedOwner: owner, current: () => current });
  const message: ProtocolIncomingMessage = { scope: { adapter: "qqbot", instance: "test", account: "opaque-bot" }, conversation: { kind: "private", id: "opaque-user" }, actor: "opaque-user", messageId: "m1", parts: [] };
  const scope = issueScopedBusinessIdentity({ protocolActor: message.actor, authRevision: "fixture", realmKey: "b".repeat(64), principal: "a".repeat(64), conversationKey: protocolConversationKey(message), store: profileScope, dataRoot: root, storageOwnerKey: owner, current: () => current, signal: lifecycle.signal, permissions: ["host-maintenance"] });
  const context = { profileOwner: scope, protocolMessage: message, message_type: "private", isMaster: false, isBotMaster: () => false, normalizedMessage: "", reply: async () => true } as MessageFallbackContext;
  try { await run(root, scope, context, () => { current = false; scope.current(); }); }
  finally { lifecycle.abort(); await rm(root, { recursive: true, force: true }); }
}

test("scoped subscriptions save only private routes, baseline history, dispatch new posts once and stop after revocation", () => fixture(async (root, scope, context, revoke) => {
  let posts: DynamicPost[] = [{ id: "old", uid: "123", author: "作者", createdAt: 1, type: "text", content: "old", url: "https://t.bilibili.com/123", images: [] }];
  const tasks: unknown[] = [], notices: unknown[] = [];
  const provider: SubscriptionProvider = { id: "bilibili", label: "B站", typeNames: { text: "图文" }, profile: async uid => ({ uid, name: "作者" }), fetchPosts: async () => posts };
  const module = createScopedSubscriptions({ scope, signal: scope.signal, lockFile, providers: { bilibili: provider }, render: async (_provider, post) => [post.content] });
  const event = { ...context, protocolDelivery: { available: true, subscribe: async (task: unknown) => { tasks.push(task); return true; }, unsubscribe: async () => true } };
  expect(await module.fallback("#订阅B站推送 123", event)).toContain("已更新");
  expect(tasks).toHaveLength(1);
  expect(await module.fallback("#B站推送列表", event)).toContain("123：作者");
  const file = join(root, "media", "subscriptions.json");
  const saved = JSON.parse(await readFile(file, "utf8"));
  expect(saved.routes[0].seen).toEqual(["old"]);
  const payload = (tasks[0] as { payload: unknown }).payload;
  const request = { payload, signal: scope.signal, notify: async (value: unknown) => { notices.push(value); return { status: "accepted" as const, messageId: "receipt" }; } };
  await module.protocolTasks["media.subscription"](request);
  expect(notices).toEqual([]);
  posts = [...posts, { ...posts[0]!, id: "new", createdAt: 2, content: "new" }];
  await module.protocolTasks["media.subscription"](request);
  await module.protocolTasks["media.subscription"](request);
  expect(notices).toEqual([["new"]]);
  expect(await module.fallback("#取消B站推送 123", event)).toContain("已取消");
  expect(JSON.parse(await readFile(file, "utf8")).routes).toEqual([]);
  revoke();
  await expect(module.fallback("#订阅B站推送 123", event)).rejects.toMatchObject({ name: "AbortError" });
  expect(tasks).toHaveLength(1);
}));

test("opaque music login uses a private TuneWeave alias and real local account bindings without numeric conversion", () => fixture(async (root, scope) => {
  const calls: string[] = [], owner = scope.owner as `qqbot_${string}`, alias = `lotus-nep-${owner}`;
  const tuneweave = { config: { api_url: "http://fixture.invalid" }, requireReady: async () => {}, request: async (path: string, options?: { body?: unknown }) => {
    calls.push(path);
    if (path === "/v1/auth/qr") { expect(options?.body).toMatchObject({ account: alias }); return { transaction_id: "qr", url: "https://music.163.com/fixture" }; }
    expect(path).toBe("/v1/auth/qr/qr");
    return { state: "confirmed", profile: { authenticated: true, platform: "netease", account: alias, user_id: "1001", nickname: "fixture" } };
  } } as unknown as TuneWeaveService;
  const api = new MusicService({ tuneweave, accountsFile: join(root, "media", "music", "accounts.yaml"), partnerAccountsFile: join(root, "media", "music", "partner.yaml") });
  const login = await api.createLogin("netease", owner, undefined, { signal: scope.signal });
  expect(await api.waitLogin(login, { signal: scope.signal })).toEqual({ ok: true });
  expect((await findOwnedNeteaseAccount(api, owner, scope.signal))?.owner).toBe(owner);
  expect(await findOwnedNeteaseAccount(api, "qqbot_" + "c".repeat(64) as `qqbot_${string}`, scope.signal)).toBeUndefined();
  expect(await readFile(join(root, "media", "music", "accounts.yaml"), "utf8")).toContain(owner);
  expect(calls).toHaveLength(2);
}));

test("scoped module construction performs no external request and recognizes native capability authorization without forged master flags", () => fixture(async (_root, scope, context, revoke) => {
  const { createScopedModule } = await import("../index.ts");
  let requests = 0;
  const request = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
    requests++; expect(new URL(String(input)).pathname).toBe("/v1/capabilities");
    return Response.json({ ok: true, data: [{ platform: "qq", registered: true, capabilities: ["qr_login"] }] });
  }, { preconnect: fetch.preconnect });
  const module = await createScopedModule({ profileScope: scope, signal: scope.signal, lockFile, fetch: request,
    loadConfig: async () => ({ tuneweave: { api_url: "http://127.0.0.1:19448" }, music: { default_platform: "qq", session_timeout_ms: 12000 }, netease_partner: {}, permissions: {} }) as unknown as Awaited<ReturnType<typeof import("../core/config/global.ts").loadGlobalConfig>> });
  try {
    expect(requests).toBe(0);
    expect(context.isMaster).toBe(false);
    expect(context.canManagePackages).toBeUndefined();
    expect(String(await module.fallback?.("#音乐登录", context))).toContain("请选择扫码平台");
    expect(requests).toBe(1);
    expect(await module.fallback?.("#音乐登录", { ...context, profileOwner: { ...scope } })).toBeUndefined();
    expect(requests).toBe(1);
    expect(await module.fallback?.("#音乐登录", { ...context, protocolMessage: { ...context.protocolMessage!, actor: "other-actor" } })).toBeUndefined();
    expect(requests).toBe(1);
    revoke();
    await expect(module.fallback?.("#音乐登录", context)).rejects.toMatchObject({ name: "AbortError" });
    expect(requests).toBe(1);
  } finally { await module.dispose(); }
}));

test("legacy cookie helpers are namespaced for the actual principal and cannot read global credentials", () => fixture(async (_root, scope, _context, revoke) => {
  const { scopedSubscriptionRedis } = await import("../services/subscriptions/scoped-redis.ts");
  const calls: unknown[][] = [];
  const source = { get: async (...args: unknown[]) => { calls.push(["get", ...args]); return null; }, mGet: async (...args: unknown[]) => { calls.push(["mGet", ...args]); return []; },
    set: async (...args: unknown[]) => { calls.push(["set", ...args]); return "OK"; }, eval: async (...args: unknown[]) => { calls.push(["eval", ...args]); return 1; }, pTTL: async (...args: unknown[]) => { calls.push(["pTTL", ...args]); return 1000; } } as unknown as import("../services/subscriptions/types.ts").SubscriptionRedis;
  const scoped = scopedSubscriptionRedis(scope, () => source)()!;
  expect(await scoped.get("Yz:yuki:bili:cookie")).toBeNull();
  await scoped.mGet(["cookie-1", "cookie-2"]);
  await scoped.set("cookie", "fixture");
  await scoped.eval("return 1", { keys: ["cookie", "lock"], arguments: ["fixture"] });
  expect(String(calls[0]?.[1])).toStartWith("lotus:media:principal:");
  expect(calls[0]?.[1]).not.toBe("Yz:yuki:bili:cookie");
  expect((calls[1]?.[1] as string[]).every(key => key.startsWith("lotus:media:principal:"))).toBe(true);
  expect(((calls[3]?.[2] as { keys: string[] }).keys).every(key => key.startsWith("lotus:media:principal:"))).toBe(true);
  revoke();
  await expect(scoped.set("cookie", "forbidden")).rejects.toMatchObject({ name: "AbortError" });
  expect(calls).toHaveLength(4);
}));

test("opaque author-video subscriptions use the existing latest-author provider instead of requiring QQ group destinations", () => fixture(async (_root, scope, context) => {
  let latest: DynamicPost = { id: "video-old", uid: "123", author: "作者", createdAt: 1, type: "DYNAMIC_TYPE_AV", content: "old", url: "https://www.bilibili.com/video/BV1fixture123", images: [] };
  let latestReads = 0;
  const provider: SubscriptionProvider = { id: "bilibili", label: "B站", typeNames: { DYNAMIC_TYPE_AV: "视频" }, profile: async uid => ({ uid, name: "作者" }),
    fetchPosts: async () => { throw Error("must use latest-author source"); }, fetchLatestAuthorVideo: async () => { latestReads++; return latest; } };
  let payload: unknown;
  const module = createScopedSubscriptions({ scope, signal: scope.signal, lockFile, providers: { bilibili: provider }, render: async (_provider, post) => [post.content] });
  const event = { ...context, protocolDelivery: { available: true, subscribe: async (task: { payload: unknown }) => { payload = task.payload; return true; }, unsubscribe: async () => true } };
  expect(await module.fallback("#添加B站视频推送 123", event)).toContain("已更新");
  expect(latestReads).toBe(1);
  latest = { ...latest, id: "video-new", createdAt: 2, content: "new video" };
  const notices: unknown[] = [];
  await module.protocolTasks["media.subscription"]({ payload, signal: scope.signal, notify: async message => { notices.push(message); return { status: "accepted", messageId: "accepted" }; } });
  expect(notices).toEqual([["new video"]]);
  expect(latestReads).toBe(2);
}));

test("official-video proactive subscriptions baseline the existing feed and journal unknown receipts without repeated dispatch", () => fixture(async (_root, scope, context) => {
  const { createScopedOfficialVideo } = await import("../services/official-video/scoped.ts");
  let id = "old", payload: unknown;
  const feed = { fetchGame: async () => ({ game: "gs" as const, id, published: 1, title: "公开官号视频", text: "正文", url: "https://www.miyoushe.com/ys/article/123", quality: "" }), messages: async () => ["公开视频"] };
  const module = createScopedOfficialVideo({ scope, signal: scope.signal, lockFile, feed,
    settings: async () => ({ games: ["gs"], cover: false, groups: [], muted: new Map(), forward: false, selected: {} }) as unknown as Awaited<ReturnType<ReturnType<typeof import("../services/official-video/settings.ts").createOfficialVideoSettings>["settings"]>> });
  const event = { ...context, protocolDelivery: { available: true, subscribe: async (task: { payload: unknown }) => { payload = task.payload; return true; }, unsubscribe: async () => true } };
  expect(await module.fallback("#订阅官方视频推送", event)).toContain("已订阅");
  const notices: unknown[] = [], request = { payload, signal: scope.signal, notify: async (message: unknown) => { notices.push(message); return { status: "unknown" as const }; } };
  await module.protocolTasks["media.official-video"](request);
  expect(notices).toEqual([]);
  id = "new";
  await module.protocolTasks["media.official-video"](request);
  await module.protocolTasks["media.official-video"](request);
  expect(notices).toEqual([["公开视频"]]);
  expect(await module.fallback("#取消官方视频推送", event)).toContain("已取消");
}));

test("Bilibili scoped QR login keeps its private server alias and account reference", () => fixture(async (root, scope) => {
  const { BilibiliService } = await import("../services/bilibili/service.ts");
  const alias = `lotus-bilibili-${scope.owner}`, path = join(root, "media", "bilibili", "account.yaml");
  const service = new BilibiliService({ accountFile: path, legacyAccountFiles: [], tuneAccount: alias,
    tuneweave: { config: {}, request: async (route: string, options?: any) => {
      if (route === "/v1/auth/qr") { expect(options.body.account).toBe(alias); return { transaction_id: "qr", url: "https://passport.bilibili.com/fixture" }; }
      expect(route).toBe("/v1/auth/qr/qr");
      return { state: "confirmed", profile: { authenticated: true, account: alias, platform: "bilibili", user_id: "1001" } };
    } } as unknown as TuneWeaveService });
  const qr = await service.createQrLogin({ signal: scope.signal });
  await service.waitQrLogin({ qrcodeKey: qr.qrcodeKey, signal: scope.signal });
  expect(await readFile(path, "utf8")).toContain(alias);
  expect(service.legacyAccountFiles).toEqual([]);
}));

test("scoped partner polling uses the existing cron schedule and same-day catch-up without creating timers", async () => {
  const { scopedPartnerSlotDue } = await import("../services/music/partner-slot.ts");
  expect(scopedPartnerSlotDue("0 5 0 * * ? *", new Date("2026-12-10T00:05:00+08:00"), false)).toBe(true);
  expect(scopedPartnerSlotDue("0 5 0 * * ? *", new Date("2026-12-10T23:50:00+08:00"), true)).toBe(true);
  expect(scopedPartnerSlotDue("0 */5 * * * *", new Date("2026-12-10T23:50:35+08:00"), false)).toBe(true);
  expect(scopedPartnerSlotDue("0 5 0 * * ? *", new Date("2026-12-10T00:08:00+08:00"), false)).toBe(false);
  expect(scopedPartnerSlotDue("0 5 0 * * ? *", new Date("2026-12-10T00:08:00+08:00"), true)).toBe(true);
  expect(scopedPartnerSlotDue("0 5 0 * * ? *", new Date("2026-12-10T00:01:00+08:00"), true)).toBe(false);
});
