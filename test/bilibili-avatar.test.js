import { expect, test, spyOn } from "bun:test"
import * as globalConfig from "../core/config/global.ts"
import * as renderService from "../core/render/service.ts"
import { BilibiliService } from "../services/bilibili/service.ts"
import { createBilibiliVideoCommands } from "../services/bilibili/video-command.ts"

const bvid = "BV17x411w7KC"
const ref = "bilibili:bvid:" + bvid
const link = "https://www.bilibili.com/video/" + bvid
const avatar = "https://i0.hdslb.com/bfs/face/avatar.jpg"
const cover = "https://i0.hdslb.com/bfs/archive/cover.jpg"

function previewService(creators) {
  const service = new BilibiliService({ fetch: async () => { throw new Error("Unexpected network request") } })
  service.tuneRequest = async route => route.endsWith("/parts") ? [] : { video: {
    ref, title: "Avatar fixture", creators, cover_url: cover,
    extensions: { bvid, aid: "170001", comment_count: 0 },
  } }
  service.download = async () => { throw new Error("Unexpected video download") }
  return service
}

test("Bilibili video metadata preserves the primary creator avatar", async () => {
  const info = await previewService([
    { name: "Primary UP", ref: "bilibili:user:42", avatar_url: " //i0.hdslb.com/bfs/face/avatar.jpg@96w_96h.webp " },
    { name: "Second UP", avatar_url: "https://i1.hdslb.com/bfs/face/second.jpg" },
  ]).getVideoInfo({ bvid })
  expect(info).toMatchObject({ avatar, cover, owner: "Primary UP / Second UP", ownerId: "42" })
})

test("Bilibili video metadata tolerates missing or malformed primary avatars", async () => {
  for (const avatar_url of [undefined, null, "", "  ", 42, { url: avatar }]) {
    const info = await previewService([
      { name: "Primary UP", avatar_url }, { name: "Second UP", avatar_url: avatar },
    ]).getVideoInfo({ bvid })
    expect(info.avatar).toBeUndefined()
    expect(info.cover).toBe(cover)
    expect(info.owner).toBe("Primary UP / Second UP")
  }
  expect((await previewService([]).getVideoInfo({ bvid })).avatar).toBeUndefined()
})

test("Bilibili quoted previews pass the optional avatar to the card without downloading video", async () => {
  const models = [], replies = []
  const render = spyOn(renderService, "renderTemplate").mockImplementation(async (template, model) => {
    models.push([template, model])
    return Buffer.from([1, 2, 3])
  })
  const config = spyOn(globalConfig, "loadGlobalConfig").mockResolvedValue({ bilibili: {}, permissions: {}, tuneweave: {} })
  let avatar_url = "//i0.hdslb.com/bfs/face/avatar.jpg@96w_96h.webp"
  const api = createBilibiliVideoCommands({ settings: async () => ({ parseVideoLink: true }),
    createService: () => previewService([{ name: "Primary UP", avatar_url }]),
  })
  const context = { message_type: "private", self_id: 99, user_id: 42, reply_id: 1,
    lookupReply: async () => ({ user_id: 42, message: [{ type: "json", data: { meta: { news: { jumpUrl: link } } } }] }),
    reply: async message => { replies.push(message); return true },
  }
  try {
    expect(await api.fallback("解析", context)).toEqual([])
    expect(models[0]).toMatchObject(["bilibili-info", { avatar, cover, owner: "Primary UP" }])
    avatar_url = undefined
    expect(await api.fallback("解析", context)).toEqual([])
    expect(models[1]).toMatchObject(["bilibili-info", { cover, owner: "Primary UP" }])
    expect(models[1][1].avatar).toBeUndefined()
    expect(replies).toHaveLength(2)
    expect(replies.every(message => message.type === "image")).toBe(true)
  } finally {
    await api.dispose()
    config.mockRestore()
    render.mockRestore()
  }
})
