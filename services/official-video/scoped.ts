import { createTranslator } from "../../../../packages/i18n/index.ts";
import catalog from "../../i18n/zh-CN.json";
const $t = createTranslator("media", catalog.messages);
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AcquireRoleArchiveLock } from "@lotus-yunzai/storage";
import type { ScopedBusinessIdentity } from "../../../../lib/scoped-business-identity.ts";
import type { ProtocolBusinessTaskHandler } from "../../../../lib/protocol-business-tasks.ts";
import type { MessageFallbackContext } from "../../../../lib/commands.ts";
import type { MessageReply } from "../../../../lib/messages.ts";
import { mediaMaintenanceAuthorized } from "../media/context.ts";
import { createOfficialVideoFeed } from "./feed.ts";
import { createOfficialVideoSettings } from "./settings.ts";

/** Reuses the native official feed with an opaque proactive destination and a private receipt journal. */
export function createScopedOfficialVideo({ scope, signal, lockFile, feed = createOfficialVideoFeed(), settings = createOfficialVideoSettings().settings }: {
  scope: ScopedBusinessIdentity; signal: AbortSignal; lockFile: AcquireRoleArchiveLock; feed?: ReturnType<typeof createOfficialVideoFeed>; settings?: ReturnType<typeof createOfficialVideoSettings>["settings"];
}) {
  const root = join(scope.dataRoot, "media"), file = join(root, "official-video.json");
  type Seen = Record<string, string>;
  const guard = async () => { signal.throwIfAborted(); await scope.verify(); };
  async function read(): Promise<Seen> {
    await guard(); const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; }); await guard();
    if (!text) return {};
    if (text.length > 64 * 1024) throw Error("media-official-journal-invalid");
    const value = JSON.parse(text);
    if (!value || Array.isArray(value) || typeof value !== "object" || Object.values(value).some(id => typeof id !== "string" || id.length > 256)) throw Error("media-official-journal-invalid");
    return value;
  }
  async function update(change: (state: Seen) => void) {
    await guard(); await mkdir(root, { recursive: true, mode: 0o700 });
    const lock = await lockFile(file + ".lock", "media-official-video"); let temp: string | undefined;
    try { const state = await read(); change(state); await guard(); temp = `${file}.${randomUUID()}.tmp`; await writeFile(temp, JSON.stringify(state), { mode: 0o600, flag: "wx" }); await guard(); await rename(temp, file); }
    finally { if (temp) await rm(temp, { force: true }); await lock.close(); }
  }
  const task: ProtocolBusinessTaskHandler = async ({ signal: request, notify }) => {
    await guard(); if (!scope.allows("host-maintenance")) return;
    const active = AbortSignal.any([signal, request]), config = await settings();
    for (const game of config.games) {
      active.throwIfAborted(); const latest = await feed.fetchGame(game, active); await guard(); if (!latest) continue;
      const key = `${scope.conversationKey}:${game}`, before = await read(); if (before[key] === latest.id) continue;
      const messages = await feed.messages(latest, config.cover, active); await guard();
      let claimed = false;
      await update(state => { if (state[key] !== latest.id) { state[key] = latest.id; claimed = true; } });
      if (!claimed) continue;
      const result = await notify(messages.flat(1) as MessageReply);
      if (result.status !== "accepted") return;
    }
  };
  const matches = (text: string) => /^#(?:订阅|取消|删除)官方视频推送$/u.test(text);
  return { matches, protocolTasks: { "media.official-video": task }, fallback: async (text: string, context: MessageFallbackContext) => {
    if (!matches(text)) return;
    await guard(); if (context.profileOwner !== scope || !mediaMaintenanceAuthorized(context)) return $t("services.subscriptions.scoped.owner_only");
    if (text !== "#订阅官方视频推送") return await context.protocolDelivery?.unsubscribe("media.official-video") ? $t("services.official-video.scoped.removed") : $t("services.subscriptions.scoped.remove_failed");
    if (!context.protocolDelivery?.available) return $t("services.subscriptions.scoped.unavailable");
    const config = await settings();
    const videos = await Promise.all(config.games.map(game => feed.fetchGame(game, signal))); await guard();
    await update(state => { for (const video of videos) if (video) state[`${scope.conversationKey}:${video.game}`] = video.id; });
    const accepted = await context.protocolDelivery.subscribe({ key: "media.official-video", type: "media.official-video", intervalMs: 180_000, payload: {} }); await guard();
    return accepted ? $t("services.official-video.scoped.enabled") : $t("services.subscriptions.scoped.subscribe_failed");
  } };
}
