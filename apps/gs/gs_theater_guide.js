import fetch from 'node-fetch';
import { config, pluginPriority, makeForwardMsg } from '#HoYoGet';

const SEARCH_API = 'https://bbs-api.miyoushe.com/painter/api/user_instant/search/list';
const GIDS_GS = 2;

// 默认攻略源：关键词|米游社UID|图片序号(英文逗号分隔，留空取全部)|作者名
const DEFAULT_SOURCES = [
  '幻想真境剧诗|137101761|0,1,2,3,4,5,6,7|祈鸢ya',
];

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function parseSources(value) {
  const lines = Array.isArray(value) ? value : String(value || '').split(/\n+/);
  const result = [];
  for (const line of lines) {
    const text = String(line || '').trim();
    if (!text || text.startsWith('#')) continue;
    const [keyword, uidText, indexText = '', author = ''] = text.split('|').map(v => v.trim());
    const uid = Number(uidText);
    if (!keyword || !Number.isSafeInteger(uid) || uid <= 0) continue;
    result.push({
      keyword,
      uid,
      indexes: String(indexText || '').split(/[,，\s]+/).filter(Boolean).map(Number).filter(v => Number.isInteger(v) && v >= 0),
      author: author || `UID${uid}`,
    });
  }
  return result.length ? result : DEFAULT_SOURCES.map(s => {
    const [keyword, uidText, indexText = '', author = ''] = s.split('|');
    return { keyword, uid: Number(uidText), indexes: indexText.split(',').map(Number).filter(Number.isInteger), author: author || `UID${uidText}` };
  });
}

function extractImages(item = {}) {
  const post = item?.post?.post || {};
  const candidates = [post.images, item?.image_list, item?.post?.image_list].filter(Array.isArray);
  let best = [];
  for (const arr of candidates) {
    const urls = (arr[0] && typeof arr[0] === 'object' && arr[0]?.url)
      ? arr.map(x => x?.url).filter(Boolean)
      : arr.filter(Boolean);
    if (urls.length > best.length) best = urls;
  }
  return best.slice();
}

function compressImg(url = '') {
  if (!url || !url.includes('upload-bbs.miyoushe.com')) return url;
  if (/\.(gif|webp)($|\?)/i.test(url)) return url;
  const base = url.split('?')[0];
  return `${base}?x-oss-process=image/resize,w_1200/quality,q_85/format,jpg`;
}

function pickImages(images = [], indexes = []) {
  if (!images.length) return [];
  const idxList = indexes.length ? indexes : [...Array(Math.min(10, images.length)).keys()];
  return idxList.filter(i => images[i]).slice(0, 10).map(i => compressImg(images[i]));
}

async function searchPosts(keyword, uid, size = 10) {
  const apiKeyword = String(keyword).replace(/[•・∙⋅]/g, '·');
  const url = `${SEARCH_API}?keyword=${encodeURIComponent(apiKeyword)}&uid=${encodeURIComponent(uid)}&size=${size}&offset=0&sort_type=2`;
  const res = await fetch(url, {
    headers: { Referer: 'https://www.miyoushe.com', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36' },
  }).then(r => r.json());
  if (!res || res.retcode !== 0) return [];
  const kw = norm(keyword);
  return (res?.data?.list || [])
    .map(v => {
      const post = v?.post?.post || {};
      return { subject: post.subject, post_id: post.post_id, images: extractImages(v) };
    })
    .filter(p => norm(p.subject).includes(kw));
}

export class gs_theater_guide extends plugin {
  constructor() {
    super({
      name: '[米哈游]原神幻想真境剧诗攻略',
      dsc: '原神幻想真境剧诗保姆级攻略取图',
      event: 'message',
      priority: pluginPriority('gs_theater_guide', 100),
      rule: [
        { reg: '^[#＃]*(?:米哈游)?(?:原神)?\\s*(?:幻想真境剧诗|幻想剧诗|剧诗)\\s*保姆级(?:攻略)?$', fnc: 'guide' },
        { reg: '^[#＃]*(?:米哈游)?(?:原神)?\\s*(?:幻想真境剧诗|幻想剧诗|剧诗)\\s*攻略源$', fnc: 'sources' },
      ],
    });
  }

  cfg() {
    return config() || {};
  }

  async guide(e) {
    const cfg = this.cfg();
    const sources = parseSources(cfg.gs_theater_guide_sources);
    const forward = String(cfg.gs_theater_guide_forward || 'on') !== 'off';
    await e.reply('正在获取幻想真境剧诗保姆级攻略，请稍后...', true, { recallMsg: 60 });

    const msg = [];
    const seen = new Set();
    for (const src of sources) {
      let posts = [];
      try {
        posts = await searchPosts(src.keyword, src.uid);
      } catch (err) {
        logger.warn?.(`[HoYoGet][gs_theater] 搜索 ${src.keyword}/${src.uid} 失败: ${err?.message || err}`);
      }
      if (!posts.length) continue;
      const post = posts[0];
      const images = pickImages(post.images, src.indexes).filter(u => !seen.has(u));
      images.forEach(u => seen.add(u));
      if (!images.length) continue;
      const lines = [`作者：${src.author}`, post.subject || src.keyword].filter(Boolean);
      if (post.post_id) lines.push(`原帖：https://www.miyoushe.com/ys/article/${post.post_id}`);
      const segs = images.map(u => segment.image(u));
      msg.push([lines.join('\n'), segs[0]]);
      for (const seg of segs.slice(1)) msg.push([seg]);
      break;
    }

    if (!msg.length) {
      return e.reply('未找到幻想真境剧诗保姆级攻略，请稍后再试或检查锅巴「原神幻想真境剧诗攻略源」。', true);
    }

    if (forward) {
      await e.reply(await makeForwardMsg(e, msg, '幻想真境剧诗保姆级攻略来啦~'));
    } else {
      for (const item of msg) await e.reply(item);
    }
    return true;
  }

  async sources(e) {
    const cfg = this.cfg();
    const sources = parseSources(cfg.gs_theater_guide_sources);
    const forward = String(cfg.gs_theater_guide_forward || 'on') !== 'off';
    const lines = sources.map(s => `${s.keyword} | UID${s.uid} | 图${s.indexes.length ? s.indexes.join(',') : '全部'} | ${s.author}`);
    return e.reply([
      '原神幻想真境剧诗攻略源：',
      ...lines,
      '',
      `合并转发：${forward ? '开（优先）' : '关（逐条发送）'}`,
      '配置键：gs_theater_guide_sources / gs_theater_guide_forward',
    ].join('\n'), true);
  }
}
