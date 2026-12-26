import { expect, test } from "bun:test"
import { weiboSubscriptionLogin } from "../services/subscriptions/weibo/login.ts"
import { subscriptionSession } from "../services/subscriptions/session.ts"
import type { MessageFallbackContext } from "../../../lib/commands.ts"

const uid = "2803301701"
const cookie = (domain: string, name = "SUB") => `Yz:yuki:weibo:cookie:${domain}:${name}`
const mobile = cookie(".weibo.cn")
function fixture(respond: (url: URL, options: RequestInit, requests: URL[], values: Map<string, string>) => Response | Promise<Response> = () => new Response()) {
  const values = new Map([[mobile, "fixture-mobile"], [cookie(".weibo.com"), "fixture-web"], [cookie(".sina.com.cn"), "fixture-sina"]])
  const requests: URL[] = []
  const controller = new AbortController()
  const redis = {
    async mGet(keys: string[]) { return keys.map(key => values.get(key) ?? null) },
    async eval(script: string, { keys, arguments: args }: { keys: string[]; arguments: string[] }) {
      if (keys.some((key, i) => (values.get(key) ?? "") !== args[i])) return 0
      if (script.includes("redis.call('DEL'")) for (const key of keys) { values.delete(key); values.delete(key + ":meta") }
      return 1
    },
  }
  const check = weiboSubscriptionLogin({ getRedis: () => redis as never,
    session: subscriptionSession("weibo", "", () => redis as never), owner: context => context.isMaster === true,
    fetch: async (url, options = {}) => {
      requests.push(url)
      expect(options.credentials).toBe("omit")
      expect(new Headers(options.headers).has("Authorization")).toBe(false)
      if (requests.length === 1 && url.pathname === "/api/config") return Response.json({ data: { login: true, uid } })
      return respond(url, options, requests, values)
    },
  })
  const context = { isMaster: true, message_type: "private", privateCredentialSignal: controller.signal } as unknown as MessageFallbackContext
  return { check, context, controller, requests, values }
}

test("remote logout uses explicit account confirmation and preserves local delete semantics", async () => {
  const f = fixture()
  expect(await f.check("#注销微博服务端登录", f.context)).toContain(`#注销微博服务端登录 确认 ${uid}`)
  expect(f.requests.map(url => url.pathname)).toEqual(["/api/config"])
  expect(f.values.get(mobile)).toBe("fixture-mobile")
  f.requests.length = 0
  expect(await f.check("#删除微博登录", f.context)).toContain("从本机清除")
  expect(f.requests).toEqual([])
  expect(f.values.has(mobile)).toBe(false)
})

test("remote logout respects cookie scopes and verifies the immutable original login", async () => {
  const sent: { host: string; cookie: string | null }[] = []
  const f = fixture((url, options) => {
    sent.push({ host: url.hostname, cookie: new Headers(options.headers).get("Cookie") })
    if (url.hostname === "login.sina.com.cn") {
      expect(url.href).toBe("https://login.sina.com.cn/sso/logout.php?entry=miniblog&r=")
      expect(options.redirect).toBe("manual")
      return new Response(null, { status: 302, headers: { Location: "https://passport.weibo.com/logout" } })
    }
    if (url.hostname === "passport.weibo.com") return new Response(null, { status: 302, headers: { Location: "https://m.weibo.cn/logout" } })
    if (url.pathname === "/logout") return new Response(null, { headers: { "Set-Cookie": "SUB=deleted; Domain=.weibo.cn; Path=/; Max-Age=0" } })
    expect(options.redirect).toBe("error")
    return Response.json({ data: { login: false } })
  })
  f.values.set(mobile + ":meta", JSON.stringify({ path: "/", secure: true }))
  f.values.set(cookie(".weibo.com"), "fixture-mobile")
  f.values.set(cookie(".sina.com.cn"), "fixture-mobile")
  f.values.set(cookie(".m.weibo.cn", "X-XSRF-TOKEN"), "fixture-token")
  expect(await f.check(`#注销微博服务端登录 确认 ${uid}`, f.context)).toContain("已确认")
  expect(sent).toEqual([
    { host: "login.sina.com.cn", cookie: "SUB=fixture-mobile" },
    { host: "passport.weibo.com", cookie: "SUB=fixture-mobile" },
    { host: "m.weibo.cn", cookie: "X-XSRF-TOKEN=fixture-token; SUB=fixture-mobile" },
    { host: "m.weibo.cn", cookie: "X-XSRF-TOKEN=fixture-token; SUB=fixture-mobile" },
  ])
  expect(f.values.size).toBe(0)
})

