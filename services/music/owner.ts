export type MusicOwner = number | `qqbot_${string}`;
export function isMusicOwner(owner: unknown): owner is MusicOwner {
  return typeof owner === "number" ? Number.isSafeInteger(owner) && owner > 0 :
    typeof owner === "string" && /^qqbot_[a-f0-9]{64}$/u.test(owner);
}
