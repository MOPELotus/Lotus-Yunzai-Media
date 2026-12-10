import { createHash } from "node:crypto";
import type { ScopedBusinessIdentity } from "../../../../lib/scoped-business-identity.ts";
import type { GetSubscriptionRedis, SubscriptionRedis } from "./types.ts";

/** Existing cookie protocols are retained behind a principal namespace, with no legacy Redis fallback. */
export function scopedSubscriptionRedis(scope: ScopedBusinessIdentity, source: GetSubscriptionRedis): GetSubscriptionRedis {
  const prefix = `lotus:media:principal:${createHash("sha256").update(scope.owner).digest("hex")}:`;
  const cache = new WeakMap<object, SubscriptionRedis>();
  return () => {
    if (!scope.current()) return;
    const redis = source(); if (!redis) return;
    const previous = cache.get(redis); if (previous) return previous;
    const client = Object.fromEntries(["get", "mGet", "set", "eval", "pTTL"].map(name => [name, async (...args: unknown[]) => {
      await scope.verify();
      if (name === "mGet") args[0] = (args[0] as string[]).map(key => prefix + key);
      else if (name === "eval") {
        const options = args[1] as { keys: string[]; arguments?: string[] };
        args[1] = { ...options, keys: options.keys.map(key => prefix + key) };
      } else args[0] = prefix + String(args[0]);
      const result = await Reflect.apply(redis[name as keyof SubscriptionRedis], redis, args);
      await scope.verify(); return result;
    }])) as unknown as SubscriptionRedis;
    cache.set(redis, client); return client;
  };
}
