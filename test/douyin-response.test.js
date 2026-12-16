import { expect, test } from "bun:test"
import { fetchWebDetail } from "../services/douyin/api.ts"
import { normalizeDouyinWork, selectVideoSources, videoSources } from "../services/douyin/model.ts"
import { detailFromRouter } from "../services/douyin/ssr.ts"
import { DouyinService } from "../services/douyin/service.ts"

const id = "7656832159801511209"
const other = "7681200077788977514"
const image = "https://fixture.douyinpic.com/image.png"
const clip = "https://fixture.douyincdn.com/clip.mp4"

test("ByteVC2 sources cannot return through fallback aliases and HEVC fallback stays available", () => {
  for (const marker of [{ is_bytevc1: 2 }, { video_extra: '{"v_gear_id":"bvc2_1080p"}' },
    { play_addr: { url_list: [clip], url_key: "video_bytevc2" } }]) {
    const video = { bit_rate: [{ play_addr: { url_list: [clip] }, ...marker }],
      play_addr: { url_list: [clip] }, download_addr: { url_list: [clip] },
      play_addr_h264: { url_list: [clip] }, play_addr_265: { url_list: [clip + "?hevc=1"] } }
    expect(videoSources(video)).toMatchObject([{ urls: [clip + "?hevc=1"], codec: "h265" }])
    expect(videoSources({ ...video, play_addr_265: undefined })).toEqual([])
    expect(videoSources({ ...video, play_addr_h264: { url_list: [clip + "?avc=1"] } })[0])
      .toMatchObject({ urls: [clip + "?avc=1"], codec: "h264" })
  }
  expect(videoSources({ play_addr_h264: { url_key: "bvc2_fallback", url_list: [clip] } })).toEqual([])
});

test("抖音作品回包只接受完整对象及对应的精确编号", async () => {
  const read = payload => fetchWebDetail(id, "", {
    sign: () => "fixture",
    fetch: async () => Response.json(payload),
  })
  for (const payload of [null, [], false, "text", { status_code: 0, aweme_detail: { aweme_id: other } },
    { status_code: 0, aweme_detail: { aweme_id: Number(id) } }]) {
    await expect(read(payload)).rejects.toMatchObject({ code: "api_empty" })
  }
  await expect(read({ status_code: 0, aweme_detail: { aweme_id: id } })).resolves.toMatchObject({ aweme_id: id })
  const calls = []
  const service = new DouyinService({ visitor: { get: async () => "" }, sign: () => "fixture",
    fetch: async input => {
      calls.push(new URL(input).pathname)
      return Response.json({ status_code: 2, status_msg: "该作品为私密作品" })
    },
  })
  await expect(service.getInfo({ id })).rejects.toMatchObject({ code: "unavailable" })
  expect(calls).toEqual(["/aweme/v1/web/aweme/detail/"])
})

test("分享页跳过错作品和畸形列表，保留同稿件的明确不可见结果", () => {
  const matched = { aweme_id: id, desc: "正确作品" }
  const rows = {
    malformed: { videoInfoRes: { item_list: { field: "not a list" } } },
    wrong: { itemId: other, videoInfoRes: { status_msg: "私密", item_list: [{ aweme_id: other }] } },
    same: { itemId: id, videoInfoRes: { item_list: [null, Number(id), { aweme_id: Number(id) }, matched] } },
  }
  expect(detailFromRouter({ loaderData: rows }, id)).toEqual(matched)
  expect(() => detailFromRouter({ loaderData: { ...rows, denial: { itemId: id, videoInfoRes: { status_msg: "不可见" } } } }, id))
    .toThrow("不可见")
  expect(() => detailFromRouter({ loaderData: { malformed: rows.malformed, wrong: rows.wrong } }, id)).toThrow("没有可用")
})

