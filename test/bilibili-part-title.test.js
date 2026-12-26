import { expect, test } from "bun:test"
import { BilibiliService, formatBilibiliPreviewText } from "../services/bilibili/service.ts"

const bvid = "BV17x411w7KC", ref = "bilibili:bvid:" + bvid
const link = "https://www.bilibili.com/video/" + bvid
const title = "Main archive title"
const parts = [1, 2].map(page => ({ video_ref: ref, id: "cid:" + (100 + page), page,
  title: page === 1 ? "mmexport123456" : "Part subtitle 2", duration_ms: page * 1000 }))

function serviceFor(rows) {
  const service = new BilibiliService({ fetch: async () => { throw new Error("Unexpected network request") } })
  service.tuneRequest = async route => route.endsWith("/parts") ? rows : { video: {
    ref, title: "<strong>" + title + "</strong>", duration_ms: 3000,
    extensions: { bvid, first_cid: 101 },
  } }
  return service
}

test("single-part archive titles omit all part labels and subtitles", async () => {
  const service = serviceFor([parts[0]])
  for (const url of [link, link + "?p=1"]) {
    const info = await service.getInfo(url)
    expect(info.title).toBe(title)
    expect(formatBilibiliPreviewText(info).split("\n")[0]).toBe(info.title)
    expect(info.pages[0].part).toBe("mmexport123456")
    expect(String(info.cid)).toBe("101")
    expect(info.selectedPage?.page).toBe(url.includes("?p=") ? 1 : undefined)
  }
})

test("default multi-part titles show P1 without changing the full download plan", async () => {
  const service = serviceFor([parts[1], parts[0]])
  for (const multi_page_policy of ["zip", "all"]) {
    const plan = await service.buildDownloadPlan(link, { multi_page_policy })
    expect(plan.ok).toBe(true)
    expect(plan.info.title).toBe(title + " · P1")
    expect(formatBilibiliPreviewText(plan.info).split("\n")[0]).toBe(plan.info.title)
    expect(String(plan.info.cid)).toBe("101")
    expect(plan.info.pages.find(row => row.cid === String(plan.info.cid)).page).toBe(1)
    expect(plan.info.selectedPage).toBeUndefined()
    expect(plan.info.url).toBe(link)
    expect(plan.policy).toBe(multi_page_policy)
    expect(plan.pages.map(row => [row.page, row.cid, row.part])).toEqual([
      [2, "102", "Part subtitle 2"], [1, "101", "mmexport123456"],
    ])
  }
})

test("explicit multi-part titles retain the actual selected page and CID without subtitles", async () => {
  const service = serviceFor([parts[1], parts[0]])
  for (const page of [1, 2]) {
    const plan = await service.buildDownloadPlan(link + "?p=" + page, { multi_page_policy: "zip" })
    expect(plan.ok).toBe(true)
    expect(plan.info.title).toBe(title + " · P" + page)
    expect(formatBilibiliPreviewText(plan.info).split("\n")[0]).toBe(plan.info.title)
    expect(plan.info.cid).toBe(String(100 + page))
    expect(plan.info.selectedPage).toMatchObject({ page, cid: String(100 + page), part: page === 1 ? "mmexport123456" : "Part subtitle 2" })
    expect(plan.pages).toEqual([plan.info.selectedPage])
  }
})

test("multi-part titles include the selected page when its subtitle is empty", async () => {
  const info = await serviceFor([parts[0], { ...parts[1], title: "" }]).getInfo(link + "?p=2")
  expect(info.title).toBe(title + " · P2")
  expect(formatBilibiliPreviewText(info).split("\n")[0]).toBe(info.title)
  expect(info.selectedPage.part).toBe("")
  expect(info.cid).toBe("102")
})

test("metadata without part rows keeps the archive title and default CID", async () => {
  const info = await serviceFor([]).getInfo(link)
  expect(info.title).toBe(title)
  expect(formatBilibiliPreviewText(info).split("\n")[0]).toBe(info.title)
  expect(info.cid).toBe(101)
  expect(info.selectedPage).toBeUndefined()
})
