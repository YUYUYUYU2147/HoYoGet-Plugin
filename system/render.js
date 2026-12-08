import { config } from '#HoYoGet';
import fs from 'node:fs';
import { bustTplCache } from './tpl_cache.js';
// 临时自测：验证 system/ 下的模块是否随热重载重新求值。
// 置于模块顶层 —— 只要本模块被重新加载就会输出一行，无需触发任何指令。
// 日志之外再落盘一份标记，避免日志被过滤或 console 未被捕获导致误判。
// 验证通过后删除本段。
logger.info?.('[HoYoGet][热重载自测] system/render.js 模块已加载');
try { fs.appendFileSync('./plugins/HoYoGet-Plugin/temp/hot_reload.log', `${new Date().toISOString()} render.js 模块加载\n`) } catch (_) { }
/* 渲染尺寸与出图体积约束
   本机 pm2 对 JiuLi 设了 768MB 的内存上限，超限即被杀掉重启。实测
   4480x7757 的面板长图（dsf 3.2）在 Chromium 位图 + sharp 解码上就会
   逼近这个上限，因此把像素密度封顶在 2.0 倍（约 2800px 宽），并压制
   sharp 的常驻缓存与并发，避免单张图把进程推到重启。
   QQ 服务端对图片消息会缩到 1600px 宽，2800px 冗余量已经够用。 */
const MAX_DSF = 2
// QQ NT 对 rich media 的实际可传体积低于 4 MB；排期长图常落在 3.6~3.8 MB，
// 仍会被服务端拒绝，因此在发送前把图片收口到 3 MB 以内。
const SHRINK_MAX_BYTES = 3 * 1024 * 1024
// QQ NT 对单张图片的高度限制比文件体积更容易触发；超过约 32K 像素
// 即使只有 1MB 也会被 rich media transfer 拒绝，留 30K 作为安全上限。
const SHRINK_MAX_HEIGHT = 30000
const SHRINK_QUALITY_STEPS = [92, 88, 84, 78, 70]
const SHRINK_MIN_WIDTH = 1200
const SHRINK_SCALE_STEP = 0.85

/* sharp 只在首次用到时加载，并关闭缓存、限制并发，降低解码大图时的内存峰值。 */
let sharpPromise = null
function getSharp() {
  if (!sharpPromise) {
    sharpPromise = (async () => {
      const sharp = (await import('sharp')).default
      sharp.cache(false)
      sharp.concurrency(1)
      return sharp
    })()
  }
  return sharpPromise
}

/* 从 segment、Buffer、base64 字符串中取出图像字节，并给出对等的回包方式。
   框架的 segment.image(file) 返回 { type, file, name } —— file 直接在顶层，
   没有 data 字段；传入 Buffer 时 file 就是 Buffer，只有在转发给协议端时才
   转成 base64:// 字符串。两种形态都要取到，否则收口会静默跳过。 */
function unpackImage(img) {
  if (Buffer.isBuffer(img)) return { buf: img, pack: b => b }
  const seg = img && typeof img === 'object' ? img : null
  const file = seg ? (seg.file ?? seg.data?.file) : (typeof img === 'string' ? img : null)
  if (Buffer.isBuffer(file)) return { buf: file, pack: b => (seg ? { ...seg, file: b } : b) }
  if (typeof file !== 'string' || !file.startsWith('base64://')) return null
  const raw = file.slice('base64://'.length)
  if (!raw) return null
  return {
    buf: Buffer.from(raw, 'base64'),
    pack: b =>
      seg
        ? { ...seg, file: `base64://${b.toString('base64')}` }
        : `base64://${b.toString('base64')}`,
  }
}

