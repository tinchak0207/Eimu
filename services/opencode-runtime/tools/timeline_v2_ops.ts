import { tool } from "@opencode-ai/plugin/tool"
import { tlCall } from "../lib/timeline-v2"

export default tool({
  description:
    "对时间线批量执行逐条操作（原子：任一条非法整批不落地）。每次必须带 timeline_id 与 base_version（来自 timeline_v2_get 的 version）；版本对不上返回 timeline_conflict，先重新读取再改。成功返回新 version 与 diff（回读确认面）。\n" +
    "时间单位一律是秒，时间线时间（不是素材时间）。画面单位：transform.x/y 以画幅宽/高为单位的偏移（0=居中，±0.5=贴边）；transform.scale 是相对「等比放入画幅」尺寸的倍数；text.style.size 以 1080 高画幅为基准的像素；shape.width/height 是画幅比例；crop 四边是各裁掉的比例；filter 四项取 -1..1；字幕默认落在画面下三分之一。轨道模型：剪映式——一条主轨（视频/图片/嵌套时间线，磁吸首尾相接，转场挂在接缝上）+ 附属轨：effect（调节层）、text（文字/HTML 组件）、overlay（叠加视频/图片/形状）、audio、caption（字幕）。\n" +
    "op 一览（每项 {op, ...}）：\n" +
    "add_asset{asset:{id,kind:video|image|audio|font|timeline,source:{type:library,library_id}|{type:upload,path}|{type:generation,task_id,url}|{type:timeline,timeline_id},probe?:{duration,width,height,has_audio},name?}} 先登记素材再引用\n" +
    "add_item{track_id,item:{type,id?,start?,duration,...},index?} 主轨用 index 排位（start 由磁吸推导）；附属轨用 start。video/audio：asset_id,in(素材入点秒),speed,volume,fade_in,fade_out；image：asset_id,motion?:ken_burns；text：text,style{size,color,align,stroke,shadow,background},transform；caption：text；shape：shape,fill,stroke,transform；html：component{html,css?},props；adjust：filter{brightness,contrast,saturation,temperature}；timeline：asset_id(kind=timeline),in,speed\n" +
    "remove_item{item_id}（主轨自动补位）· move_item{item_id,to_track_id?,start? | index?} · trim_item{item_id,edge:start|end,to}（to 是时间线时间） · split_item{item_id,at,new_id?}\n" +
    "set_props{item_id,props:{\"transform.x\":0.2,volume:0.5,...}}（点路径合并；id/type/keyframes/transition_out 不可经此改） · set_keyframes{item_id,prop,keyframes:[{t,value,ease:linear|hold|{bezier:[x1,y1,x2,y2]}}]|null}（t 相对片段起点，严格递增） · set_transition{item_id,transition:{type:dissolve|fade|...,duration}|null}（挂在该片段与下一片段的接缝）\n" +
    "add_track{kind,id?,index?} · remove_track · reorder_track · set_track{track_id,muted?,hidden?,locked?} · set_canvas{aspect?|width,height,fps,background} · set_title{title} · add_marker{t,label?} · remove_marker{id} · lock{item_id,locked} · group{item_ids,group_id?}\n" +
    "locked 的片段拒绝修改（人锁的不许你解）。人手动改过的片段，除非用户要求，不要覆盖。",
  args: {
    timeline_id: tool.schema.string().describe("目标时间线 id（不存在会被拒绝，不会在别的时间线上造片段）"),
    base_version: tool.schema.number().int().min(1).describe("你读到的 version；对不上返回 timeline_conflict"),
    ops: tool.schema.array(tool.schema.object({ op: tool.schema.string() }).passthrough()).min(1).max(200).describe("按顺序执行的 op 数组"),
    reason: tool.schema.string().min(1).describe("一句话说明为什么这么改（进决策日志）"),
  },
  async execute(args, context) {
    return tlCall(context, "/ops", "POST", {
      query: { timeline_id: args.timeline_id },
      body: { base_version: args.base_version, ops: args.ops, reason: args.reason, actor: "agent" },
      title: "时间线已修改",
      pick: (d) => ({ version: d.version, total_duration_sec: d.total_duration_sec, added: d.added, removed: d.removed, modified: d.modified, diff: d.diff, note: "diff 是本次变更摘要；新增片段的 id 在 added 里。" }),
    })
  },
})
