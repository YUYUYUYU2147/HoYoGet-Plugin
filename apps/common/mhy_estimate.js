import fetch from 'node-fetch';
import { makeForwardMsg, config, pluginPriority, oldPostWarn, render } from '#HoYoGet';
import { sendRenderResult } from '../../system/render.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '../..');
import { pickBiliGuide, sendBiliVideo } from '../../system/bili_guide.js';
import { getTestserverBosses, getTestserverBossTimeline, ICON_NAME_ALIAS } from '../../system/bh3_testserver_boss.js';
import { readSchedule, readBattlefieldSchedule } from '../../system/abyss_schedule.js';
import fs from 'fs';
import {
  getCurrentZzzDefenseInfoByEvent,
  getCurrentZzzDeadlyInfoByEvent,
  formatCurrentZzzDefenseInfo,
  formatCurrentZzzDeadlyInfo,
} from '../../system/zzz_challenge_info.js';

async function loadBh3BossModule() {
  const modulePath = './plugins/HoYoGet-Plugin/system/bh3_abyss_boss.js';
  const version = fs.existsSync(modulePath) ? fs.statSync(modulePath).mtimeMs : Date.now();
  return await import(`../system/bh3_abyss_boss.js?v=${version}`);
}

const SEARCH_API = 'https://bbs-api.miyoushe.com/painter/api/user_instant/search/list';
const GLOBAL_SEARCH_API = 'https://bbs-api.miyoushe.com/post/wapi/searchPosts';
const POST_FULL_API = 'https://bbs-api.miyoushe.com/post/wapi/getPostFull';
const GAME_GIDS = { abyss: 1, battlefield: 1, godwar: 1, zzz_defense: 8, zzz_deadly: 8 };
// 攻略视频直发：超过该大小的视频不下载，回退封面+链接
const VOD_TEMP_DIR = './plugins/HoYoGet-Plugin/temp/mys_vod/';
const VOD_MAX_SIZE = 50 * 1024 * 1024;

