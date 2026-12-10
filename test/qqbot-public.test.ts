import { expect, test } from "bun:test";
import { protocolConversationKey, type ProtocolIncomingMessage } from "../../../lib/adapters/optional-protocol.ts";
import type { MessageFallbackContext } from "../../../lib/commands.ts";
import { createMusicCommands } from "../services/music/command.ts";
import { MusicService, musicSessionKey } from "../services/music/service.ts";
import { mediaMessageKey } from "../services/media/context.ts";
import { createBilibiliVideoCommands } from "../services/bilibili/video-command.ts";
import { settingsFor } from "../services/subscriptions/config.ts";

function incoming(actor = "opaque-person", group = "opaque-group", messageId = "opaque-request"): ProtocolIncomingMessage {
  return { scope: { adapter: "qqbot", instance: "fixture", account: "opaque-bot" },
    conversation: { kind: "group", id: group }, actor, messageId, parts: [] };
}
const context = (message = incoming(), changes = {}) => ({ protocolMessage: message, message_type: "group", isMaster: false,
  isBotMaster: () => false, normalizedMessage: "", reply: async () => true, ...changes }) as MessageFallbackContext;

test("QQBot public music search, page, selection and lyrics stay within the actual opaque sender conversation", async () => {
  const track = { platform: "qq", ref: "qq:81", id: "81", name: "公开歌曲", artists: [{ name: "公开歌手" }] };
  const pages: number[] = [], sent: string[] = [];
  const api = { config: { search_limit: 10 }, search: async (_platform: string, _word: string, page: number) => {
    pages.push(page); return { tracks: [track] };
  }, prepare: async () => ({ track, duration: 1, voiceFile: "/fixture/prepared.wav", stream: { resolved_platform: "qq" } }),
    cleanup: async () => {}, publicLyrics: async () => ({ original: "[00:01]公开歌词", translated: "" }) } as unknown as MusicService;
  const music = createMusicCommands({ openMusic: async () => ({ api, defaultPlatform: "qq", timeoutMs: 120000 }),
    renderMusicMenu: async () => Buffer.from([1]) });
  const original = context(incoming(), { deliverMedia: async () => { sent.push("voice"); return "confirmed"; }, sendMusicCard: async () => "confirmed" });
  try {
    expect(original.user_id).toBeUndefined();
    expect(await music.fallback("#点歌 公开歌曲", original)).toEqual([]);
    const stranger = context(incoming("other-person"));
    expect(await music.fallback("#音乐下一页", stranger)).toBeUndefined();
    expect(await music.fallback("#音乐下一页", original)).toEqual([]);
    expect(pages).toEqual([1, 2]);
    await music.fallback("1", original);
    expect(sent).toEqual(["voice"]);
    expect(JSON.stringify(await music.fallback("歌词", original))).toContain("公开歌词");
    expect(await music.fallback("歌词", context(incoming("opaque-person", "other-group")))).toBeUndefined();
    expect(musicSessionKey(original)).not.toBe(musicSessionKey(stranger));
    expect(mediaMessageKey(original)).not.toBe(mediaMessageKey(context(incoming("other-person"))));
  } finally { await music.dispose(); }
});

test("QQBot acknowledged Bilibili previews support quoted comments without numeric bot IDs; foreign conversations cannot reuse the receipt", async () => {
  const messages: unknown[] = [];
  const origin = incoming();
  const api = createBilibiliVideoCommands({ settings: async () => settingsFor({ parseVideoLink: true, pushMsgMode: 0 }),
    renderComments: async () => Buffer.from([1]),
    fetch: async input => {
      const url = new URL(input);
      if (url.pathname === "/x/polymer/web-dynamic/v1/detail") return Response.json({ code: 0, data: { item: {
        id_str: "12234455", type: "DYNAMIC_TYPE_WORD", basic: { comment_id_str: "9009", comment_type: 11 }, modules: {
          module_author: { mid: "3009", name: "公开作者", pub_ts: 1700000000 }, module_dynamic: { desc: { text: "公开原帖" } },
          module_stat: { comment: { count: 1 } },
        } } } });
      if (url.pathname === "/x/v2/reply/reply") return Response.json({ code: 0, data: { root: { oid_str: "9009", type: 11, rpid_str: "800", member: { uname: "热评" }, content: { message: "公开完整评论" } }, replies: [] } });
      expect(url.pathname).toBe("/x/v2/reply");
      return Response.json({ code: 0, data: { replies: [{ oid_str: "9009", type: 11, rpid_str: "800", member: { uname: "热评" }, content: { message: "公开完整评论" } }] } });
    } });
  const event = context(origin, { reply: async (message: unknown, _quote: unknown, options: any) => {
    messages.push(message);
    expect(options?.onDelivered).toBeUndefined();
    await options?.onProtocolDelivered?.({ id: "opaque-receipt", conversationKey: protocolConversationKey(origin), scope: origin.scope, conversation: origin.conversation, actor: origin.actor });
    return true;
  } });
  try {
    expect(await api.fallback("https://t.bilibili.com/12234455", event)).toEqual([]);
    expect(messages.length).toBeGreaterThan(0);
    const peer = createBilibiliVideoCommands({ settings: async () => settingsFor({ parseVideoLink: true }), fetch: async () => { throw Error("out-of-range quote requires no network"); } });
    try { expect(String(await peer.fallback("展开9999", context(incoming("different-person"), { reply_id: "opaque-receipt" })))).toContain("评论序号超出范围"); } finally { await peer.dispose(); }
    const before = messages.length;
    expect(await api.fallback("展开", context(incoming("opaque-person", "foreign-group"), { reply_id: "opaque-receipt" }))).toBeUndefined();
    expect(messages.length).toBe(before);
    const reply = await api.fallback("展开", { ...event, reply_id: "opaque-receipt" });
    expect(reply).toEqual([]);
    expect(messages.length).toBeGreaterThan(before);
  } finally { await api.dispose(); }
});
