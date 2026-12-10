import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createProfileStore } from "@lotus-yunzai/account";
import { issueScopedBusinessIdentity } from "../../../lib/scoped-business-identity.ts";
import { protocolConversationKey, type ProtocolIncomingMessage, type ProtocolReplyPart, type ProtocolSend } from "../../../lib/adapters/optional-protocol.ts";
import { createOptionalProtocolDispatcher } from "../../../lib/adapters/optional-protocol-dispatch.ts";
import { createQqBotBusinessRuntime } from "../../../lib/adapters/qqbot-business-runtime.ts";
import { CommandRegistry } from "../../../lib/commands.ts";
import { lockFile } from "../../../lib/file-lock.ts";
import { createScopedModule } from "../index.ts";
import type { MusicService } from "../services/music/service.ts";
import type { BilibiliService } from "../services/bilibili/service.ts";
import { makeDynamicMessages } from "../services/subscriptions/render.ts";
import type { DynamicPost, SubscriptionProvider } from "../services/subscriptions/types.ts";

// Only external service results and the final gateway are test doubles. The actual dispatcher,
// business runtime, scoped module, handlers, file readers, replies and protocol serializer run.
test("scoped native media reaches the QQBot gateway as image/audio/video/file bytes, including URL-based post images", async () => {
  const root = await mkdtemp(join(tmpdir(), "media-qqbot-gateway-")), controller = new AbortController();
  const owner = "qqbot_" + "a".repeat(64), directory = join(root, "media", "tasks");
  await mkdir(directory, { recursive: true });
  const audio = Uint8Array.of(82,73,70,70,1,2,3), video = Uint8Array.of(0,0,0,16,102,116,121,112,1), zip = Uint8Array.of(80,75,3,4,1), picture = Uint8Array.of(137,80,78,71,13,10,26,10);
  const voiceFile = join(directory, "voice.wav"), videoFile = join(directory, "video.mp4"), zipFile = join(directory, "archive.zip");
  await Promise.all([writeFile(voiceFile, audio), writeFile(videoFile, video), writeFile(zipFile, zip)]);
  const origin: ProtocolIncomingMessage = { scope: { adapter: "qqbot", instance: "gateway-fixture", account: "opaque-bot" }, actor: "opaque-person", conversation: { kind: "private", id: "opaque-person" }, messageId: "1", parts: [] };
  const cap = issueScopedBusinessIdentity({ principal: "a".repeat(64), realmKey: "b".repeat(64), protocolActor: origin.actor, authRevision: "fixture", conversationKey: protocolConversationKey(origin), store: createProfileStore(root, { scopedOwner: owner }), storageOwnerKey: owner, dataRoot: root, signal: controller.signal, current: () => true, permissions: ["host-maintenance"] });
  const track = { platform: "qq", ref: "qq:81", id: "81", name: "公开歌曲", artists: [{ name: "公开歌手" }] };
  const music = { config: { search_limit: 10 }, tasksDir: directory, search: async () => ({ tracks: [track], accountStatus: "unconfigured" }),
    prepare: async () => ({ track, duration: 1, voiceFile, stream: { resolved_platform: "qq" } }), cleanup: async () => {} } as unknown as MusicService;
  let downloads = 0;
  const bili = { download: async (target: string) => { downloads++; const file = target.includes("BV2") ? zipFile : videoFile; return { ok: true, files: [file], fileNames: { [file]: file.endsWith("zip") ? "archive.zip" : "video.mp4" } }; }, releaseTask: async () => {} } as unknown as BilibiliService;
  let posts: DynamicPost[] = [{ id: "old", uid: "123", author: "作者", createdAt: 1, type: "DYNAMIC_TYPE_DRAW", content: "旧帖", url: "https://t.bilibili.com/123", images: [] }];
  const provider: SubscriptionProvider = { id: "bilibili", label: "B站", typeNames: { DYNAMIC_TYPE_DRAW: "图文" }, profile: async uid => ({ uid, name: "作者" }), fetchPosts: async () => posts };
  const noNetwork: typeof fetch = Object.assign(async () => { throw Error("real network forbidden"); }, { preconnect: fetch.preconnect });
  const sent: ProtocolReplyPart[] = [];
  const send: ProtocolSend = async parts => { sent.push(...parts); return { status: "accepted", messageId: `sent-${sent.length}` }; };
  const runtime = createQqBotBusinessRuntime({ signal: controller.signal, resolveScope: async () => cap, transport: async () => { throw Error("game network forbidden"); }, lockFile,
    enabled: { common: false, genshin: false, starrail: false, zzz: false, planet: false }, moduleFactories: { media: options => createScopedModule({ ...options, musicService: music, bilibiliService: bili, fetch: noNetwork, providers: { bilibili: provider },
      loadConfig: async () => ({ tuneweave: {}, music: { default_platform: "qq", session_timeout_ms: 120000 }, netease_partner: {}, permissions: {} }) as unknown as Awaited<ReturnType<typeof import("../core/config/global.ts").loadGlobalConfig>>,
      renderSubscription: (provider, post, settings, options) => makeDynamicMessages(provider, post, { ...settings, picture: false }, { ...options, fetchMedia: Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        expect(String(input)).toBe("https://i0.hdslb.com/bfs/fixture.png"); expect(init?.credentials).toBe("omit"); expect(init?.redirect).toBe("error");
        return new Response(picture, { headers: { "Content-Type": "image/png" } });
      }, { preconnect: fetch.preconnect }) }) }) } });
  const dispatcher = createOptionalProtocolDispatcher(new CommandRegistry(), () => true, { context: async () => ({ profileOwner: cap,
    protocolDelivery: { available: true, subscribe: async () => true, unsubscribe: async () => true } }), business: async (_origin, event) => runtime.handle(event.msg, event) });
  let number = 0;
  const run = async (command: string) => dispatcher({ ...origin, messageId: String(++number), parts: [{ type: "text", text: command }] }, controller.signal, send);
  try {
    await run("#点歌 公开歌曲");
    await run("1");
    await run("#B站下载 BV1fixture123");
    await run("#B站下载 BV2fixture123");
    await run("#订阅B站推送 123");
    posts = [...posts, { ...posts[0]!, id: "new", createdAt: 2, content: "新帖", images: ["https://i0.hdslb.com/bfs/fixture.png"] }];
    await run("#执行B站任务");
    expect(downloads).toBe(2);
    for (const type of ["image", "audio", "video", "file"]) expect(sent.some(part => part.type === type && "bytes" in part && part.bytes instanceof Uint8Array)).toBe(true);
    expect(sent.find(part => part.type === "audio" && "bytes" in part && Buffer.from(part.bytes).equals(audio))).toBeDefined();
    expect(sent.find(part => part.type === "video" && "bytes" in part && Buffer.from(part.bytes).equals(video))).toBeDefined();
    expect(sent.find(part => part.type === "file" && "bytes" in part && Buffer.from(part.bytes).equals(zip))).toBeDefined();
    expect(sent.find(part => part.type === "image" && "bytes" in part && Buffer.from(part.bytes).equals(picture))).toBeDefined();
    expect(sent.filter(part => part.type === "text").some(part => /不支持.*媒体|发送失败/u.test(part.text))).toBe(false);
    for (const part of sent.filter(part => ["image", "audio", "video", "file"].includes(part.type))) { expect("bytes" in part).toBe(true); expect("url" in part).toBe(false); expect("path" in part).toBe(false); }
  } finally { controller.abort(); await runtime.close(); await rm(root, { recursive: true, force: true }); }
}, 20_000);

