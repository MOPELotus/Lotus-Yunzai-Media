import { createTranslator } from "../../../../packages/i18n/index.ts";
import catalog from "../../i18n/zh-CN.json";
const $t = createTranslator("media", catalog.messages);
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MessageFallbackContext } from "../../../../lib/commands.ts";
import type { ScopedBusinessIdentity } from "../../../../lib/scoped-business-identity.ts";
import type { ProtocolBusinessTaskHandler } from "../../../../lib/protocol-business-tasks.ts";
import type { AcquireRoleArchiveLock } from "@lotus-yunzai/storage";
import { protocolBusinessSession } from "../../../../lib/protocol-business-session.ts";
import { createBiliProvider } from "./bilibili/index.ts";
import { createWeiboProvider } from "./weibo/index.ts";
import { settingsFor } from "./config.ts";
import { makeDynamicMessages } from "./render.ts";
import { profileText } from "./profile.ts";
import type { SubscriptionPlatform, SubscriptionProviders, SubscriptionProvider } from "./types.ts";

interface Route { id: string; conversation: string; platform: SubscriptionPlatform; uid: string; name: string; types: string[]; seen: string[]; active: boolean; mode?: "author" }
interface State { version: 1; routes: Route[] }
const edit = /^#?(?:订阅|添加|开启|取消|删除|关闭)(哔哩哔哩|哔哩|bilibili|bili|b站|微博|weibo)(?:视频)?推送\s*(.*)$/iu;
const list = /^#(哔哩哔哩|哔哩|bilibili|bili|b站|微博|weibo)(全部)?(?:视频推送|推送|动态|订阅)列表$/iu;
const manual = /^#执行(哔哩哔哩|哔哩|bilibili|bili|b站|微博|weibo)任务$/iu;
const lookup = /^#(哔哩哔哩|哔哩|bilibili|bili|b站|微博|weibo)(?:up|up主|博主|bo主)(uid|昵称)\s*[:：]?\s*(.*)$/iu;
const platformOf = (name: string): SubscriptionPlatform => /^(微博|weibo)$/iu.test(name) ? "weibo" : "bilibili";
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function createScopedSubscriptions({ scope, signal, lockFile, providers = { bilibili: createBiliProvider(), weibo: createWeiboProvider() }, render = makeDynamicMessages }: {
  scope: ScopedBusinessIdentity; signal: AbortSignal; lockFile: AcquireRoleArchiveLock; providers?: SubscriptionProviders; render?: typeof makeDynamicMessages;
}) {
  const directory = join(scope.dataRoot, "media"), file = join(directory, "subscriptions.json");
  const guard = async () => { signal.throwIfAborted(); await scope.verify(); signal.throwIfAborted(); };
  async function state(): Promise<State> {
    await guard();
    const data = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    await guard();
    if (!data) return { version: 1, routes: [] };
    if (data.length > 2 * 1024 * 1024) throw Error("media-subscription-state-invalid");
    const parsed = record(JSON.parse(data));
    if (parsed.version !== 1 || !Array.isArray(parsed.routes) || parsed.routes.length > 200) throw Error("media-subscription-state-invalid");
    for (const row of parsed.routes) {
      const value = record(row);
      if (typeof value.id !== "string" || !/^[a-f0-9]{64}$/u.test(value.id) || typeof value.conversation !== "string" ||
        !["weibo", "bilibili"].includes(String(value.platform)) || typeof value.uid !== "string" || !/^[1-9]\d{0,21}$/u.test(value.uid) ||
        typeof value.name !== "string" || !Array.isArray(value.types) || !value.types.every(item => typeof item === "string") ||
        !Array.isArray(value.seen) || value.seen.length > 1000 || !value.seen.every(item => typeof item === "string" && item.length < 256) || typeof value.active !== "boolean") throw Error("media-subscription-state-invalid");
    }
    return parsed as unknown as State;
  }
  async function update<T>(change: (data: State) => T): Promise<T> {
    await guard(); await mkdir(directory, { recursive: true, mode: 0o700 }); await guard();
    const lock = await lockFile(file + ".lock", "media-subscriptions");
    let temp: string | undefined;
    try {
      const data = await state(), result = change(data);
      await guard(); temp = `${file}.${randomUUID()}.tmp`;
      await writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: "wx" }); await guard();
      await rename(temp, file); return result;
    } finally { if (temp) await rm(temp, { force: true }); await lock.close(); }
  }
  function authorized(context: MessageFallbackContext) {
    return !context.isDelegated && context.profileOwner === scope && scope.current() && scope.allows("host-maintenance") && protocolBusinessSession(context);
  }
  const task: ProtocolBusinessTaskHandler = async ({ payload, signal: requestSignal, notify }) => {
    await guard(); requestSignal.throwIfAborted();
    const id = record(payload).id;
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/u.test(id)) return;
    const row = (await state()).routes.find(row => row.id === id && row.active);
    if (!row || row.conversation !== scope.conversationKey || !scope.allows("host-maintenance")) return;
    const provider = providers[row.platform]; if (!provider) return;
    const active = AbortSignal.any([signal, requestSignal]);
    const latest = row.mode === "author" ? await provider.fetchLatestAuthorVideo?.(row.uid, active) : undefined;
    const posts = (latest ? [latest] : await provider.fetchPosts(row.uid, { signal: active })).filter(post => post.uid === row.uid && !row.seen.includes(post.id))
      .sort((a, b) => a.createdAt - b.createdAt).slice(-20);
    for (const post of posts) {
      await guard(); active.throwIfAborted();
      const selected = !row.types.length || row.types.includes(post.type);
      const messages = selected ? await render(provider, post, settingsFor({}, row.platform), { signal: active, mediaBytes: true }) : [];
      await guard(); active.throwIfAborted();
      // Journal before dispatch: an unknown transport receipt must not cause repeated automatic pushes.
      const reserved = await update(data => {
        const current = data.routes.find(value => value.id === id && value.active);
        if (!current || current.seen.includes(post.id)) return false;
        current.seen = [...current.seen, post.id].slice(-1000); return true;
      });
      if (!reserved || !selected) continue;
      const receipt = await notify(messages.flat(1) as import("../../../../lib/messages.ts").MessageReply);
      if (receipt.status !== "accepted") return;
    }
  };
  function parseArgs(input: string, provider: SubscriptionProvider) {
    const names = provider.commandTypeNames ?? provider.typeNames;
    const selected = new Set<string>(); let rest = input;
    for (let match; (match = /^(视频|图文|文章|转发|直播)\s*/u.exec(rest));) {
      for (const [key, name] of Object.entries(names)) if (name === match[1]) selected.add(key);
      rest = rest.slice(match[0].length);
    }
    const uid = rest.replace(/^(?:uid\s*)?[:：]?\s*/iu, "");
    return /^[1-9]\d{0,21}$/u.test(uid) ? { uid, types: [...selected] } : undefined;
  }
  const features = (context: MessageFallbackContext) => edit.test(context.normalizedMessage) || list.test(context.normalizedMessage) || lookup.test(context.normalizedMessage) || manual.test(context.normalizedMessage) ? ["[media] 动态订阅"] : [];
  const fallback = async (message: string, context: MessageFallbackContext) => {
    const change = edit.exec(message), view = list.exec(message), query = lookup.exec(message), execute = manual.exec(message);
    const name = change?.[1] ?? view?.[1] ?? query?.[1] ?? execute?.[1]; if (!name) return;
    await guard();
    if (context.profileOwner !== scope || context.isDelegated || !protocolBusinessSession(context)) return;
    const platform = platformOf(name), provider = providers[platform]; if (!provider) return;
    if (query) {
      const result = query[2]?.toLowerCase() === "uid" ? [await provider.profile(query[3]!.trim(), { signal })] : await provider.search?.(query[3]!.trim(), { signal });
      await guard(); return result?.filter(value => value !== undefined).slice(0, 8).map(profileText).join("\n\n") || $t("services.subscriptions.scoped.no_profile");
    }
    if (view?.[2] && !authorized(context)) return $t("services.subscriptions.scoped.owner_only");
    if (view) return (await state()).routes.filter(row => row.platform === platform && (view[2] || row.conversation === scope.conversationKey) && row.active).map(row => `${row.uid}：${row.name}`).join("\n") || $t("services.subscriptions.scoped.empty");
    if (!authorized(context)) return $t("services.subscriptions.scoped.owner_only");
    if (execute) {
      const rows = (await state()).routes.filter(row => row.platform === platform && row.conversation === scope.conversationKey && row.active);
      for (const row of rows) await task({ payload: { id: row.id }, signal, notify: async message => {
        await guard();
        let receipt: import("../../../../lib/messages.ts").ProtocolDeliveredReceipt | undefined;
        await context.reply(message, false, { onProtocolDelivered: delivered => { if (delivered.conversationKey === scope.conversationKey) receipt = delivered; } });
        return receipt ? { status: "accepted", messageId: receipt.id } : { status: "unknown" };
      } });
      await guard(); return [] as const;
    }
    const args = parseArgs(change![2]!, provider); if (!args) return $t("services.subscriptions.scoped.uid_required");
    const mode = /视频推送/u.test(message) ? "author" as const : undefined;
    if (mode) args.types = Object.entries(provider.typeNames).filter(([, name]) => name === "视频").map(([key]) => key);
    const id = createHash("sha256").update(JSON.stringify([scope.owner, scope.conversationKey, platform, args.uid, mode ?? null])).digest("hex"), key = `media.subscription.${id}`;
    if (/^#?(?:取消|删除|关闭)/u.test(message)) {
      if (!await context.protocolDelivery?.unsubscribe(key)) return $t("services.subscriptions.scoped.remove_failed");
      await update(data => { data.routes = data.routes.filter(row => row.id !== id); }); return $t("services.subscriptions.scoped.removed");
    }
    if (!context.protocolDelivery?.available) return $t("services.subscriptions.scoped.unavailable");
    const profile = await provider.profile(args.uid, { signal, allowUnverified: true }); await guard();
    if (!profile || profile.uid !== args.uid) return $t("services.subscriptions.scoped.unverified");
    const latest = mode === "author" ? await provider.fetchLatestAuthorVideo?.(args.uid, signal) : undefined;
    const posts = latest ? [latest] : await provider.fetchPosts(args.uid, { signal }); await guard();
    await update(data => {
      const previous = data.routes.find(row => row.id === id);
      if (previous) { previous.types = args.types; previous.mode = mode; previous.active = false; return; }
      if (data.routes.length >= 200) throw Error("media-subscription-limit");
      data.routes.push({ id, conversation: scope.conversationKey, platform, uid: args.uid, name: profile.name, types: args.types, ...(mode ? { mode } : {}), seen: posts.filter(post => post.uid === args.uid).map(post => post.id).slice(-1000), active: false });
    });
    const subscribed = await context.protocolDelivery.subscribe({ key, type: "media.subscription", intervalMs: 300_000, payload: { id } }); await guard();
    if (!subscribed) return $t("services.subscriptions.scoped.subscribe_failed");
    await update(data => { const row = data.routes.find(row => row.id === id); if (row) row.active = true; });
    return $t("services.subscriptions.scoped.updated", { platform: provider.label, name: profile.name, uid: args.uid });
  };
  return { fallback, features, protocolTasks: { "media.subscription": task } };
}
