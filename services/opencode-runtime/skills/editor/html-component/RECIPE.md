---
name: editor-html-component
description: 时间轴 HTML 动画组件配方。触发时机：做标题动效、数据卡、字幕花样、片头片尾、自定义转场、「像 PPT 那样的动画层」。组件以 html 片段挂在时间轴 text/overlay 轨，由浏览器本地按时间采样渲染。
---
<!--
来源（轮子）: 自有配方。依据 Eimu时间轴剪辑流水线PRD §6/§7（DSL item.type=html、component{html,css}、props、
              evaluate(t) 纯函数时间采样）与 PRD §11（HTML 渲染 = 本地受限沙箱，不联网）。
入库批次: 2026-11-29 时间轴工作面 v2。
-->

# HTML 组件（时间轴 html 片段）

## 形状

`add_item` 到 text 或 overlay 轨：

```
{ "type":"html", "start":2, "duration":3,
  "component": { "html":"<div class=card><h1>{{title}}</h1></div>", "css":".card{...}" },
  "props": { "title":"夏日限定" },
  "transform": {"x":0,"y":0,"scale":1}, "opacity":1 }
```

## 规则

1. **只能用静态 HTML + CSS**。不写 `<script>`、不写外链（`src=http…`、`@import`、`url(http…)`），会被渲染器丢弃并在片段上标 `unsupported`。图片用素材表里的 asset，不直接写 URL。
2. **动画由时间驱动，不靠 CSS 自播**：用 `set_keyframes` 给 `opacity / transform.* / props.*` 打关键帧，渲染器按播放头时间采样；CSS `animation` 在导出时不可复现，标 unsupported。
3. **一个组件一个意图**：标题、数据卡、字幕花样各自一个片段，别把整条片头塞进一个 html。
4. **画幅自适应**：尺寸用百分比或 `vw/vh`，不写死像素；9:16 与 16:9 都要看得过去。
5. **字号≥ 画高的 4%**，对比度够；文字用 `{{key}}` 占位符绑定 `props`（值自动转义），后续改文案只改 props，不重写 html。
6. 组件铺满整个画幅（组件内自己用定位排版）；整体位置/缩放仍可用 transform 与关键帧。
7. 写完 `timeline_v2_get` 回读，确认片段 `unsupported` 为空再交付；不为空如实告诉用户哪几项本机暂不渲染。