test("抖音混合图组和清晰度缺项保留有效项、原编号和实际统计", () => {
  const work = normalizeDouyinWork({ aweme_id: id, desc: "实况", preview_title: {}, author: { nickname: {} },
    statistics: { digg_count: 0, comment_count: false, collect_count: [], share_count: "12", play_count: 2.5 },
    images: [null, { clip_type: 5, url_list: [image], video: { bit_rate: [null, false], play_addr_h264: { url_list: [clip] } } }],
  }, { expectedId: id })
  expect(work).toMatchObject({ type: "live_photo", title: "实况", owner: "", cover: image,
    stat: { like: 0, reply: undefined, favorite: undefined, share: 12, view: undefined },
    media: [
      { index: 1, type: "image", urls: [], sources: [] },
      { index: 2, type: "live_photo", urls: [image], sources: [{ urls: [clip], codec: "h264" }] },
    ],
  })
  expect(work.warnings).toEqual(["第 1 项缺少媒体地址"])
  expect(() => normalizeDouyinWork({ aweme_id: Number(id), images: [{ url_list: [image] }] })).toThrow("ID 不匹配")
})

test("抖音文章保留实际可读正文及图片，空文章不会生成只有标题的附件", () => {
  const work = normalizeDouyinWork({ aweme_id: id, aweme_type: 163, article_info: {
    article_title: "有效文章",
    article_content: { markdown: "前文 ![封面](" + image + ") 后文" },
    fe_data: { image_list: [null, false, { markdown_url: image, high_image_url: image + "?quality=high" }] },
  } })
  expect(work.article.blocks).toEqual([{ type: "text", text: "前文" }, { type: "image", urls: [image + "?quality=high", image], caption: "封面" },
    { type: "text", text: "后文" }])
  expect(normalizeDouyinWork({ aweme_id: id, aweme_type: 163, desc: "只有可读简介" }).article.blocks)
    .toEqual([{ type: "text", text: "只有可读简介" }])
  expect(() => normalizeDouyinWork({ aweme_id: id, aweme_type: 163, article_info: { article_title: "无内容" } }))
    .toThrow("缺少可用的文章正文")
  expect(normalizeDouyinWork({ aweme_id: id, article_info: [], video: { play_addr: { url_list: [clip] } } }).type)
    .toBe("video")
})

test("显式清晰度把 2k 与 1440p、4k 与 2160p 视为同档，并保留同档编码优先级", () => {
  const source = (quality, codec, format = "mp4") => ({ urls: [clip + "?tag=" + quality], quality, codec, format })
  const hdr = source("2160p", "h265"), four = source("4k", "h264")
  const two = source("2k", "h265"), hd = source("1440p", "h264"), excluded = source("1440p", "h264", "webm")
  const sources = [hdr, four, two, hd, excluded]
  expect(selectVideoSources(sources, { quality: "2k" })).toEqual([hd, two, four, hdr])
  expect(selectVideoSources(sources, { quality: "1440p" })).toEqual([hd, two, four, hdr])
  expect(selectVideoSources(sources, { quality: "2160p" })).toEqual([four, hdr, hd, two])
})

test("普通作品详情故障时保留同一公开分享页预览，双源失败有明确回执", async () => {
  const attempted = []
  let hasPublicPage = true
  const service = new DouyinService({ visitor: { get: async () => "" }, sign: () => "fixture",
    async fetch(input) {
      const { pathname } = new URL(input)
      attempted.push(pathname)
      if (pathname === "/aweme/v1/web/aweme/detail/") return new Response(null, { status: 503 })
      expect(pathname).toBe("/share/video/" + id + "/")
      if (!hasPublicPage) return new Response("<html>empty</html>")
      return new Response(`<script>window._ROUTER_DATA=${JSON.stringify({ loaderData: {
        entry: { itemId: id, videoInfoRes: { item_list: [{ aweme_id: id, desc: "同作品公开预览", images: [{ url_list: [image] }] }] } },
      } })}</script>`)
    },
  })
  const check = () => service.getInfo({ id })
  await expect(check()).resolves.toMatchObject({
    id, source: "ssr", title: "同作品公开预览", warnings: expect.arrayContaining([expect.stringContaining("分享页面")]),
  })
  hasPublicPage = false
  await expect(check()).rejects.toMatchObject({ code: "parse_failed" })
  expect(attempted).toEqual(Array.from({ length: 2 }, () => [
    ...Array(3).fill("/aweme/v1/web/aweme/detail/"), "/share/video/" + id + "/",
  ]).flat())
})

