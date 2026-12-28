import {expect, test} from "bun:test"
import {normalizeDouyinWork, type AwemeDetail} from "../services/douyin/model.ts"

const base = {aweme_id:"7656832159801511209", images:[{url_list:["https://fixture.douyinpic.com/image.png"]}]}
const normalize = (fields: Partial<AwemeDetail>) => normalizeDouyinWork({...base,...fields})

test("work notices use explicit work fields and keep declarations separate from AI inference", () => {
  expect(normalize({is_aigc_media:true}).notices).toEqual(["作品含AI生成内容"])
  expect(normalize({is_aigc_media:true,risk_infos:{warn:true,content:"作品含 AI 生成内容"}}).notices)
    .toEqual(["作品含AI生成内容"])
  expect(normalize({risk_infos:{warn:true,content:" 作者声明：内容为虚构情节 "}}).notices)
    .toEqual(["作者声明：内容为虚构情节"])
  expect(normalize({is_aigc_media:true,risk_infos:{warn:true,content:"作者声明：仅供娱乐"}}).notices)
    .toEqual(["作品含AI生成内容","作者声明：仅供娱乐"])
  for (const value of [false,1,"true",null,{}]) expect(normalize({is_aigc_media:value}).notices).toEqual([])
  expect(normalize({desc:"作品含 AI 生成内容",author:{nickname:"作者声明：AI"}}).notices).toEqual([])
})

test("unconfirmed, malformed, overlong and markup-only notices do not appear", () => {
  for (const risk_infos of [null,[],"作品含 AI 生成内容",{warn:false,content:"hidden"},
    {warn:1,content:"hidden"},{warn:true,content:3},{warn:true,content:"x".repeat(513)},
    {warn:true,content:"<script>hidden</script>"},Object.create({warn:true,content:"hidden"})]) expect(normalize({risk_infos}).notices).toEqual([])
  expect(normalize({risk_infos:{warn:true,content:"<b>作者声明：示例</b><script>hidden</script>"}}).notices)
    .toEqual(["作者声明：示例"])
  const inherited = Object.assign(Object.create({is_aigc_media:true,risk_infos:{warn:true,content:"hidden"}}),base)
  expect(normalizeDouyinWork(inherited).notices).toEqual([])
})

test("publication retains typed raw work fields and displays only explicit work IP text", () => {
  const fields = {ip_attribution:" IP属地：浙江 ",ip_location:"legacy",city:330100,region:" cn "}
  expect(normalize(fields).publication).toEqual({raw:fields,ipAttribution:"浙江"})
  expect(normalize({ip_attribution:"",ip_location:"山东",city:"330100",region:"CN"}).publication)
    .toEqual({raw:{ip_attribution:"",ip_location:"山东",city:"330100",region:"CN"},ipAttribution:undefined})
  expect(normalize({ip_attribution:null,city:null,region:null}).publication.raw)
    .toEqual({ip_attribution:null,city:null,region:null})
  for (const ip_attribution of [null,"",[],{},3,"x".repeat(129)]) {
    expect(normalize({ip_attribution}).publication.ipAttribution).toBeUndefined()
  }
  const wrong = normalize({city:-1,region:[],ip_attribution:{},ip_location:false})
  expect(wrong.publication).toEqual({raw:{},ipAttribution:undefined})
  const authorOnly = normalize({author:{nickname:"Author",...{ip_location:"浙江",city:"330100",region:"CN"}}})
  expect(authorOnly.publication).toEqual({raw:{},ipAttribution:undefined})
  const inherited = Object.assign(Object.create({ip_attribution:"浙江",city:"330100",region:"CN"}),base)
  expect(normalizeDouyinWork(inherited).publication).toEqual({raw:{},ipAttribution:undefined})
})