test("protocol text-image fallback rejects external paths, disallowed hosts, oversized images and revoked reads", async () => {
  const { settingsFor } = await import("../services/subscriptions/config.ts");
  const post: DynamicPost = { id: "fixture", uid: "123", author: "作者", createdAt: 1, type: "DYNAMIC_TYPE_DRAW", content: "正文", url: "https://t.bilibili.com/123", images: ["file:///etc/passwd", "https://attacker.invalid/img.png", "https://i0.hdslb.com/bfs/large.png"] };
  let calls = 0;
  const fetchMedia: typeof fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    calls++; expect(String(input)).toBe("https://i0.hdslb.com/bfs/large.png"); expect(init?.credentials).toBe("omit"); expect(init?.redirect).toBe("error");
    return new Response(Uint8Array.of(1), { headers: { "Content-Type": "image/png", "Content-Length": "9" } });
  }, { preconnect: fetch.preconnect });
  const options = { mediaBytes: true, inlineImageByteLimit: 8, fetchMedia };
  const provider = { id: "bilibili", label: "B站", typeNames: { DYNAMIC_TYPE_DRAW: "图文" } } as const;
  const messages = await makeDynamicMessages(provider, post, settingsFor({ pushMsgMode: false }), options);
  expect(calls).toBe(1);
  expect(messages.flat()).toHaveLength(1);
  expect(JSON.stringify(messages)).toContain("正文");
  await expect(makeDynamicMessages(provider, post, settingsFor({ pushMsgMode: false }), { ...options, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  expect(calls).toBe(1);
});
