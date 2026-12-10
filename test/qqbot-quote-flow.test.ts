import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createProfileStore } from "@lotus-yunzai/account";
import { issueScopedBusinessIdentity } from "../../../lib/scoped-business-identity.ts";
import { protocolConversationKey, type ProtocolIncomingMessage, type ProtocolSend, type ProtocolReplyPart } from "../../../lib/adapters/optional-protocol.ts";
import { createQqBotBusinessRuntime } from "../../../lib/adapters/qqbot-business-runtime.ts";
import { createOptionalProtocolDispatcher } from "../../../lib/adapters/optional-protocol-dispatch.ts";
import { CommandRegistry } from "../../../lib/commands.ts";
import { lockFile } from "../../../lib/file-lock.ts";
import { createScopedModule } from "../index.ts";
import { BilibiliService } from "../services/bilibili/service.ts";
import type { MusicService } from "../services/music/service.ts";
import { saveMusicAccount } from "../services/music/accounts.ts";

test("real gateway quote hook reaches native Bili, quoted music playback and own cloud attachment upload without numeric actors", async () => {
  const root = await mkdtemp(join(tmpdir(), "media-qqbot-quote-")), controller = new AbortController();
  const owner = "qqbot_" + "a".repeat(64), alias = `lotus-nep-${owner}`, audio = Buffer.alloc(48);
  audio.write("RIFF", 0); audio.writeUInt32LE(40, 4); audio.write("WAVE", 8); audio.write("fmt ", 12); audio.writeUInt32LE(16, 16); audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(24000, 24); audio.writeUInt32LE(48000, 28); audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write("data", 36); audio.writeUInt32LE(4, 40);
  const voiceFile = join(root, "voice.wav"), accountsFile = join(root, "accounts.yaml"); await writeFile(voiceFile, audio);
  await saveMusicAccount("netease", { owner: owner as `qqbot_${string}`, alias, uid: "1001" }, { file: accountsFile });
  const origin: ProtocolIncomingMessage = { scope: { adapter: "qqbot", instance: "quote", account: "bot" }, actor: "raw-person", conversation: { kind: "private", id: "person" }, messageId: "input", parts: [] };
  const cap = issueScopedBusinessIdentity({ principal: "a".repeat(64), realmKey: "b".repeat(64), protocolActor: origin.actor, authRevision: "quote", conversationKey: protocolConversationKey(origin), store: createProfileStore(root, { scopedOwner: owner }), storageOwnerKey: owner, dataRoot: root, signal: controller.signal, current: () => true, permissions: ["host-maintenance"] });
  let uploads = 0, reads = 0, metadataReads = 0;
  const track = { platform: "qq", ref: "qq:81", id: "81", name: "引用歌曲", artists: [] };
  const music = { accountsFile, partner: { loadAccounts: async () => [] }, config: {}, publicShare: async () => ({ kind: "track", track }), resolve: async () => ({ resolved_platform: "qq" }),
    prepareStream: async () => ({ track, duration: 1, voiceFile, stream: { resolved_platform: "qq" } }), cleanup: async () => {},
    tuneweave: { config: { api_url: "http://fixture.invalid" }, request: async (route: string, options: any) => {
      const url = new URL(route, "http://fixture.invalid");
      expect(url.searchParams.get("account")).toBe(alias);
      if (url.pathname === "/v1/account") return { data: { authenticated: true, platform: "netease", account: alias, user_id: "1001" }, accountSelected: true };
      expect(url.pathname).toBe("/v1/account/cloud/uploads"); expect(options.method).toBe("POST");
      expect(Buffer.from(options.audio.bytes)).toEqual(audio); uploads++;
      return { data: { published: true, track_ref: "netease:1001" }, accountSelected: true };
    } } } as unknown as MusicService;
  const bili = { extractTarget: BilibiliService.prototype.extractTarget, resolveShortLink: async (url: string | URL) => new URL(url),
    getInfo: async (url: string) => { expect(url).toBe("https://www.bilibili.com/video/BV1xx411c7mD"); metadataReads++; return { type: "video", description: "来自真实引用链接的简介" }; } } as unknown as BilibiliService;
  const noNetwork: typeof fetch = Object.assign(async () => { throw Error("real network forbidden"); }, { preconnect: fetch.preconnect });
  const runtime = createQqBotBusinessRuntime({ signal: controller.signal, resolveScope: async () => cap, transport: async () => { throw Error("game network forbidden"); }, lockFile,
    enabled: { common: false, genshin: false, starrail: false, zzz: false, planet: false }, moduleFactories: { media: options => createScopedModule({ ...options, musicService: music, bilibiliService: bili, fetch: noNetwork,
      loadConfig: async () => ({ music: {}, tuneweave: {}, netease_partner: {}, permissions: {} }) as unknown as Awaited<ReturnType<typeof import("../core/config/global.ts").loadGlobalConfig>> }) } });
  let quoted: ProtocolIncomingMessage | undefined;
  const sent: ProtocolReplyPart[] = [];
  const gateway: ProtocolSend = async parts => { sent.push(...parts); return { status: "accepted", messageId: `sent-${sent.length}` }; };
  gateway.readMessage = async () => quoted ? { status: "ok", message: quoted } : { status: "unsupported" };
  const dispatcher = createOptionalProtocolDispatcher(new CommandRegistry(), () => true, { context: async () => ({ profileOwner: cap }), readAttachment: async (source, part) => {
    expect(source.actor).toBe(origin.actor); expect(part.type).toBe("file"); reads++; return audio;
  }, business: async (_message, event) => runtime.handle(event.msg, event) });
  const source = (actor: string, parts: ProtocolIncomingMessage["parts"]) => ({ ...origin, actor, messageId: "quoted-source", parts });
  const run = async (command: string, quote: ProtocolIncomingMessage) => { quoted = quote; await dispatcher({ ...origin, messageId: `req-${sent.length}`, replyTo: "quoted-source", parts: [{ type: "text", text: command }] }, controller.signal, gateway); };
  try {
    await run("简介", source("another-real-person", [{ type: "text", text: "分享 https://www.bilibili.com/video/BV1xx411c7mD" }]));
    expect(sent.some(part => part.type === "text" && part.text.includes("来自真实引用链接的简介"))).toBe(true); expect(metadataReads).toBe(1);
    await run("#播放", source("another-real-person", [{ type: "text", text: "https://y.qq.com/n/ryqq/songDetail/81" }]));
    expect(sent.some(part => part.type === "audio" && "bytes" in part && Buffer.from(part.bytes).equals(audio))).toBe(true);
    await run("#上传云盘", source(origin.actor, [{ type: "file", id: "actual-file-ref", name: "fixture.wav" }]));
    expect(uploads).toBe(1); expect(reads).toBe(1);
    await run("#上传云盘", source("other-person", [{ type: "file", id: "foreign-file-ref", name: "fixture.wav" }]));
    expect(uploads).toBe(1); expect(reads).toBe(1);
    await run("简介", { ...source("another-person", [{ type: "text", text: "https://www.bilibili.com/video/BV1xx411c7mD" }]), conversation: { kind: "private", id: "foreign" } });
    expect(metadataReads).toBe(1);
    await run("简介", { ...source("another-person", [{ type: "text", text: "https://www.bilibili.com/video/BV1xx411c7mD" }]), messageId: "wrong-id" });
    expect(metadataReads).toBe(1);
    cap.abort();
    await run("#上传云盘", source(origin.actor, [{ type: "file", id: "revoked-file", name: "fixture.wav" }]));
    expect(uploads).toBe(1); expect(reads).toBe(1);
  } finally { controller.abort(); await runtime.close(); await rm(root, { recursive: true, force: true }); }
}, 20_000);
