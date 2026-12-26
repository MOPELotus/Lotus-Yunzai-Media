import type { SubscriptionRedis } from "../types.ts"

type Request = (url: URL, options?: RequestInit) => Promise<Response>
interface Cookie { name: string; value: string; domain: string; path: string; hostOnly: boolean; key?: string }
const prefix = "Yz:yuki:weibo:cookie"
const domains = ["m.weibo.cn", "weibo.cn", "passport.weibo.com", "weibo.com", "login.sina.com.cn", "sina.com.cn"]
const names = ["SUB", "SUP", "SUBP", "SSOLoginState", "ALF", "SCF", "SRF", "SRT", "X-XSRF-TOKEN", "_T_WM", "M_WEIBOCN_PARAMS", "WEIBOCN_FROM", "tid"]
const hosts = new Set(["login.sina.com.cn", "passport.weibo.com", "weibo.com", "m.weibo.cn", "weibo.cn"])
const valid = (value: unknown): value is string => typeof value === "string" && value.length <= 4096 &&
  /^[\x21-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/u.test(value) && !/^deleted$/iu.test(value)
const matchesPath = (path: string, pathname: string) => path === pathname || pathname.startsWith(path.endsWith("/") ? path : path + "/")
const allowed = (url: URL) => url.protocol === "https:" && hosts.has(url.hostname) && !url.port && !url.username && !url.password
const guard = `for i = 1, #KEYS do if (redis.call('GET', KEYS[i]) or '') ~= ARGV[i] then return 0 end end
return 1`
const clear = `for i = 1, #KEYS do if (redis.call('GET', KEYS[i]) or '') ~= ARGV[i] then return 0 end end
for i = 1, #KEYS do redis.call('DEL', KEYS[i]) end
return 1`

/** Keep the pre-logout jar immutable for independent server-side verification. */
export async function captureWeiboLogout(redis: SubscriptionRedis, proof: { key: string; value: string }, identity: ReadonlyMap<string, string>) {
  const entries = names.flatMap(name => domains.flatMap(domain => ["." + domain, domain].map(saved => ({
    name, domain, key: `${prefix}:${saved}:${name}`,
  }))))
  const keys = entries.flatMap(({ key }) => [key, key + ":meta"])
  const saved = (await redis.mGet(keys)).map(value => value ?? "")
  if (saved[keys.indexOf(proof.key)] !== proof.value) return
  const captured: Cookie[] = []
  for (const [index, entry] of entries.entries()) {
    const value = saved[index * 2]
    if (!valid(value)) continue
    let meta: { path?: unknown; hostOnly?: unknown } = {}
    try { meta = JSON.parse(saved[index * 2 + 1] || "{}") } catch { continue }
    if (!meta || typeof meta !== "object") continue
    const path = meta.path ?? "/"
    if (typeof path !== "string" || !path.startsWith("/") || /[\r\n]/u.test(path)) continue
    captured.push({ name: entry.name, domain: entry.domain, value, path, hostOnly: meta.hostOnly === true, key: entry.key })
  }
  // Older jars can contain another account on a different SSO domain. Only use
  // domains carrying the exact account credential already checked on m.weibo.cn.
  const identityNames = identity.has("SUB") || identity.has("SUP") ? ["SUB", "SUP"] : ["SUBP"]
  const linked = new Set(captured.filter(cookie => identityNames.includes(cookie.name) && identity.get(cookie.name) === cookie.value).map(cookie => cookie.domain))
  const accountNames = new Set(["SUB", "SUP", "SUBP"])
  const original = captured.filter(cookie =>
    ["weibo.cn", "m.weibo.cn"].includes(cookie.domain) && identity.get(cookie.name) === cookie.value ||
    linked.has(cookie.domain) && (!accountNames.has(cookie.name) || identity.get(cookie.name) === cookie.value))
  const clearKeys = original.flatMap(({ key }) => [key!, key! + ":meta"])
  const clearValues = clearKeys.map(key => saved[keys.indexOf(key)]!)
  function headers(url: URL, cookies: readonly Cookie[]) {
    const fields = new Map<string, string>()
    const matching = cookies.filter(cookie => (url.hostname === cookie.domain || !cookie.hostOnly && url.hostname.endsWith("." + cookie.domain)) && matchesPath(cookie.path, url.pathname))
      .sort((a, b) => b.domain.length - a.domain.length || b.path.length - a.path.length)
    for (const cookie of matching) if (!fields.has(cookie.name)) fields.set(cookie.name, cookie.value)
    const result = new Headers({ Accept: "application/json, text/plain, */*", Referer: "https://m.weibo.cn/", "User-Agent": "Mozilla/5.0" })
    if (fields.size) result.set("Cookie", [...fields].map(([name, value]) => `${name}=${value}`).join("; "))
    const token = fields.get("X-XSRF-TOKEN")
    if (token) result.set("X-XSRF-TOKEN", token)
    return result
  }
  return {
    unchanged: async () => await redis.eval(guard, { keys, arguments: saved }) === 1,
    clear: async () => await redis.eval(clear, { keys: clearKeys, arguments: clearValues }) === 1,
    async revoke(request: Request, active: AbortSignal) {
      const deadline = AbortSignal.any([active, AbortSignal.timeout(15_000)])
      let url = new URL("https://login.sina.com.cn/sso/logout.php?entry=miniblog&r=")
      const jar = original.map(cookie => ({ ...cookie }))
      let completed = false
      for (let redirects = 0; redirects < 8; redirects++) {
        deadline.throwIfAborted()
        if (!allowed(url)) return false
        const response = await request(url, { method: "GET", redirect: "manual", credentials: "omit", signal: deadline, headers: headers(url, jar) })
        deadline.throwIfAborted()
        for (const cookie of response.headers.getSetCookie()) {
          const parts = cookie.split(";").map(value => value.trim())
          const field = parts.shift() ?? "", split = field.indexOf("=")
          if (split < 0) continue
          const name = field.slice(0, split), value = field.slice(split + 1)
          if (!names.includes(name)) continue
          const attributes = new Map(parts.map(part => { const offset = part.indexOf("="); return [part.slice(0, offset < 0 ? undefined : offset).toLowerCase(), offset < 0 ? "" : part.slice(offset + 1)] }))
          const domain = (attributes.get("domain") ?? url.hostname).toLowerCase().replace(/^\./u, "")
          const path = attributes.get("path") ?? (url.pathname.slice(0, url.pathname.lastIndexOf("/")) || "/")
          if (!domains.includes(domain) || !(url.hostname === domain || url.hostname.endsWith("." + domain)) || !path.startsWith("/") || /[\r\n]/u.test(path)) continue
          const expires = attributes.get("expires"), maxAge = attributes.get("max-age")
          const deleted = maxAge !== undefined && /^-?\d+$/u.test(maxAge) ? Number(maxAge) <= 0 : expires !== undefined && Date.parse(expires) <= Date.now()
          if (!deleted && !valid(value)) continue
          for (let i = jar.length - 1; i >= 0; i--) if (jar[i]?.name === name && jar[i]?.domain === domain && jar[i]?.path === path) jar.splice(i, 1)
          if (!deleted) jar.push({ name, value, domain, path, hostOnly: !attributes.has("domain") })
        }
        void response.body?.cancel().catch(() => {})
        if (response.status >= 200 && response.status < 300) { completed = true; break }
        if (response.status < 300 || response.status >= 400) return false
        const location = response.headers.get("Location")
        if (!location) return false
        url = new URL(location, url)
      }
      if (!completed) return false
      const verify = new URL("https://m.weibo.cn/api/config")
      const response = await request(verify, { method: "GET", redirect: "error", credentials: "omit", signal: deadline, headers: headers(verify, original) })
      deadline.throwIfAborted()
      if (!response.ok) { void response.body?.cancel().catch(() => {}); return false }
      const result = await response.json() as { data?: { login?: unknown } }
      deadline.throwIfAborted()
      return result?.data?.login === false
    },
  }
}