test("logout excludes stale credentials for other accounts from cross-domain SSO requests", async () => {
  const sent: (string | null)[] = []
  const f = fixture((url, options) => {
    sent.push(new Headers(options.headers).get("Cookie"))
    if (url.hostname === "login.sina.com.cn") return new Response(null, { status: 302, headers: { Location: "https://passport.weibo.com/logout" } })
    if (url.hostname === "passport.weibo.com") return new Response()
    return Response.json({ data: { login: true } })
  })
  expect(await f.check(`#注销微博服务端登录 确认 ${uid}`, f.context)).toContain("已保留")
  expect(sent).toEqual([null, null, "SUB=fixture-mobile"])
  expect(f.values.get(cookie(".sina.com.cn"))).toBe("fixture-sina")
})

test.each([true, "false", undefined])("HTTP success without explicit false login preserves local session (%s)", async login => {
  const f = fixture(url => url.pathname === "/api/config" ? Response.json({ data: { login } }) : new Response())
  expect(await f.check(`#注销微博服务端登录 确认 ${uid}`, f.context)).toContain("已保留")
  expect(f.values.get(mobile)).toBe("fixture-mobile")
})

test.each(["https://evil.invalid/logout", "http://m.weibo.cn/logout", "https://m.weibo.cn:444/logout", "https://user@m.weibo.cn/logout"])(("logout rejects unsafe redirects (%s)"), async location => {
  const f = fixture(() => new Response(null, { status: 302, headers: { Location: location } }))
  expect(await f.check(`#注销微博服务端登录 确认 ${uid}`, f.context)).toContain("已保留")
  expect(f.requests).toHaveLength(2)
  expect(f.values.get(mobile)).toBe("fixture-mobile")
})

test("logout caps redirects and retains cookies when network or verification fails", async () => {
  const f = fixture(() => new Response(null, { status: 302, headers: { Location: "/loop" } }))
  expect(await f.check(`#注销微博服务端登录 确认 ${uid}`, f.context)).toContain("已保留")
  expect(f.requests).toHaveLength(9)
  expect(f.values.has(mobile)).toBe(true)
  const broken = fixture(() => { throw new Error("fixture-network") })
  expect(await broken.check(`#注销微博服务端登录 确认 ${uid}`, broken.context)).toContain("已保留")
  expect(broken.values.has(mobile)).toBe(true)
})

test("logout verifies UID before dispatch and preserves concurrently replaced local credentials", async () => {
  const wrong = fixture(() => { throw new Error("must not logout") })
  expect(await wrong.check("#注销微博服务端登录 确认 42", wrong.context)).toContain("不一致")
  expect(wrong.requests).toHaveLength(1)
  const replaced = fixture((url, _options, _requests, values) => {
    if (url.pathname !== "/api/config") return new Response()
    values.set(mobile, "fixture-new-session")
    return Response.json({ data: { login: false } })
  })
  expect(await replaced.check(`#注销微博服务端登录 确认 ${uid}`, replaced.context)).toContain("新会话")
  expect(replaced.values.get(mobile)).toBe("fixture-new-session")
})

test("logout is blocked for delegated, group, unauthorized and disconnected contexts", async () => {
  const f = fixture(() => { throw new Error("must not request") })
  for (const context of [
    { ...f.context, isMaster: false }, { ...f.context, isDelegated: true }, { ...f.context, message_type: "group" as const },
    { ...f.context, privateCredentialSignal: undefined },
  ]) expect(await f.check(`#注销微博服务端登录 确认 ${uid}`, context)).toBeString()
  f.controller.abort()
  expect(await f.check(`#注销微博服务端登录 确认 ${uid}`, f.context)).toBeUndefined()
  expect(f.requests).toEqual([])
})

test("disconnect during logout cannot clear the captured login", async () => {
  const f = fixture(() => { f.controller.abort(); return new Response() })
  expect(await f.check(`#注销微博服务端登录 确认 ${uid}`, f.context)).toBeUndefined()
  expect(f.values.get(mobile)).toBe("fixture-mobile")
  expect(f.requests).toHaveLength(2)
})