async function shrinkImage(img) {
  const unpacked = unpackImage(img)
  if (!unpacked || !unpacked.buf.length) {
    logger.debug?.(
      `[HoYoGet][render] 出图收口跳过：未识别的图片载荷（${typeof img}${img && typeof img === 'object' ? '/' + typeof img.file : ''}）`,
    );
    return img
  }
  const src = unpacked.buf
  try {
    const sharp = await getSharp()
    const meta = await sharp(src).metadata()
    const w = meta.width || 0
    const h = meta.height || 0
    if (!w || !h) return img
    if ((meta.pages || 1) > 1) return img
    if (src.length <= SHRINK_MAX_BYTES && h <= SHRINK_MAX_HEIGHT) return img
    /* 超阈值时优先「保持分辨率、转 JPEG 降质量」，不要先缩宽度：
       缩放会让所有列变窄、文字发糊（*深渊 曾因此整图被缩到 2288 宽）。 */
    const encode = (pipe, q) => pipe.jpeg({ quality: q, mozjpeg: true })
    const steps = SHRINK_QUALITY_STEPS
    // 先把极端长图按比例压到安全高度，再继续按体积收口；这样不改变
    // 内容比例，也避免 QQ 因尺寸而拒绝一张体积已经很小的图片。
    let width = h > SHRINK_MAX_HEIGHT ? Math.max(1, Math.floor((w * SHRINK_MAX_HEIGHT) / h)) : w
    let best = null
    let bestQ = 0
    let picked = null
    for (let round = 0; round < 6; round++) {
      for (const q of steps) {
        const buf = await encode(
          sharp(src, { animated: false, sequentialRead: true }).resize({
            width,
            withoutEnlargement: true,
          }),
          q,
        ).toBuffer()
        if (!best || buf.length < best.length) {
          best = buf
          bestQ = q
        }
        if (buf.length <= SHRINK_MAX_BYTES) {
          picked = buf
          bestQ = q
          break
        }
      }
      if (picked) break
      width = Math.round(width * SHRINK_SCALE_STEP)
      if (width < SHRINK_MIN_WIDTH) break
    }
    const out = picked || best
    if (!out || out.length >= src.length) return img
    const outMeta = await sharp(out).metadata()
    logger.info(
      `[HoYoGet][render] 出图收口 ${w}x${h} ${(src.length / 1024).toFixed(0)}KB → ${outMeta.width}x${outMeta.height} q${bestQ} ${(out.length / 1024).toFixed(0)}KB`,
    )
    return unpacked.pack(out)
  } catch (err) {
    logger.warn?.(`[HoYoGet][render] 出图收口跳过，按原图发送：${err?.message || err}`)
    return img
  }
}

/* 多页长图逐页发送。
   puppeteer 的 multiPage 模式返回的是 Buffer[]（每页一段），
   如果直接 e.reply(数组)，协议端会把多张图纵向拼成一条极窄长图
   （实测 800x14814，内容被压得看不清）。这里逐页发：
   第一页用普通 image 消息，后续页依次发送；返回最后一次 reply 结果供
   %原图 之类缓存 message_id。单张 Buffer 仍走原来的单次发送。 */
export async function sendRenderResult(e, payload) {
  const segment = globalThis.segment
  // Chromium 在位图超过尺寸上限、页面崩溃等情况下可能返回空 Buffer。
  // 空图交给 OneBot 只会得到 rich media transfer failed，还会掩盖真正原因。
  const isEmptyImage = value => Buffer.isBuffer(value) && value.length === 0
  if (!payload || isEmptyImage(payload)) {
    logger.error?.('[HoYoGet][render] 渲染结果为空，跳过图片发送')
    return e.reply('图片渲染失败（截图结果为空），请稍后重试。', true, { recallMsg: 60 })
  }
  const fileList = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.file)
      ? payload.file
      : Array.isArray(payload?.data?.file)
        ? payload.data.file
        : null
  if (fileList) {
    const list = fileList.filter(value => value && !isEmptyImage(value))
    if (!list.length) {
      logger.error?.('[HoYoGet][render] 渲染结果为空，跳过图片发送')
      return e.reply('图片渲染失败（截图结果为空），请稍后重试。', true, { recallMsg: 60 })
    }
    let last = null
    for (let i = 0; i < list.length; i++) {
      const img = await shrinkImage(list[i])
      const message = payload?.type === 'image'
        ? (Array.isArray(payload.file)
          ? { ...payload, file: img }
          : { ...payload, data: { ...payload.data, file: img } })
        : segment.image(img)
      logger.info(`[HoYoGet][render] 逐页发送第 ${i + 1}/${list.length} 页`)
      last = await e.reply(message)
    }
    return last
  }
  if (Buffer.isBuffer(payload)) return e.reply(segment.image(payload))
  return e.reply(payload)
}

/* 对端连接短暂抖动时发送会抛错，隔几秒重试一次，避免整张图丢掉。 */
async function sendWithRetry(e, img) {
  try {
    return await e.reply(img);
  } catch (err) {
    logger.warn?.('[HoYoGet][render] 图片发送失败，3 秒后重试：' + (err?.message ? err.message : err));
    await new Promise(r => setTimeout(r, 3000));
    return await e.reply(img);
  }
}

/**
 * 锅巴「图片渲染精度」(img_quality, %) → CSS 缩放倍数。
 *
 * 统一映射：scale = (img_quality / 100) * 2.4，最低 1。
 * 原先只有走本文件 render() 的图会用到它；直接调 puppeteer.render 的那些页面
 * （如崩三深渊）写死了 transform:scale(1) + 无效的 deviceScaleFactor，结果只有 1 倍像素、发糊。
 * 现在导出给那些页面复用，让锅巴里的精度设置作用于整个插件。
 */