test('HEIC cover candidates preserve later compatible URLs without rewriting downloads', async () => {
  const {staticImageUrls}=await import('../services/douyin/model.ts');
  const heic='https://fixture.douyinpic.com/cover.heic';
  const jpeg='https://fixture.douyinpic.com/cover.jpg';
  expect(staticImageUrls([heic,'https://fixture.douyinpic.com/image?format=heif',jpeg])).toEqual([jpeg]);
  expect(staticImageUrls('https://fixture.douyinpic.com/image?mime=image%2Fheic')).toEqual([]);
  expect(staticImageUrls('https://fixture.douyinpic.com/heic-word.jpg')).toEqual(['https://fixture.douyinpic.com/heic-word.jpg']);
  const work=normalizeDouyinWork({aweme_id:id,images:[{url_list:[heic,jpeg]}],video:{origin_cover:{url_list:[heic]},cover:{url_list:[jpeg]}},author:{avatar_thumb:{url_list:[heic,jpeg]}}});
  expect(work.cover).toBe(jpeg);expect(work.author.avatar).toBe(jpeg);
  expect(work.media[0].urls).toEqual([heic,jpeg]);
  expect(normalizeDouyinWork({aweme_id:id,images:[{url_list:[heic]}]}).cover).toBe('');
});

test('article image URL lists keep compatible fallbacks after HEIC high-resolution candidates', () => {
  const heic='https://fixture.douyinpic.com/high.heic',jpeg='https://fixture.douyinpic.com/original.jpg',markdown='https://fixture.douyinpic.com/markdown.jpg';
  const work=normalizeDouyinWork({aweme_id:id,article_info:{article_content:{markdown:`![photo](${markdown})`},fe_data:{image_list:[{markdown_url:markdown,ai_high_image_url:heic,high_image_url:heic,origin_image_url:jpeg}]}}});
  expect(work.article.blocks.find(block=>block.type==='image').urls).toEqual([jpeg,markdown]);
});

test("clip slides retain their video while using their own cover when the picture is empty", () => {
  const cover = {url_list: [image], width: 720, height: 1280}
  for (const key of ['cover', 'origin_cover']) {
    const work = normalizeDouyinWork({aweme_id:id, images:[{url_list:[], clip_type:4,
      video:{play_addr_h264:{url_list:[clip]}, [key]:cover}}]})
    expect(work.type).toBe('gallery')
    expect(work.media[0]).toMatchObject({type:'video', urls:[image], width:720, height:1280})
    expect(work.media[0].sources[0].urls).toEqual([clip])
    expect(work.cover).toBe(image)
  }
  const own = image + '?own=1'
  const work = normalizeDouyinWork({aweme_id:id, images:[{url_list:[own], width:100, height:200, clip_type:4,
    video:{play_addr_h264:{url_list:[clip]}, cover}}]})
  expect(work.media[0]).toMatchObject({urls:[own], width:100, height:200})
  const onlyVideo = normalizeDouyinWork({aweme_id:id, images:[{clip_type:4, video:{play_addr_h264:{url_list:[clip]}}}]})
  expect(onlyVideo.media[0].sources[0].urls).toEqual([clip])
  expect(onlyVideo.media[0].urls).toEqual([])
})

test("direct video codec flags exclude unsupported aliases and preserve HEVC", () => {
  const address = { url_list: [clip] }
  expect(videoSources({ play_addr: address, is_h265: 1 })[0].codec).toBe("h265")
  expect(videoSources({ play_addr: address, download_addr: address, is_h265: 2 })).toEqual([])
  expect(videoSources({ play_addr: address, is_h265: 2, play_addr_h264: { url_list: [clip + "?avc"] } })[0].codec).toBe("h264")
})