function pickGame(msg) {
  if (/原神|原石|gs/i.test(msg)) return 'gs';
  if (/星铁|星琼|sr/i.test(msg)) return 'sr';
  if (/(绝区零|绝区|ZZZ|zzz).*(式舆防卫战|式舆|防卫战|防卫|深渊)|^(#)?(式舆防卫战|式舆|防卫战|防卫)/i.test(msg)) return 'zzz_defense';
  if (/(绝区零|绝区|ZZZ|zzz).*(危局强袭战|危局|强袭战)|^(#)?(危局强袭战|危局)/i.test(msg)) return 'zzz_deadly';
  if (/绝区零|绝区|菲林|邦布券|邦布|zzz/i.test(msg)) return 'zzz';
  if (/崩坏三|崩三|水晶|bbb|bh3|！|前瞻/i.test(msg)) return 'bh3';
  if (/超弦|超炫|深渊/i.test(msg)) return 'abyss';
  if (/战场|记忆战场/i.test(msg)) return 'battlefield';
  if (/乐土|往世乐土/i.test(msg)) return 'godwar';
  if (/强袭|强袭战/i.test(msg)) return 'assault';
  return 'gs';
}

const presets = {
  gs: {
    name: '原神', tip: '原石统计获取中，请稍后...', none: '原神资源统计',
    custom: ['https://gitee.com/mingdiandianzhu/miaoresources/raw/master/predict/gs.jpg', '图片内作者'],
    args: [['原石资源统计', 285802042, [1], 'HoYo青枫']],
  },
  sr: {
    name: '崩坏：星穹铁道', tip: '星琼统计获取中，请稍后...', none: '星铁资源统计',
    custom: ['https://gitee.com/mingdiandianzhu/miaoresources/raw/master/predict/sr.jpg', '图片内作者'],
    args: [['星琼统计汇总', 137101761, [0,1,2], '祈鸢ya'], ['星琼资源统计', 285802042, [1], 'HoYo青枫']],
  },
  zzz: {
    name: '绝区零', tip: '菲林统计获取中，请稍后...', none: '绝区零资源统计',
    args: [['版本菲林汇总', 74642625, [0,1,2,3,4,5], '冰是真的菜QAQ'], ['菲林资源统计', 285802042, [0,1,2,3,4,5], 'HoYo青枫']],
  },
  zzz_defense: {
    name: '式舆防卫战', tip: '防卫战攻略获取中，请稍后...', none: '式舆防卫战攻略',
    args: [['式舆防卫战', 4068738, [0,1,2,3,4,5,6,7,8,9], '洗礼酱'], ['防卫战攻略', 285802042, [0,1,2,3,4,5], 'HoYo青枫']],
  },
  zzz_deadly: {
    name: '危局强袭战', tip: '危局强袭战攻略获取中，请稍后...', none: '危局强袭战攻略',
    args: [['危局强袭战', 4068738, [0,1,2,3,4,5,6,7,8,9], '洗礼酱'], ['危局攻略', 285802042, [0,1,2,3,4,5], 'HoYo青枫']],
  },
  bh3: {
    name: '崩坏3', tip: '水晶统计获取中，请稍后...', none: '崩坏3水晶统计',
    args: [['水晶统计', 80216695, [0,1], '五香麻辣小兔头']],
  },
  abyss: {
    name: '超弦空间', tip: '深渊攻略/速报获取中，请稍后...', none: '深渊攻略',
    args: [['红莲', 30269990, [0,1,3,4,5,6,7,8,9,10,11,12,13,14,15], '朔守'], ['寂灭', 30269990, [0,1,3,4,5,6,7,8,9,10,11,12,13,14,15], '朔守'], ['寂灭', 11956740, [0,1,3,4,5,6,7,8,9,10,11,12,13,14,15], '残月'], ['红莲', 11956740, [0,1,3,4,5,6,7,8,9,10,11,12,13,14,15], '残月'], ['红莲', 15491760, [0,1,3,4,5,6,7,8,9,10,11,12,13,14,15], '墨之羽']],
  },
  battlefield: {
    name: '记忆战场', tip: '战场攻略/阵容速报获取中，请稍后...', none: '记忆战场攻略',
    args: [['记忆战场', 11956740, [0,1,2,3,4,5,6,7,8,9], '残月'], ['战场作业', 15491760, [0,1,2,3,4,5,6,7,8,9], '墨之羽'], ['终极区战场', 30269990, [0,1,2,3,4,5,6,7,8,9], '朔守']],
  },
  godwar: {
    name: '往世乐土', tip: '乐土攻略获取中，请稍后...', none: '往世乐土攻略',
    args: [['往世乐土', 11956740, [0,1,2,3,4,5,6,7,8,9], '残月'], ['乐土攻略', 15491760, [0,1,2,3,4,5,6,7,8,9], '墨之羽'], ['乐土因子', 30269990, [0,1,2,3,4,5,6,7,8,9], '朔守']],
  },
  assault: {
    name: '强袭战', tip: '强袭战速报获取中，请稍后...', none: '强袭战攻略',
    args: [['强袭战', 4068738, [0,1,3,4,5], '洗礼酱']],
  },
};

function parseIndexes(text, fallback = []) {
  const indexes = String(text || '')
    .split(/[,，\s]+/)
    .map(v => Number(v))
    .filter(v => Number.isInteger(v) && v >= 0);
  return indexes.length ? indexes : fallback;
}

function parseGuideSources(value, fallback = []) {
  const lines = Array.isArray(value) ? value : String(value || '').split(/\n+/);
  const result = [];
  for (const line of lines) {
    const text = String(line || '').trim();
    if (!text || text.startsWith('#')) continue;
    const [keyword, uidText, indexText = '', author = ''] = text.split('|').map(v => v.trim());
    const uid = Number(uidText);
    if (!keyword || !Number.isSafeInteger(uid) || uid <= 0) continue;
    result.push([keyword, uid, parseIndexes(indexText, [0,1,2,3,4,5,6,7,8,9,10,11]), author || `UID${uid}`]);
  }
  return result.length ? result : fallback;
}

/**
 * 多源对齐：落后最新版本的可选源直接跳过。
 *
 * 多个 UP 主里常有停更的——绝区零菲林汇总的两个源，冰是真的菜QAQ 停在 3.2
 * （2026-09-30），HoYo青枫 10-10 就更到了 3.3。两个都发出去，用户会看到
 * 新旧版本混在一起，以为自己看的是旧的。
 *
 * 判据用「版本号」而不是「距今天数」：
 *  - 用绝对天数没用：停更只过了 10 天，远不到一个版本周期（�� 6 周），
 *    但它已经落后一个完整版本了，用户看到的就是过期内容。
 *  - 用「落后最新源多少天」也不够：阈值难以定，10~14 天这种刚停更的情况仍会漏。
 * 版本号在这些 UP 的标题里稳定可提取（实测「【绝区零】3.2下半菲林汇总」→「3.2」），
 * 所以直接按版本号对齐最准。
 *
 * 提取不到版本号的源一律保留（不猜），只跳过明确落后 ≥1 版的源。
 * 若所有源都被跳过，则全部保留并提示——总比一条都发不出、用户以为功能坏了要好。
 */

/** 从标题里取版本号，如「【绝区零】3.2下半菲林汇总」→ 3.2；取不到返回 0 */
function postVersion(post = {}) {
  const text = String(post.subject || '');
  // 必须优先匹配带 v / 版本 的那个：
  // 「【3.2攻略征集】绝区零V3.3丨菲林资源统计」里有两个版本号，
  // 先匹配到的 3.2 是攻略征集的旧版本，真正要的是 V3.3。
  const m = text.match(/[vV](\d+)\.(\d+)/)
    || text.match(/(\d+)\.(\d+)\s*版本/)
    || text.match(/(\d+)\.(\d+)/);
  if (!m) return 0;
  return Number(m[1]) * 100 + Number(m[2]);   // 3.2 → 302，便于直接比较大小
}

/** 版本差：a 比 b 落后几版（0 表示同版或未知） */
function versionLag(a, b) {
  if (!a || !b || a >= b) return 0;
  // a、b 已是「主版本*100+次版本」（3.2→302），直接相减即版本差数。
  // 曾误写成 (b-a)/100，导致 302 与 303 只差 0.01，永远达不到 1 版的阈值。
  return b - a;
}

/** 取帖子发布时间（秒），取不到返回 0 */
function postAgeDays(post = {}) {
  const ts = Number(post.created_at || post.publish_at || 0);
  if (!ts) return 0;
  return (Date.now() - ts * 1000) / 86400000;
}

function getPresetArgs(key, cfg) {
  const base = cfg?.args || [];
  if (!['abyss', 'battlefield', 'godwar', 'zzz_defense', 'zzz_deadly'].includes(key)) return base;
  const userCfg = config() || {};
  if (['zzz_defense', 'zzz_deadly'].includes(key)) {
    return parseGuideSources(userCfg[`zzz_guide_${key === 'zzz_defense' ? 'defense' : 'deadly'}_sources`], base);
  }
  const parsed = parseGuideSources(userCfg[`bh3_guide_${key}_sources`], base);
  if (key === 'abyss') {
    return [...parsed].sort((a, b) => {
      const aw = a[3] === '朔守' ? 0 : 1;
      const bw = b[3] === '朔守' ? 0 : 1;
      return aw - bw;
    });
  }
  return parsed;
}

async function searchPosts(keyword, uid, size = 20) {
  const url = `${SEARCH_API}?keyword=${encodeURIComponent(keyword)}&uid=${encodeURIComponent(uid)}&size=${size}&offset=0&sort_type=2`;
  const res = await fetch(url).then(r => r.json());
  return (res?.data?.list || []).map(v => v?.post?.post).filter(Boolean);
}

async function searchPost(keyword, uid, size = 20) {
  return (await searchPosts(keyword, uid, size))[0];
}

async function searchGlobalPosts(keyword, gids = 1, size = 10) {
  const url = `${GLOBAL_SEARCH_API}?gids=${encodeURIComponent(gids)}&size=${size}&keyword=${encodeURIComponent(keyword)}&sort_type=2`;
  const res = await fetch(url, {
    headers: {
      Referer: 'https://www.miyoushe.com',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
    },
  }).then(r => r.json());
  return (res?.data?.posts || []).map(v => v?.post).filter(Boolean);
}

async function fetchPostFull(post = {}, gids = 1) {
  if (!post?.post_id) return post;
  try {
    const url = `${POST_FULL_API}?gids=${encodeURIComponent(gids)}&read=1&post_id=${encodeURIComponent(post.post_id)}`;
    const res = await fetch(url, {
      headers: {
        Referer: 'https://www.miyoushe.com',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
      },
    }).then(r => r.json());
    const full = res?.data?.post?.post || res?.data?.post || {};
    return { ...post, ...full, images: full.images?.length ? full.images : post.images };
  } catch (err) {
    logger.warn(`[HoYoGet][estimate] 获取米游社帖子详情 ${post.post_id} 失败: ${err?.message || err}`);
    return post;
  }
}

const BH3_GUIDE_TYPE_WORDS = {
  abyss: /超弦空间|超炫空间|超弦|超炫|深渊|boss|BOSS/ig,
  battlefield: /记忆战场|战场|boss|BOSS/ig,
  godwar: /往世乐土|乐土/ig,
  zzz_defense: /绝区零|绝区|ZZZ|zzz|式舆防卫战|式舆|防卫战|防卫|深渊|boss|BOSS/ig,
  zzz_deadly: /绝区零|绝区|ZZZ|zzz|危局强袭战|危局|强袭战|强袭|boss|BOSS/ig,
};

const BH3_GUIDE_ACTION_WORDS = /推荐配队|攻略图|攻略|速报|作业|阵容|配队|队伍|刻印|因子|信息|查询|查看/ig;

// 深渊 Boss 标准名 → 常用昵称（攻略作者常写昵称而非标准名，如「狐狸」而非「绯狱丸」）
// 识别到 Boss 后，搜索与过滤需同时支持标准名和昵称，否则昵称帖会被「必须命中 Boss 名」过滤掉
const ABYSS_BOSS_ALIASES = {
  '地藏': ['地藏', '地藏御魂'],
  '绯狱丸': ['绯狱丸', '狐狸'],
  '量子泥鳅': ['量子泥鳅', '泥鳅'],
  '神骸-虚无主义': ['神骸-虚无主义', '虚无主义'],
};

function expandAbyssBossWords(words = []) {
  const out = [];
  for (const w of (Array.isArray(words) ? words : [words])) {
    if (!w) continue;
    for (const alias of (ABYSS_BOSS_ALIASES[w] || [w])) {
      if (!out.includes(alias)) out.push(alias);
    }
  }
  return out;
}

function extractBh3GuideKeyword(msg = '', type = 'godwar') {
  // 剥掉指令前缀（#/%/％）与游戏名（含绝区零，供防卫战/危局用），
  // 否则「%绝区零危局攻略」会把「%绝区零」当成 Boss/角色关键词
  const raw = String(msg || '').replace(/^[#%％]+/, '').trim();
  let keyword = raw
    .replace(/崩坏三|崩坏3|崩三|BH3|绝区零|绝区|ZZZ|zzz/ig, '')
    .replace(BH3_GUIDE_TYPE_WORDS[type] || BH3_GUIDE_TYPE_WORDS.godwar, '')
    .replace(BH3_GUIDE_ACTION_WORDS, '')
    .replace(/[：:，,。.!！?？\s]/g, '')
    .trim();
  if (!keyword || ['当前', '本期', '本周', '最新', '今日'].includes(keyword)) return '';
  return keyword.slice(0, 24);
}

function buildBh3GuideArgs(type, keyword, baseArgs) {
  if (!keyword) return baseArgs;
  const keywords = Array.isArray(keyword) ? keyword.filter(Boolean) : [keyword];
  const keywordMap = {
    abyss: word => [`${word} 深渊攻略`, `${word} 深渊配队`, `${word} 深渊阵容`, `${word} 超弦空间`, `${word} 红莲`, `${word} 寂灭`],
    battlefield: word => [`${word} 记忆战场`, `${word} 战场攻略`, `${word} 战场配队`, `${word} 战场阵容`, `${word} 战场作业`, `${word} 终极区战场`],
    godwar: word => [`${word} 乐土攻略`, `${word} 乐土配队`, `${word} 乐土阵容`, `${word} 往世乐土`, `${word} 乐土刻印`, `${word} 乐土因子`],
    zzz_defense: word => [`${word} 式舆防卫战`, `${word} 防卫战攻略`, `${word} 防卫战配队`, `${word} 防卫战阵容`, `${word} 绝区零深渊`],
    zzz_deadly: word => [`${word} 危局强袭战`, `${word} 危局攻略`, `${word} 危局配队`, `${word} 危局阵容`, `${word} 强袭战攻略`],
  };
  const args = [];
  for (const [, uid, , author] of baseArgs) {
    for (const keyword of keywords) {
      for (const word of (keywordMap[type] || keywordMap.godwar)(keyword)) {
        args.push([word, uid, [0,1,2,3,4,5,6,7,8,9,10,11], author]);
      }
    }
  }
  // 专项没搜到时，再回退本期通用攻略。
  return [...args, ...baseArgs];
}

function uniqueList(list = [], limit = 12) {
  const seen = new Set();
  const result = [];
  for (const item of list.flat().filter(Boolean)) {
    const text = String(item).trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= limit) break;
  }
  return result;
}

function decodeHtml(text = '') {
  return String(text || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function collectJsonText(value, depth = 0) {
  if (depth > 8 || value == null) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(v => collectJsonText(v, depth + 1));
  if (typeof value !== 'object') return [];
  const preferKeys = ['text', 'insert', 'content', 'desc', 'title'];
  const direct = preferKeys.flatMap(k => collectJsonText(value[k], depth + 1));
  if (direct.length) return direct;
  // 跳过视频/图片等媒体元数据，避免把 resolutions/definition/codec/size 等字段当正文
  const skip = new Set(['vod', 'resolutions', 'backup_resolutions', 'image', 'attributes']);
  return Object.entries(value)
    .filter(([k]) => !skip.has(k))
    .flatMap(([, v]) => collectJsonText(v, depth + 1));
}

function extractPostSummary(post = {}, maxLen = 3000) {
  let content = post.content || post.structured_content || post.summary || '';
  try {
    const json = JSON.parse(content);
    if (json?.text) content = json.text;
    else content = collectJsonText(json).join('\n');
  } catch (_) {}
  const text = decodeHtml(content)
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\\n/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  return text.length > maxLen ? `${text.slice(0, maxLen)}...\n（正文较长已截断，可结合图片或原帖继续查看）` : text;
}

// 从米游社帖子详情里提取视频对象（structured_content 的 insert.vod，或兜底 vod_list）
function extractPostVod(post = {}) {
  const scan = (value, depth = 0) => {
    if (depth > 6 || value == null) return null;
    if (Array.isArray(value)) {
      for (const v of value) {
        const hit = scan(v, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof value === 'object') {
      if (value.vod && typeof value.vod === 'object') return value.vod;
      for (const k of Object.keys(value)) {
        const hit = scan(value[k], depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };
  let parsed = null;
  const raw = post.structured_content || post.content || '';
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw); } catch (_) { parsed = null; }
  } else {
    parsed = raw;
  }
  const vod = scan(parsed);
  if (vod) return vod;
  if (Array.isArray(post.vod_list) && post.vod_list.length) return post.vod_list[0];
  return null;
}

// 提取视频封面与最高画质直链，供「纯视频攻略帖」展示
function postVodInfo(post = {}) {
  const vod = extractPostVod(post);
  if (!vod) return null;
  const res = Array.isArray(vod.resolutions) ? vod.resolutions : (Array.isArray(vod.backup_resolutions) ? vod.backup_resolutions : []);
  const best = res.length ? res[res.length - 1] : null;
  return {
    cover: vod.cover || '',
    url: best?.url || '',
    duration: vod.duration || 0,
    label: best?.label || best?.definition || '',
    resolutions: res,
  };
}

// 生成米游社原帖链接（崩三 bh3 / 绝区零 zzz）
function mysPostUrl(post = {}, gids = 1) {
  const pid = post.post_id || post.postId || '';
  if (!pid) return '';
  const path = Number(gids) === 8 ? 'zzz' : 'bh3';
  return `https://www.miyoushe.com/${path}/article/${pid}`;
}

// 选择合适画质：不超过 VOD_MAX_SIZE 的最高画质；全部超限时取最小画质兜底
function pickVodUrl(vod = {}, maxSize = VOD_MAX_SIZE) {
  const res = Array.isArray(vod.resolutions) ? vod.resolutions : [];
  const list = res.filter(r => r?.url).sort((a, b) => (b.size || 0) - (a.size || 0));
  if (!list.length) return null;
  const under = list.find(r => (r.size || 0) <= maxSize);
  return under || list[list.length - 1];
}

// 清理过期攻略视频缓存：删除 temp/mys_vod 下修改时间超过 24 小时的文件
function cleanupMysVod(maxAgeMs = 24 * 3600 * 1000) {
  try {
    if (!fs.existsSync(VOD_TEMP_DIR)) return;
    const now = Date.now();
    for (const name of fs.readdirSync(VOD_TEMP_DIR)) {
      const p = VOD_TEMP_DIR + name;
      try {
        const st = fs.statSync(p);
        if (st.isFile() && now - st.mtimeMs > maxAgeMs) fs.rmSync(p, { force: true });
      } catch (e) { /* 忽略单文件删除失败 */ }
    }
  } catch (e) { /* 忽略目录读取失败 */ }
}

// 流式下载米游社视频到本地（完整 mp4，无需 ffmpeg 合并）
async function downloadMysVideo(url, filePath) {
  cleanupMysVod(); // 下载前顺带清理超过 24h 的旧视频
  if (!fs.existsSync(VOD_TEMP_DIR)) fs.mkdirSync(VOD_TEMP_DIR, { recursive: true });
  const res = await fetch(url, {
    headers: {
      Referer: 'https://www.miyoushe.com',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // 兼容 node-fetch v2/v3 与 Node 原生 fetch（后者 res.body 是 web stream，没有 pipe）
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(filePath, buf);
  return filePath;
}

// 模块加载即清理一次历史残留（超过 24h 的攻略视频）
cleanupMysVod();

// 直接发送视频（放宽超时，不进合并转发），与 b 站 sendVideoWithTimeout 同思路
async function sendVodVideo(e, video) {
  const bot = e.bot || Bot[Number(Bot.uin)];
  const oldTimeout = bot?.timeout;
  if (bot && typeof oldTimeout === 'number') bot.timeout = Math.max(oldTimeout, 600000);
  try {
    return await e.reply(video);
  } finally {
    if (bot && typeof oldTimeout === 'number') bot.timeout = oldTimeout;
  }
}

function postPlainText(post = {}) {
  return [
    post.subject,
    post.content,
    post.structured_content,
    post.summary,
  ].filter(Boolean).join('\n');
}

function postCreatedAt(post = {}) {
  return Number(post.created_at || post.publish_at || post.created_time || 0);
}

function isRecentPost(post = {}, maxDays = 5) {
  const ts = postCreatedAt(post);
  if (!ts) return true;
  return Math.floor(Date.now() / 1000) - ts <= maxDays * 24 * 3600;
}

function isThisWeekPost(post = {}) {
  const ts = postCreatedAt(post);
  if (!ts) return true;
  const start = new Date();
  const day = start.getDay() || 7;
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - day + 1);
  return ts * 1000 >= start.getTime();
}

function cycleStartByWeekday(weekday = 2) {
  const start = new Date();
  const current = start.getDay();
  const normalized = current === 0 ? 7 : current;
  start.setHours(0, 0, 0, 0);
  let diff = normalized - weekday;
  if (diff < 0) diff += 7;
  start.setDate(start.getDate() - diff);
  return start.getTime();
}

function currentAbyssStartMs(now = new Date()) {
  for (let i = 0; i < 8; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const day = d.getDay();
    if (day === 1 || day === 5) {
      d.setHours(15, 0, 0, 0);
      if (d.getTime() <= now.getTime()) return d.getTime();
    }
  }
  return Date.now() - 4 * 24 * 3600 * 1000;
}

function isCurrentAbyssPost(post = {}) {
  const ts = postCreatedAt(post);
  if (!ts) return true;
  return ts * 1000 >= currentAbyssStartMs() - 30 * 60 * 1000;
}

function isCurrentBattlefieldPost(post = {}) {
  const ts = postCreatedAt(post);
  if (!ts) return true;
  // 记忆战场周二刷新：周二 00:00 后算本期，周一则回退到上周二。
  return ts * 1000 >= cycleStartByWeekday(2);
}

function normalizeSearchWord(text = '') {
  return String(text || '').replace(/[·・!！♪♡♥～~\s]/g, '');
}

function postContainsAny(post = {}, words = []) {
  const text = normalizeSearchWord(postPlainText(post));
  return words.some(word => {
    const clean = normalizeSearchWord(word);
    return clean && clean.length >= 2 && text.includes(clean);
  });
}

function postMatchesGuideType(post = {}, type) {
  const raw = postPlainText(post);
  const title = String(post.subject || '');
  if (type === 'abyss') {
    // 只收深渊/超弦相关；单纯战场帖即使命中同名 Boss 也过滤掉。
    if (!/(超弦|超炫|深渊|红莲|寂灭|苦痛|扰动)/.test(raw)) return false;
    if (/(记忆战场|战场)/.test(title) && !/(超弦|超炫|深渊)/.test(title)) return false;
  }
  if (type === 'battlefield') {
    if (!/(记忆战场|战场|终极区)/.test(raw)) return false;
    if (/(超弦|超炫|深渊)/.test(title) && !/(记忆战场|战场)/.test(title)) return false;
  }
  if (type === 'godwar') return /(往世乐土|乐土|刻印|因子)/.test(raw);
  if (type === 'zzz_defense') {
    if (!/(式舆防卫战|式舆|防卫战|防卫|剧变节点|稳定节点)/.test(raw)) return false;
    if (/(危局强袭战|危局|强袭战)/.test(title) && !/(式舆|防卫)/.test(title)) return false;
  }
  if (type === 'zzz_deadly') {
    if (!/(危局强袭战|危局|强袭战)/.test(raw)) return false;
    if (/(式舆防卫战|式舆|防卫战)/.test(title) && !/(危局|强袭)/.test(title)) return false;
  }
  return true;
}

function isGuidePostUsable(post = {}, type, queryList = []) {
  if (!postMatchesGuideType(post, type)) return false;
  const queries = (Array.isArray(queryList) ? queryList : [queryList]).filter(Boolean);
  // 当期深渊/战场/危局已经识别出 Boss 时，必须命中 Boss 名，避免历史深渊混进来。
  if (queries.length && ['abyss', 'battlefield', 'zzz_deadly'].includes(type)) {
    if (type === 'battlefield' && !isCurrentBattlefieldPost(post)) return false;
    if (type === 'abyss' && !isCurrentAbyssPost(post)) return false;
    return postContainsAny(post, queries);
  }
  // 没有当期 Boss 时只放最近攻略，避免全站搜索返回很久以前的历史深渊。
  if (type === 'battlefield') return isCurrentBattlefieldPost(post);
  if (type === 'abyss') return isCurrentAbyssPost(post);
  // 绝区零防卫战/危局是「按版本期」刷新的周期玩法（一期约2周），作者更新间隔常达数周，
  // 用 5 天窗口会把当期唯一一篇也过滤掉（表现为「未找到」）。放宽到 45 天，
  // 覆盖一个版本周期 + 缓冲，再由上面的版本对齐挑最新的。
  if (type === 'zzz_defense' || type === 'zzz_deadly') return isRecentPost(post, 45);
  return true;
}

function formatPostInfo(prefix, post = {}, fallback = '', gids = 1) {
  const lines = [
    prefix,
    post.subject || fallback,
  ].filter(Boolean);
  const time = Number(post.created_at || post.publish_at || 0);
  // 老攻略在发布时间后挂时效提醒，避免拿几年前的内容当现版本作业
  if (time) lines.push(`发布：${new Date(time * 1000).toLocaleString('zh-CN', { hour12: false })}${oldPostWarn(time)}`);
  const summary = extractPostSummary(post);
  if (summary) lines.push(`摘要：${summary}`);
  if (post.post_id) {
    const url = mysPostUrl(post, gids);
    lines.push(url ? `原帖ID：${post.post_id}\n原帖：${url}` : `原帖ID：${post.post_id}`);
  }
  return lines.join('\n');
}

function buildGlobalGuideWords(type, queryList, baseArgs) {
  const rawQueries = Array.isArray(queryList) ? queryList.filter(Boolean) : [queryList].filter(Boolean);
  if (rawQueries.length) {
    return uniqueList(rawQueries.map(word => {
      if (type === 'abyss') return [`${word} 深渊攻略`, `${word} 超弦空间`, `${word} 红莲`, `${word} 寂灭`, word];
      if (type === 'battlefield') return [`${word} 记忆战场`, `${word} 战场攻略`, `${word} 终极区战场`, word];
      if (type === 'godwar') return [`${word} 往世乐土`, `${word} 乐土攻略`, `${word} 乐土刻印`, word];
      if (type === 'zzz_defense') return [`${word} 式舆防卫战`, `${word} 防卫战攻略`, `${word} 绝区零深渊`, word];
      if (type === 'zzz_deadly') return [`${word} 危局强袭战`, `${word} 危局攻略`, `${word} 强袭战攻略`, word];
      return [word];
    }), 14);
  }
  if (type === 'battlefield') {
    return uniqueList([
      '记忆战场阵容分配推荐',
      '记忆战场每周分配推荐',
      '终极区 记忆战场 阵容分配',
      '本周 记忆战场',
      '记忆战场',
      ...baseArgs.map(([word]) => word),
    ], 10);
  }
  return uniqueList(baseArgs.map(([word]) => word), 8);
}

// 统一前缀后：! / ！= 崩三符号；文字前缀「崩三…」会归一成 #崩三…。
// 所以 # 只有在紧跟「崩三」时才属于崩三，避免把原神的 #深渊排期 抢走。
const BH3_PREFIX = '(?:[#＃](?:崩三|崩坏3|崩坏三|BH3)|[!！](?:崩三|崩坏3|崩坏三|BH3)?|(?:崩三|崩坏3|崩坏三|BH3))?';

/** 崩三 Boss 属性补全：查不到或出错时保持原样，不影响排期出图 */
async function enrichBh3Attrs(items) {
  try {
    const { enrichBh3BossAttrs } = await import('../../system/bh3_boss_attr.js')
    await enrichBh3BossAttrs(items)
  } catch (err) {
    logger.warn(`[HoYoGet][bh3_boss_attr] 属性补全失败: ${err?.message || err}`)
  }
}

export class mhy_estimate extends plugin {
  constructor() {
    super({
      name: '[米哈游]米游社资源预估与攻略取图',
      dsc: '原石/星琼/菲林/水晶预估，崩三深渊战场乐土攻略取图',
      event: 'message',
      priority: pluginPriority('mhy_estimate', -Infinity),
      rule: [
        // 崩三深渊排期表：！崩三深渊排期 / ！深渊排期表（读 abyss_schedule.json 渲染）
        { reg: `^${BH3_PREFIX}\\s*(深渊|超弦)?\\s*(排期|排期表|时间表)$`, fnc: 'bh3AbyssSchedule' },
        // 崩三记忆战场排期表：！崩三战场排期 / ！战场排期表
        { reg: `^${BH3_PREFIX}\\s*(战场|记忆战场)\\s*(排期|排期表|时间表)$`, fnc: 'bh3BattlefieldSchedule' },
        // 崩三测试服 Boss 时间线：！测试服Boss时间线 / ！崩三测试服时间线
        { reg: `^${BH3_PREFIX}\\s*(测试服|测试|csf|CSF)?\\s*(boss|BOSS|Boss)?\\s*时间线$`, fnc: 'bh3TestserverBossTimeline' },
        // 崩三测试服 Boss（从 B站测试服视频标题归纳）
        // 注意：统一前缀会把 «！测试服boss» 归一成 «！测试服boss»（保留叹号，kind=symbol），
        // 而 «！崩三测试服boss» 会归一成 «#崩三测试服boss»，所以这里 # 只允许紧跟崩三。
        { reg: `^${BH3_PREFIX}\\s*(测试服|测试|csf|CSF)?\\s*[Bb][Oo][Ss][Ss]$`, fnc: 'bh3TestserverBoss' },
        { reg: `^${BH3_PREFIX}\\s*(测试服)(boss|BOSS|Boss)?$`, fnc: 'bh3TestserverBoss' },
        { reg: '^[#%％]?(崩三|崩坏3|崩坏三|BH3).*(深渊|超弦|超弦空间|超炫|超炫空间).*(攻略|攻略图|速报|作业|阵容|配队|推荐配队|队伍|boss|BOSS)$', fnc: 'bh3AbyssGuide' },
        { reg: '^[#%％]?(?!.*(原神|星铁|星穹|绝区零|绝区|ZZZ|zzz)).*(深渊|超弦|超弦空间|超炫|超炫空间).*(攻略|攻略图|速报|作业|阵容|配队|推荐配队|队伍|boss|BOSS)$', fnc: 'bh3AbyssGuide' },
        { reg: '^[#%％]?(崩三|崩坏3|崩坏三|BH3).*(战场|记忆战场).*(攻略|攻略图|速报|作业|阵容|配队|推荐配队|队伍|boss|BOSS)$', fnc: 'bh3BattlefieldGuide' },
        { reg: '^[#%％]?(?!.*(原神|星铁|星穹|绝区零|绝区|ZZZ|zzz)).*(战场|记忆战场).*(攻略|攻略图|速报|作业|阵容|配队|推荐配队|队伍|boss|BOSS)$', fnc: 'bh3BattlefieldGuide' },
        { reg: '^[#%％]?(崩三|崩坏3|崩坏三|BH3).*(乐土|往世乐土).*(攻略|攻略图|速报|作业|阵容|配队|推荐配队|队伍|刻印|因子)$', fnc: 'bh3GodwarGuide' },
        { reg: '^[#%％]?(?!.*(原神|星铁|星穹|绝区零|绝区|ZZZ|zzz)).*(乐土|往世乐土).*(攻略|攻略图|速报|作业|阵容|配队|推荐配队|队伍|刻印|因子)$', fnc: 'bh3GodwarGuide' },
        { reg: '^[#%％]?(绝区零|绝区|ZZZ|zzz).*(式舆防卫战|式舆|防卫战|防卫|深渊).*(攻略|攻略图|作业|阵容|配队|推荐配队|队伍|boss|BOSS)$', fnc: 'zzzDefenseGuide' },
        { reg: '^[#%％]?(式舆防卫战|式舆|防卫战|防卫).*(攻略|攻略图|作业|阵容|配队|推荐配队|队伍|boss|BOSS)$', fnc: 'zzzDefenseGuide' },
        { reg: '^[#%％]?(绝区零|绝区|ZZZ|zzz).*(危局强袭战|危局|强袭战|强袭).*(攻略|攻略图|作业|阵容|配队|推荐配队|队伍|boss|BOSS)$', fnc: 'zzzDeadlyGuide' },
        { reg: '^[#%％]?(危局强袭战|危局|强袭战|强袭).*(攻略|攻略图|作业|阵容|配队|推荐配队|队伍|boss|BOSS)$', fnc: 'zzzDeadlyGuide' },
        { reg: '^#?((原神|原石|gs)|(星铁|星琼|sr)|(崩坏三|崩三|水晶|bbb|bh3|！)|(绝区零|绝区|菲林|邦布券|邦布|zzz)|(超弦空间|超炫空间|深渊)|(战场|记忆战场)|(乐土|往世乐土)|(强袭|强袭战))?(前瞻信息|速报|预估|盘点|攻略)$', fnc: 'mysEstimate' },
        { reg: '^[#%％]?(崩三|崩坏3|崩坏三|BH3)(深渊|超弦|超弦空间|战场|记忆战场|乐土|往世乐土)(攻略|速报|作业)$', fnc: 'bh3Guide' },
      ],
    });
  }

  async bh3Guide(e) {
    return this.mysEstimate(e);
  }

  async bh3AbyssGuide(e) {
    return this.mysEstimate(e, 'abyss');
  }

  async bh3BattlefieldGuide(e) {
    return this.mysEstimate(e, 'battlefield');
  }

  /** 崩三深渊排期表：读 abyss_schedule.json 渲染成图 */
  async bh3AbyssSchedule(e) {
    let data;
    try {
      const cfgFile = config()?.bh3_abyss_schedule_file || '';
      data = readSchedule(cfgFile);
    } catch (err) {
      logger.warn(`[HoYoGet][abyss_schedule] 读取失败: ${err?.message || err}`);
      return e.reply('深渊排期数据读取失败，请检查 abyss_schedule.json');
    }
    if (!data.rows.length) return e.reply('深渊排期数据为空');
    await enrichBh3Attrs(data.rows);
    try {
      const buf = await render('bh3_abyss_schedule/schedule', { data }, { e });
      return sendRenderResult(e, buf);
    } catch (err) {
      logger.warn(`[HoYoGet][abyss_schedule] 渲染失败: ${err?.message || err}`);
      const lines = [`【${data.title}】${data.period || ''}`];
      data.rows.slice(0, 20).forEach(r => lines.push(`${r.date} ${r.boss} ${r.no} ${r.env}`));
      return e.reply(lines.join('\n'));
    }
  }

  /** 崩三记忆战场排期表：读 battlefield_schedule.json 渲染成图 */
  async bh3BattlefieldSchedule(e) {
    let data;
    try {
      const cfgFile = config()?.bh3_battlefield_schedule_file || '';
      data = readBattlefieldSchedule(cfgFile);
    } catch (err) {
      logger.warn(`[HoYoGet][battlefield_schedule] 读取失败: ${err?.message || err}`);
      return e.reply('战场排期数据读取失败，请检查 battlefield_schedule.json');
    }
    if (!data.periods.length) return e.reply('战场排期数据为空');
    await enrichBh3Attrs(data.periods.flatMap(p => p.bosses));
    try {
      const buf = await render('bh3_abyss_schedule/battlefield', { data }, { e });
      return sendRenderResult(e, buf);
    } catch (err) {
      logger.warn(`[HoYoGet][battlefield_schedule] 渲染失败: ${err?.message || err}`);
      const lines = [`【${data.title}】${data.period || ''}`];
      for (const p of data.periods) lines.push(`${p.period} ${p.date}：${p.bosses.map(b => b.boss).join(' / ')}`);
      return e.reply(lines.join('\n'));
    }
  }

  /** 崩三测试服 Boss 时间线：按测试服版本分组，列出各版本在测的 Boss */
  async bh3TestserverBossTimeline(e) {
    await e.reply('正在归纳测试服 Boss 时间线，请稍后...', true, { recallMsg: 60 });
    let data;
    try {
      data = await getTestserverBossTimeline();
    } catch (err) {
      logger.warn(`[HoYoGet][testserver_boss] 时间线获取失败: ${err?.message || err}`);
      return e.reply('测试服 Boss 时间线获取失败，请稍后再试');
    }
    if (!data.versions.length) {
      return e.reply('近期测试服视频标题里没识别到已知 Boss。');
    }
    // 图标库
    let iconMap = {};
    try {
      const enemyFile = path.join(PLUGIN_ROOT, 'system', 'default', 'bh3_enemy_icons.json');
      if (fs.existsSync(enemyFile)) {
        const raw = JSON.parse(fs.readFileSync(enemyFile, 'utf8'));
        for (const [name, icon] of Object.entries(raw?.bosses || {})) if (name && icon) iconMap[name] = icon;
      }
    } catch {}
    const nowSec = Date.now() / 1000;
    const NEW_DAYS = 10;
    const versions = data.versions.map(v => ({
      ver: v.ver,
      videoCount: v.videoCount,
      disturbMin: v.disturbMin,
      disturbMax: v.disturbMax,
      bosses: v.bosses.slice(0, 12).map(it => {
        const iconName = ICON_NAME_ALIAS[it.name] || it.name;
        const s0 = it.sample;
        return {
          name: it.name,
          count: it.count,
          avatar: iconMap[iconName] || iconMap[it.name] || (s0?.cover || ''),
          firstSeen: new Date(it.firstSeen * 1000).toISOString().slice(5, 10),
          lastSeen: new Date(it.lastSeen * 1000).toISOString().slice(5, 10),
          isNew: (nowSec - it.firstSeen) <= NEW_DAYS * 86400,
        };
      }),
    }));
    const currentVer = versions.find(v => v.ver !== '未标版本')?.ver || '';
    const view = {
      videoCount: data.videos.length,
      versionCount: versions.length,
      currentVer,
      versions,
    };
    try {
      const buf = await render('bh3_testboss/timeline', view, { e });
      return sendRenderResult(e, buf);
    } catch (err) {
      logger.warn(`[HoYoGet][testserver_boss] 时间线渲染失败: ${err?.message || err}`);
      const lines = ['【崩三测试服 Boss 时间线】'];
      for (const v of versions) {
        lines.push(`
— 测试服 ${v.ver} —`);
        v.bosses.slice(0, 6).forEach((b, i) => lines.push(`${i + 1}. ${b.name} 首见${b.firstSeen} 最近${b.lastSeen}`));
      }
      return e.reply(lines.join('\n'));
    }
  }

  /** 崩三测试服 Boss：从 B站测试服视频标题归纳当前在测的 Boss */
  async bh3TestserverBoss(e) {
    await e.reply('正在从 B站测试服视频归纳当前在测的 Boss，请稍后...', true, { recallMsg: 60 });
    let data;
    try {
      data = await getTestserverBosses();
    } catch (err) {
      logger.warn(`[HoYoGet][testserver_boss] 获取失败: ${err?.message || err}`);
      return e.reply('测试服 Boss 获取失败，请稍后再试');
    }
    if (!data.bosses.length) {
      return e.reply(`近 ${data.videos.length} 个测试服视频标题里没识别到已知 Boss。\n可去 B站搜「${data.keyword}」手动查看。`);
    }
    // 关联 Boss 图标：优先用圣芙蕾雅档案馆官方敌人图鉴（38个强敌，含愿之芽等新Boss），
    // 再用战场 Boss 图标表兜底
    let iconMap = {};
    try {
      const enemyFile = path.join(PLUGIN_ROOT, 'system', 'default', 'bh3_enemy_icons.json');
      if (fs.existsSync(enemyFile)) {
        const raw = JSON.parse(fs.readFileSync(enemyFile, 'utf8'));
        for (const [name, icon] of Object.entries(raw?.bosses || {})) if (name && icon) iconMap[name] = icon;
      }
    } catch (err) {
      logger.debug?.(`[HoYoGet][testserver_boss] 读取敌人图鉴图标失败: ${err?.message || err}`);
    }
    try {
      const iconFile = path.join(PLUGIN_ROOT, 'resources', 'bh3_battlefield', 'boss_icons.json');
      if (fs.existsSync(iconFile)) {
        const raw = JSON.parse(fs.readFileSync(iconFile, 'utf8'));
        // 官方敌人图鉴里没有的，才用战场图标补
        for (const b of Object.values(raw?.bosses || {})) if (b?.name && !iconMap[b.name]) iconMap[b.name] = b.avatar || b.raw || '';
      }
    } catch (err) {
      logger.debug?.(`[HoYoGet][testserver_boss] 读取Boss图标失败: ${err?.message || err}`);
    }
    const bossRows = data.bosses.slice(0, 10).map(b => {
      const s0 = b.samples[0];
      const iconName = ICON_NAME_ALIAS[b.name] || b.name;
      // 优先用 Boss 图鉴图标；没有则用该 Boss 样例视频的封面兜底，避免一片问号
      const avatar = iconMap[iconName] || iconMap[b.name] || (s0?.cover || '');
      return {
        name: b.name,
        count: b.count,
        avatar,
        sample: s0 ? { title: s0.title.slice(0, 40), bvid: s0.bvid } : null,
      };
    });
    const view = {
      version: data.version || '',
      videoCount: data.videos.length,
      bossCount: data.bosses.length,
      bosses: bossRows,
    };
    try {
      const buf = await render('bh3_testboss/boss', view, { e });
      return sendRenderResult(e, buf);
    } catch (err) {
      logger.warn(`[HoYoGet][testserver_boss] 渲染失败，回退文字: ${err?.message || err}`);
      const lines = ['【崩坏3 测试服 Boss（据B站测试服视频标题归纳）】'];
      if (data.version) lines.push(`疑似测试服版本：${data.version}`);
      lines.push(`统计样本：${data.videos.length} 个近期测试服视频`, '');
      data.bosses.slice(0, 8).forEach((b, i) => {
        const s0 = b.samples[0];
        lines.push(`${i + 1}. ${b.name}  （${b.count} 个视频提到）`);
        if (s0) lines.push(`   ${s0.title.slice(0, 34)}  https://www.bilibili.com/video/${s0.bvid}`);
      });
      return e.reply(lines.join('\n'));
    }
  }

  async bh3GodwarGuide(e) {
    return this.mysEstimate(e, 'godwar');
  }

  async zzzDefenseGuide(e) {
    return this.mysEstimate(e, 'zzz_defense');
  }

  async zzzDeadlyGuide(e) {
    return this.mysEstimate(e, 'zzz_deadly');
  }

  async mysEstimate(e, forceKey = '') {
    const key = forceKey || pickGame(e.msg || '');
    const cfg = presets[key] || presets.gs;
    const guideKeys = ['abyss', 'battlefield', 'godwar', 'zzz_defense', 'zzz_deadly'];
    let query = guideKeys.includes(key) ? extractBh3GuideKeyword(e.msg || '', key) : '';
    let queryList = query ? [query] : [];
    let currentAbyssInfo = null;
    let currentBattlefieldInfo = null;
    let currentZzzDefenseInfo = null;
    let currentZzzDeadlyInfo = null;
    if (key === 'abyss' && !query) {
      try {
        const { getCurrentAbyssInfoByEvent } = await loadBh3BossModule();
        currentAbyssInfo = await getCurrentAbyssInfoByEvent(e);
        if (currentAbyssInfo?.boss && currentAbyssInfo.boss !== '未知') {
          query = currentAbyssInfo.boss;
          queryList = expandAbyssBossWords([currentAbyssInfo.boss]);
        }
      } catch (err) {
        logger.warn(`[HoYoGet][estimate] 获取当前深渊Boss失败: ${err?.message || err}`);
      }
    }
    if (key === 'battlefield' && !query) {
      // 记忆战场接口返回的是个人历史战报，可能刚好还是上期 Boss。
      // 无指定 Boss 时不再用它拼“正在搜索 xxx”，直接按本周战场关键词搜索，避免提示混入上周内容。
      query = '';
      queryList = [];
    }
    if (key === 'zzz_defense' && !query) {
      try {
        currentZzzDefenseInfo = await getCurrentZzzDefenseInfoByEvent(e);
      } catch (err) {
        logger.warn(`[HoYoGet][estimate] 获取当前防卫战信息失败: ${err?.message || err}`);
      }
    }
    if (key === 'zzz_deadly' && !query) {
      try {
        currentZzzDeadlyInfo = await getCurrentZzzDeadlyInfoByEvent(e);
        if (currentZzzDeadlyInfo?.bosses?.length) {
          queryList = currentZzzDeadlyInfo.bosses;
          query = currentZzzDeadlyInfo.bosses.join(' / ');
        }
      } catch (err) {
        logger.warn(`[HoYoGet][estimate] 获取当前危局Boss失败: ${err?.message || err}`);
      }
    }
    const guideName = key === 'abyss' ? '深渊' : key === 'battlefield' ? '战场' : key === 'godwar' ? '乐土' : key === 'zzz_defense' ? '防卫战' : key === 'zzz_deadly' ? '危局' : cfg.name;
    await e.reply(query ? `正在搜索「${query}」${guideName}攻略，请稍后...` : cfg.tip, true, { recallMsg: 60 });

    const msg = [];
    let newestMysTs = 0; // 记录本次米游社攻略里最新的发布时间，用于判断内容是否过旧
    const seenPosts = new Set();
    const seenImages = new Set();
    let downloadedVod = false; // 一次攻略搜索最多直发 1 个视频，避免拖慢整个流程
    let vodSend = null; // 待单独直发的视频 { filePath, postInfo }（不进合并转发）
    if (cfg.custom?.[0]) msg.push([`作者：${cfg.custom[1] || '自定义图片源'}`, segment.image(cfg.custom[0])]);
    if (currentAbyssInfo) { const { formatCurrentAbyssInfo } = await loadBh3BossModule(); msg.push(`已识别当期深渊：\n${formatCurrentAbyssInfo(currentAbyssInfo, true)}`); }
    if (currentBattlefieldInfo) { const { formatCurrentBattlefieldInfo } = await loadBh3BossModule(); msg.push(`已识别当期战场：\n${formatCurrentBattlefieldInfo(currentBattlefieldInfo, true)}`); }
    if (currentZzzDefenseInfo) msg.push(`已识别当前防卫战：\n${formatCurrentZzzDefenseInfo(currentZzzDefenseInfo, true)}`);
    if (currentZzzDeadlyInfo) msg.push(`已识别当前危局：\n${formatCurrentZzzDeadlyInfo(currentZzzDeadlyInfo, true)}`);

    const baseArgs = getPresetArgs(key, cfg);
    const args = guideKeys.includes(key) ? buildBh3GuideArgs(key, queryList.length ? queryList : query, baseArgs) : baseArgs;
    const detailGid = GAME_GIDS[key] || 1;

    // 先探一遍每个源的最新帖，取其版本号与发布时间
    const sourceMeta = [];
    for (const arg of args) {
      const [searchWord, uid] = arg;
      try {
        const first = await searchPost(searchWord, uid);
        sourceMeta.push({
          arg,
          version: postVersion(first || {}),
          ageDays: postAgeDays(first || {}),
          subject: first?.subject || ''
        });
      } catch (err) {
        sourceMeta.push({ arg, version: 0, ageDays: 0, subject: '' });
      }
    }

    // 落后最新版本 ≥1 版的源视为停更并跳过；取不到版本号的一律保留（不猜）。
    // 不再「首个源豁免」——绝区零菲林这两个源的第一个恰恰就是停更的那个
    // （args[0] 版本菲林汇总 → 冰是真的菜QAQ 停在 3.2），豁免等于没做。
    // 真正的兜底是下面的「全被跳过则全部保留」。
    const knownVersions = sourceMeta.map(m => m.version).filter(v => v > 0);
    const latestVersion = knownVersions.length ? Math.max(...knownVersions) : 0;
    const staleSkipped = sourceMeta.filter(m =>
      latestVersion > 0 && m.version > 0 && versionLag(m.version, latestVersion) >= 1);
    let keptArgs = sourceMeta.filter(m => !staleSkipped.includes(m)).map(m => m.arg);
    if (!keptArgs.length) keptArgs = args;
    if (staleSkipped.length) {
      logger.mark(`[HoYoGet][estimate] ${cfg.name || key} 跳过 ${staleSkipped.length} 个停更源：`
        + staleSkipped.map(m => `${m.arg[3]}(停在 ${(m.version / 100).toFixed(1)}，最新 ${(latestVersion / 100).toFixed(1)})`).join('、'));
    }

    for (const [searchWord, uid, indexes, author] of keptArgs) {
      try {
        const posts = query ? await searchPosts(searchWord, uid, 8) : [await searchPost(searchWord, uid)];
        for (let post of posts.filter(Boolean)) {
          if (!isGuidePostUsable(post, key, queryList.length ? queryList : query)) continue;
          post = await fetchPostFull(post, detailGid);
          const postKey = post.post_id || post.subject || `${uid}:${searchWord}`;
          if (seenPosts.has(postKey)) continue;
          const images = post?.images || [];
          const imageSegments = indexes
            .filter(i => images[i] && !seenImages.has(images[i]))
            .slice(0, 12)
            .map(i => {
              seenImages.add(images[i]);
              return segment.image(images[i]);
            });
          // 有视频的攻略帖：视频下载成功则单独直发，文字简介仍进合并转发；失败回退封面+链接
          const vod = postVodInfo(post);
          const hasText = !!extractPostSummary(post);
          const postInfo = formatPostInfo(`作者：${author}`, post, searchWord, detailGid);
          let vodLine = '';
          let vodCoverSeg = null;
          let vodDownloaded = false;
          if (vod && !downloadedVod) {
            const picked = pickVodUrl(vod);
            if (picked?.url) {
              try {
                const filePath = await downloadMysVideo(picked.url, `${VOD_TEMP_DIR}${post.post_id || Date.now()}.mp4`);
                vodSend = { filePath };
                downloadedVod = true;
                vodDownloaded = true;
              } catch (err) {
                logger.warn(`[HoYoGet][estimate] 攻略视频下载失败 ${post.post_id}: ${err?.message || err}`);
              }
            }
          }
          if (vod && !vodDownloaded) {
            // 下载失败或已下载过其他视频：回退封面+链接
            if (vod.cover && !seenImages.has(vod.cover)) {
              seenImages.add(vod.cover);
              vodCoverSeg = segment.image(vod.cover);
            }
            const vodDesc = [`${vod.label || ''}`, vod.duration ? `约${Math.round(vod.duration / 1000)}秒` : ''].filter(Boolean).join(' · ');
            vodLine = `视频攻略${vodDesc ? `（${vodDesc}）` : ''}：${mysPostUrl(post, detailGid) || vod.url}`;
          }
          if (!imageSegments.length && !vodCoverSeg && !hasText && !vodLine) continue;
          seenPosts.add(postKey);
          newestMysTs = Math.max(newestMysTs, Number(post.created_at || post.publish_at || 0));
          msg.push([postInfo, vodLine, ...imageSegments, vodCoverSeg].filter(Boolean));
          if (query && msg.length >= 6) break;
        }
        if (query && msg.length >= 6) break;
      } catch (err) {
        logger.warn(`[HoYoGet][estimate] 获取 ${searchWord}/${uid} 失败: ${err?.message || err}`);
      }
    }

    if (guideKeys.includes(key) && config()?.mys_global_guide_search !== false && (!query || msg.length < 3)) {
      const gids = GAME_GIDS[key] || 1;
      const globalWords = buildGlobalGuideWords(key, queryList.length ? queryList : query, baseArgs);
      for (const searchWord of globalWords) {
        try {
          const posts = await searchGlobalPosts(searchWord, gids, query ? 8 : 5);
          for (let post of posts) {
            if (!isGuidePostUsable(post, key, queryList.length ? queryList : query)) continue;
            post = await fetchPostFull(post, gids);
            const postKey = post.post_id || post.subject || `global:${gids}:${searchWord}`;
            if (seenPosts.has(postKey)) continue;
            const images = post?.images || [];
            const imageSegments = images
              .filter(url => url && !seenImages.has(url))
              .slice(0, 12)
              .map(url => {
                seenImages.add(url);
                return segment.image(url);
              });
            const vod = postVodInfo(post);
            const hasText = !!extractPostSummary(post);
            const postInfo = formatPostInfo('来源：米游社全站搜索', post, searchWord, gids);
            let vodLine = '';
            let vodCoverSeg = null;
            let vodDownloaded = false;
            if (vod && !downloadedVod) {
              const picked = pickVodUrl(vod);
              if (picked?.url) {
                try {
                  const filePath = await downloadMysVideo(picked.url, `${VOD_TEMP_DIR}${post.post_id || Date.now()}.mp4`);
                  vodSend = { filePath };
                  downloadedVod = true;
                  vodDownloaded = true;
                } catch (err) {
                  logger.warn(`[HoYoGet][estimate] 攻略视频下载失败 ${post.post_id}: ${err?.message || err}`);
                }
              }
            }
            if (vod && !vodDownloaded) {
              // 下载失败或已下载过其他视频：回退封面+链接
              if (vod.cover && !seenImages.has(vod.cover)) {
                seenImages.add(vod.cover);
                vodCoverSeg = segment.image(vod.cover);
              }
              const vodDesc = [`${vod.label || ''}`, vod.duration ? `约${Math.round(vod.duration / 1000)}秒` : ''].filter(Boolean).join(' · ');
              vodLine = `视频攻略${vodDesc ? `（${vodDesc}）` : ''}：${mysPostUrl(post, gids) || vod.url}`;
            }
            if (!imageSegments.length && !vodCoverSeg && !hasText && !vodLine) continue;
            seenPosts.add(postKey);
            newestMysTs = Math.max(newestMysTs, Number(post.created_at || post.publish_at || 0));
            msg.push([postInfo, vodLine, ...imageSegments, vodCoverSeg].filter(Boolean));
            if (msg.length >= 6) break;
          }
          if (msg.length >= 6) break;
        } catch (err) {
          logger.warn(`[HoYoGet][estimate] 米游社全站搜索 ${searchWord} 失败: ${err?.message || err}`);
        }
      }
    }

    // 有源因停更被跳过时明确说明，否则用户会以为漏发了
    const staleNote = (staleSkipped.length && keptArgs.length)
      ? `\n（已跳过停更源：${staleSkipped.map(m => m.arg[3]).join('、')}）`
      : '';
    // 米游社攻略过旧判断：最新一篇超过 MYS_STALE_DAYS 天，视为没有新内容
    const MYS_STALE_DAYS = 20;
    const mysStale = newestMysTs > 0 && (Date.now() / 1000 - newestMysTs) > MYS_STALE_DAYS * 86400;
    const mysDate = newestMysTs ? new Date(newestMysTs * 1000).toISOString().slice(0, 10) : '';
    const title = query ? `${cfg.name}「${query}」攻略来啦~` : `${cfg.name}来啦~`;
    let sent = false;
    // 过旧时先提示：米游社没有新内容，下面优先给 B 站最新
    if (msg.length && mysStale) {
      await e.reply(`米游社最新攻略停在 ${mysDate}（社区近期无新内容），${config()?.bili_guide_enabled === true ? '下面给你找 B 站最新攻略视频：' : '可开启 B 站视频补充获取最新内容。'}`, true);
    }
    if (msg.length) {
      const titleSuffix = mysStale ? `\n（米游社攻略为 ${mysDate}，仅供参考）` : '';
      await e.reply(await makeForwardMsg(e, msg, `${title}${staleNote}${titleSuffix}\n如果出现图片错误，请忽略`));
      sent = true;
    }
    if (vodSend) {
      // 视频单独直发（简介文字已在合并转发里）
      await sendVodVideo(e, segment.video(vodSend.filePath));
      sent = true;
    }

    // ===== B 站攻略视频补充源（默认关闭，锅巴开启后生效）=====
    // 米游社的周期玩法攻略社区侧较稀疏，这里再补一个 B 站最新视频。
    // 每次只发 1 个：能下载且小于 dow_size 直发视频，否则发封面+链接。
    logger.mark(`[HoYoGet][estimate] B站补充检查: key=${key} enabled=${config()?.bili_guide_enabled} 米游社最新=${mysDate || '无'} 过旧=${mysStale}`);
    if (guideKeys.includes(key) && config()?.bili_guide_enabled === true) {
      try {
        logger.mark(`[HoYoGet][estimate] 开始搜索B站攻略: ${key}`);
        const bv = await pickBiliGuide(key);
        logger.mark(`[HoYoGet][estimate] B站选片: ${bv ? bv.bvid + ' ' + (bv.title || '').slice(0,20) : '无'}`);
        if (bv?.bvid) {
          const info = `B站最新攻略：${bv.title}\nUP：${bv.author}${bv.pubdate ? ' · ' + new Date(bv.pubdate * 1000).toLocaleDateString('zh-CN') : ''}\nhttps://www.bilibili.com/video/${bv.bvid}`;
          // 先发文字（标题/UP/链接），再交给 bili.Download 直发视频；
          // 它内部按 dow_size 处理大小，失败时我们退化成封面+链接
          await e.reply(info);
          const ok = await sendBiliVideo(e, bv.bvid);
          if (!ok && bv.cover) {
            await e.reply(segment.image(bv.cover));
          }
          sent = true;
        }
      } catch (err) {
        logger.warn(`[HoYoGet][estimate] B站攻略补充失败: ${err?.message || err}`);
      }
    }

    if (!sent) return e.reply(`未找到${query ? `「${query}」` : ''}${cfg.none || cfg.name}相关图片，请稍后再试！`, true);
    return true;
  }
}