export function qualityScale() {
  const q = Number(config().img_quality)
  const scale = (Number.isFinite(q) ? q : 80) / 100 * 2.4
  return Math.max(1, scale)
}

/** 给 <body {{sys.scale}}> 用的缩放样式串（zoom 在元素截图下更稳定） */
export function scaleStyle() {
  return `style=zoom:${qualityScale()}`
}


/* 统一的版权兜底：模板缺少版权时补一段页脚。
   只改 Renderer 的内存缓存，不动磁盘上的模板文件 —— 避免首次渲染把源文件改掉。
   样式内联，不依赖各模板自己的 CSS。 */
const COPYRIGHT_FOOTER_HTML = [
  '<div class="hoyoget-copyright" style="text-align:center;padding:10px 0 6px;font-size:12px;letter-spacing:.04em;opacity:.75">',
  '<span style="color:#ff4d4f;font-weight:600">from 米哈游</span>',
  '</div>',
].join('')

let RendererRef = null
async function getRenderer() {
  if (RendererRef !== null) return RendererRef
  try {
    const mod = await import('../../../lib/renderer/Renderer.js')
    RendererRef = mod.default || mod
  } catch {
    RendererRef = undefined
  }
  return RendererRef
}

async function ensureCopyright(tplFile) {
  try {
    const Renderer = await getRenderer()
    if (!Renderer?.html) return
    // 先确保缓存已按磁盘内容刷新，再判断/注入
    bustTplCache(tplFile)
    let html = Renderer.html[tplFile]
    const diskHtml = fs.readFileSync(tplFile, 'utf8')
    if (html === undefined) {
      html = diskHtml
      Renderer.html[tplFile] = html
    }
    if (!html) return
    /* 旧版自动注入没有标记，且会被判断成「模板缺少版权」逐次叠加。
       发现旧注入块时先回退到磁盘原文，再按新规则判断一次。 */
    const legacyFooter = /<div style="text-align:center;padding:10px 0 6px;font-size:12px;letter-spacing:\.04em;opacity:\.75">\s*<span style="color:#ff4d4f;font-weight:600">from 米哈游<\/span>\s*<\/div>/i
    if (legacyFooter.test(html)) {
      html = diskHtml
      Renderer.html[tplFile] = html
    }
    // 模板已有版权/页脚（copy、copyright、footer、from 米哈游）就不再注入
    if (/copy\(\)|copyright-from|class=["'][^"']*copyright|class=["'][^"']*hoyoget-copyright|from\s*米哈游|\{\{\s*footer\s*\}\}|\{\{\s*include\s+[^}]*footer/i.test(html)) return
    if (!/<\/body>/i.test(html)) return
    /* 优先注入到 #container 内。渲染器截图时优先取 #container，旧逻辑统一塞在
       </body> 前，对带 #container 的模板等于没注入（截图里根本看不到版权）。
       按同名标签深度找到容器的闭合标签，再把统一居中版权放在它前面。 */
    const container = html.match(/<(main|div)\b[^>]*\bid=["']container["'][^>]*>/i)
    if (container) {
      const tag = container[1]
      const tagRe = new RegExp(`<${tag}\\b[^>]*>|</${tag}\\s*>`, 'gi')
      tagRe.lastIndex = container.index
      let depth = 0
      let insertAt = -1
      let matched
      while ((matched = tagRe.exec(html))) {
        if (matched[0][1] === '/') {
          depth--
          if (depth === 0) {
            insertAt = matched.index
            break
          }
        } else {
          depth++
        }
      }
      if (insertAt >= 0) {
        Renderer.html[tplFile] = html.slice(0, insertAt) + `${COPYRIGHT_FOOTER_HTML}\n` + html.slice(insertAt)
        globalThis.logger?.debug?.(`[HoYoGet][render] 已为 ${String(tplFile).split('/resources/')[1] || tplFile} 补上版权注释（#container 内）`)
        return
      }
    }
    Renderer.html[tplFile] = html.replace(/<\/body>/i, `${COPYRIGHT_FOOTER_HTML}\n</body>`)
    globalThis.logger?.debug?.(`[HoYoGet][render] 已为 ${String(tplFile).split('/resources/')[1] || tplFile} 补上版权注释`)
  } catch (err) {
    globalThis.logger?.debug?.(`[HoYoGet][render] 版权注入失败：${err?.message || err}`)
  }
}

async function render(path, data_, cfg) {
  let tplFile =
    data_.tplFile || process.cwd() + '/plugins/HoYoGet-Plugin/resources/' + path + '.html';
  /* 框架缓存了模板内容，chokidar 监听在部分环境失效 —— 改完 html 出图还是旧样子。
     按 mtime/size 主动失效，改模板即时生效。 */
  bustTplCache(tplFile);
  /* 版权注释统一兜底：模板里没有 {{@copy()}} / copyright 的，渲染前自动补一段，
     避免个别页面忘了写、出图底部没有「from 米哈游」。
     补在 </body> 之前，用内联样式保证不依赖各模板自己的 CSS。 */
  await ensureCopyright(tplFile);
  let { e } = cfg;
  if (!e.runtime) {
    logger.error('未找到e.runtime');
  }
  if (path.includes('bilibili')) {
    data_.emoji = config().emoji;
  }
  /* 抽卡记录默认不分页：视图层已把每池五星截到最近 60 个，单图高度可控。
     多页截图在 QQ 里会被拼成一条极窄长图，体验很差；仅调用方显式 open 时才走。 */
  const autoMultiPage = cfg.multiPage !== undefined
    ? cfg.multiPage
    : (data_?.multiPage === true)
  const img = await e.runtime.render('米哈游', path, data_, {
    retType: 'base64',
    fullPage: cfg.fullPage !== false,
    ...(autoMultiPage ? { multiPage: true, multiPageHeight: cfg.multiPageHeight || 4000 } : {}),
    beforeRender({ data }) {
      // 本地图标（wiki/imgs/*.png）的相对路径必须按实际落盘深度算，不能写死：
      // 框架把 HTML 存在 ./temp/html/小花火/{path}/{saveId}.html，
      // 从那张 HTML 所在目录回到 TRSS-Yunzai 根要上跳「path 段数 + 3」层：
      //   wiki/gs_role_nk（2 段）→ temp/html/小花火/wiki/gs_role_nk → 5 层
      //   abyss_report/nanoka_report_sr（2 段）→ temp/html/HoYoGet/… → 5 层
      // 实测过 4 层不通（CSS 404），框架默认的 3+段数 才是对的，这里保持一致。
      // 写死层数会让 CSS 和图标全部 404 —— 页面上就变成没样式的裸 HTML：
      // 原图按原始尺寸铺开（攻略区几张武器图能占几千 px）、
      // 正文字号回到默认、角色详细那种长段落也不换行约束，图高能到 7000+ px。
      const depth = path.split('/').filter(Boolean).length + 3;
      const ppath = '../'.repeat(depth) + 'plugins/HoYoGet-Plugin/resources/';
      const scale = cfg.pct || qualityScale()
      /* 允许单页按需放宽像素密度（cfg.maxDsf），大长图仍用全局 MAX_DSF 兜内存 */
      const dsf = cfg.dsf ? Math.min(Number(cfg.dsf) || 0, Number(cfg.maxDsf) || MAX_DSF) : 0
      return {
        sys: {
          // dsf 模式不走 CSS zoom：Chromium 在 `zoom` 下元素截图会按未缩放盒裁剪，
          // 内容比量到的高度高一截时底部就被切掉（实测绝区零面板尾部的排名/版权行消失）。
          // 改成 zoom:1 + deviceScaleFactor 截图，布局尺寸不变、像素密度一样。
          scale: dsf ? 'style=zoom:1' : `style=zoom:${scale}`,
        },
        ...(dsf ? { deviceScaleFactor: dsf } : {}),
        /* 框架默认 jpeg q90；这里拉满，避免二次有损压缩 */
        quality: 100,
        ...data_,
        ...(autoMultiPage ? {
          multiPage: true,
          multiPageHeight: cfg.multiPageHeight || data_.multiPageHeight || 4000,
        } : {}),
        // 自定义模板目录（模板里 <% include(_tpl_path+'/x.html') %> 用），默认仍是框架给的 miao 目录
        ...(data_.tplPath ? { _tpl_path: data_.tplPath } : {}),
        ppath: data_.ppath || ppath,
        tplFile: tplFile,
        saveId: path.split('/')[path.split('/').length - 1],
      };
    },
  });
  // 超大长图会被 QQ NT 拒绝传输；正常尺寸保持原样，只压缩超阈值图片。
  const payload = await shrinkImage(img);
  // ret:true 时由 render 统一用图片消息自发送；调用方不要再 e.reply，否则会重复发送。
  // 发送成功则返回 e.reply 的结果（含 message_id，供 %原图 等缓存用），失败/未发送才返回图片本身。
  if (cfg.ret && e) {
    const sent = await sendWithRetry(e, payload);
    return sent ?? payload;
  }
  return payload;
}
export default render;