test("video cover preference stays within the original field before falling back", () => {
  const cover = video => normalizeDouyinWork({ aweme_id: id, video: { play_addr: { url_list: [clip] }, ...video } }).cover
  const small = image.replace("image.png", "100x100.png")
  const scaled = { url_list: [image + "?scaled"] }
  expect(cover({ origin_cover: { url_list: [small, image] }, cover_original_scale: scaled })).toBe(image)
  expect(cover({ origin_cover: { url_list: [small] }, cover_original_scale: scaled })).toBe(small)
  expect(cover({ cover_original_scale: scaled, cover: { url_list: [image] } })).toBe(image + "?scaled")
  expect(cover({ animated_cover: { url_list: [image] } })).toBe(image)
})

test("work music author falls back without requiring a musician account", () => {
 const input={aweme_id:id,desc:'fixture',video:{play_addr_h264:{url_list:[clip]}}};
 for(const [music,author] of [
  [{original_musician_display_name:'  Original  ',owner_nickname:'Owner',author:'Credit'},'Original'],
  [{original_musician_display_name:' ',owner_nickname:' Owner ',author:'Credit'},'Owner'],
  [{original_musician_display_name:null,owner_nickname:'',author:'Credit'},'Credit'],
  [{original_musician_display_name:{},owner_nickname:[],author:null},''],
 ])expect(normalizeDouyinWork({...input,music:{id:'123',title:'fixture',...music}},'web').music.author).toBe(author);
});

test('filtered HTTP200 work responses are classified before empty-detail retry or SSR fallback', async () => {
  for (const [reason, code] of [['private_filter', 'unavailable'], ['status_self_see', 'unavailable'],
    ['base_charge_limit_source', 'source_restricted'], ['unknown_filter', 'content_filtered']]) {
    const requests = []
    let visitors = 0
    const service = new DouyinService({ visitor: { get: async () => { visitors++; return '' } }, sign: () => 'fixture',
      fetch: async input => { requests.push(new URL(input).pathname); return Response.json({ status_code: 0, filter_detail: { filter_reason: reason } }) },
    })
    await expect(service.getInfo({ id })).rejects.toMatchObject({ code })
    expect(requests).toEqual(['/aweme/v1/web/aweme/detail/'])
    expect(visitors).toBe(1)
  }
})

test('HTTP403 keeps its status and stops alternate detail fetching', async () => {
  const requests = []
  const service = new DouyinService({ visitor: { get: async () => '' }, sign: () => 'fixture',
    fetch: async input => { requests.push(new URL(input).pathname); return new Response('{}', { status: 403 }) },
  })
  await expect(service.getInfo({ id })).rejects.toMatchObject({ code: 'api_http', httpStatus: 403 })
  expect(requests).toEqual(['/aweme/v1/web/aweme/detail/'])
})


test('HTTP403 Argus denial does not refresh the visitor or request SSR', async () => {
  let requests = 0
  let visitors = 0
  const service = new DouyinService({ visitor: { get: async () => { visitors++; return '' } }, sign: () => 'fixture',
    fetch: async () => { requests++; return new Response('ArgusSecurityPlugin Uifid Not Found', { status: 403 }) },
  })
  await expect(service.getInfo({ id })).rejects.toMatchObject({ code: 'risk_control', httpStatus: 403 })
  expect(requests).toBe(1)
  expect(visitors).toBe(1)
})

test('HTTP429 never restarts visitor acquisition or switches to SSR after the HTTP read budget', async () => {
  const requests = []
  let visitors = 0
  const service = new DouyinService({ visitor: { get: async () => { visitors++; return '' } }, sign: () => 'fixture',
    fetch: async input => { requests.push(new URL(input).pathname); return new Response('{}', { status: 429 }) },
  })
  await expect(service.getInfo({ id })).rejects.toMatchObject({ code: 'api_http', httpStatus: 429 })
  expect(requests.length).toBeLessThanOrEqual(3)
  expect(requests.every(path => path === '/aweme/v1/web/aweme/detail/')).toBe(true)
  expect(visitors).toBe(1)
})
