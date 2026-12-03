参考 `ikenxuan/karin-plugin-kkk@4a1228e` 的 `imageUrl.ts` 与 `douyin/image.ts`，按本项目 TS/Skia 逻辑独立实现，未引入 App 接口或 HEIC 转码依赖。


抖音图集贴字合成的贴纸几何布局与图片序号设计参考自 ikenxuan/karin-plugin-kkk（提交 b5edd0bf），并按项目既有许可保留来源说明；具体实现在 Bun/TS 内部通过 Skia 完成图像合成，不引入 App 解析入口。
