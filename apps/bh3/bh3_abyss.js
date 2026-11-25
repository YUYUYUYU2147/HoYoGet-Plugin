import { yaml, mhy, api, pluginPriority, makeForwardMsg, scaleStyle } from '#HoYoGet';
import fs from 'fs';
import puppeteer from '../../../../lib/puppeteer/puppeteer.js';
import moment from 'moment';
import { getCurrentAbyssInfoByEvent, formatCurrentAbyssInfo, getBh3BossCodex } from '../../system/bh3_abyss_boss.js';
import { sendBh3Image } from '../../system/bh3_image.js';
import { BH3_BARE_ABYSS_RULE } from '../../system/bh3_command_rules.js';

// genshin 的 NoteUser 必须动态加载：静态 import 在 genshin 缺失或版本变动时会让**整个插件**
// 加载失败（ESM 解析阶段抛 ERR_MODULE_NOT_FOUND，没有 try/catch 兜底）。
import { makeGenshinLoader } from '../../system/genshin_loader.js'
const getNoteUser = makeGenshinLoader('model/mys/NoteUser.js', ['model/mys/NoteUser.js'])

async function loadAbyssBossModule() {
  const modulePath = './plugins/HoYoGet-Plugin/system/bh3_abyss_boss.js';
  const version = fs.existsSync(modulePath) ? fs.statSync(modulePath).mtimeMs : Date.now();
  return await import(`../system/bh3_abyss_boss.js?v=${version}`);
}

// segment 在部分运行环境并非全局变量：优先取全局，取不到再从 oicq / icqq 动态引入，
// 最后兜底成 OneBot 的 image 段。避免 segment 未定义时抛 ReferenceError 让整条指令无输出。
async function imageSegment(file) {
  const seg = globalThis.segment || globalThis.oicq?.segment;
  if (seg?.image) return seg.image(file);
  for (const name of ['oicq', 'icqq']) {
    try {
      const mod = await import(name);
      if (mod?.segment?.image) return mod.segment.image(file);
    } catch (_) {}
  }
  return { type: 'image', data: { file } };
}

// 把远程图片地址先下载成 base64://。NapCat/ICQQ 对 base64 兼容性最好，
// 直接发 https 链接时适配器要自己去下载，失败就整张图丢掉（表现为"只有文字没有图"）。
async function toBase64Url(url) {
  try {
    let doFetch = typeof fetch === 'function' ? fetch : globalThis.fetch;
    if (typeof doFetch !== 'function') {
      try { doFetch = (await import('node-fetch')).default; } catch (_) { return null; }
    }
    if (typeof doFetch !== 'function') return null;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 15000);
    try {
      const res = await doFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ac.signal });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length ? `base64://${buf.toString('base64')}` : null;
    } finally {
      clearTimeout(timer);
    }
  } catch (_) {
    return null;
  }
}

// 版本戳：部署后日志里必须先出现这一行，否则说明跑的还是旧代码
const ABYSS_BOSS_VERSION = 'v2026-09-25c';

function sendSegments(e, segs, opts = {}) {
  if (e.group) return e.group.sendMsg(segs);
  if (e.friend) return e.friend.sendMsg(segs);
  return e.reply(segs, true, opts);
}

async function sendMsg(e, msg, opts = {}) {
  if (opts?.recallMsg !== undefined) return e.reply(msg, true, opts);
  if (typeof msg === 'object' && msg.constructor?.name === 'Buffer') {
    return sendBh3Image(e, msg, opts);
  }
  // 已经是消息段（segment.image 的返回值，或兜底的 { type: 'image' }）：
  // 必须原样发出去，否则会被下面的文本分支包成 { type:'text', data:{ text: 对象 } } 发不出去。
  if (Array.isArray(msg) || (msg && typeof msg === 'object' && typeof msg.type === 'string')) {
    return sendSegments(e, Array.isArray(msg) ? msg : [msg], opts);
  }
  if (e.group) return e.group.sendMsg([{ type: 'text', data: { text: msg } }]);
  if (e.friend) return e.friend.sendMsg([{ type: 'text', data: { text: msg } }]);
  return e.reply(msg, true, opts);
}

function fmtTs(ts) {
  if (!ts) return '已结算';
  try {
    const sec = parseInt(ts);
    if (sec <= 0) return '已结算';
    const ms = sec > 1e12 ? sec : sec * 1000;
    return moment(ms).format('MM-DD HH:mm');
  } catch {
    return '已结算';
  }
}

function getSettleTs(r = {}) {
  return r.schedule_end || r.time_second || r.settled_time_second || r.settle_time_second || r.settle_time || r.end_time || r.finish_time || r.updated_time_second;
}

const ICON_BASE = 'https://api-takumi-static.mihoyo.com';

// 详细日志：调试模式开启时打印取号/接口轮询/渲染过程，便于排查「查不出来」的原因
function bh3Dbg(...args) {
  try {
    if ((yaml?.get?.('./plugins/HoYoGet-Plugin/config/config.yaml') || {}).debug) logger.mark('[HoYoGet][bh3_abyss]', ...args);
  } catch (_) {}
}

function absIcon(iconPath) {
  if (!iconPath) return '';
  if (iconPath.startsWith('http://') || iconPath.startsWith('https://')) return iconPath;
  if (iconPath.startsWith('//')) return 'https:' + iconPath;
  if (iconPath.startsWith('/')) return ICON_BASE + iconPath;
  return iconPath;
}

const serverMap = {
  cn_gf01: '官服', cn_qd01: 'B服', os_usa: '美服', os_euro: '欧服',
  os_asia: '亚服', os_cht: '港澳台服', android01: '安卓官服', ios01: 'iOS服',
  bb01: '哔哩哔哩', pc01: '桌面服', yyb01: '应用宝服', hun01: '渠道1服', hun02: '渠道2服',
};

const abyssLevelMap = {
  1: '禁忌', 2: '原罪Ⅰ', 3: '原罪Ⅱ', 4: '原罪Ⅲ',
  5: '苦痛Ⅰ', 6: '苦痛Ⅱ', 7: '苦痛Ⅲ',
  8: '红莲', 9: '寂灭',
};

function fmtLevel(level) {
  return abyssLevelMap[level] || `Lv.${level}`;
}

function getMysRating(pref = {}) {
  const score = Number(pref.comprehensive_score || 0);
  if (score > 0) {
    if (score >= 90) return 'SSS';
    if (score >= 70) return 'SS';
    if (score >= 60) return 'S';
    if (score >= 45) return 'A';
    if (score >= 30) return 'B';
    return 'C';
  }
  const r = pref.comprehensive_rating;
  return r && /^[A-Z]{1,3}$/.test(r) ? r : 'C';
}

export class bh3_abyss extends plugin {
  constructor(e) {
    super({
      name: '[米哈游]崩三深渊',
      dsc: '崩坏3深渊战报',
      event: 'message',
      priority: pluginPriority('bh3_abyss', 100),
      rule: [
        { reg: BH3_BARE_ABYSS_RULE.source, fnc: 'abyss' },
        { reg: '^[#!！]*(崩三|崩坏3|崩坏三|BH3)?(当前深渊|深渊[Bb]oss|深渊信息|本期深渊)$', fnc: 'abyssBoss' },
        { reg: '^[#!！]*(崩三|崩坏3|崩坏三|BH3)(深渊|战报|超弦)$', fnc: 'abyss' },
        { reg: '^[#!！]*(崩三|崩坏3|崩坏三|BH3)(旧深渊|原深渊)$', fnc: 'oldAbyss' },
      ],
    });
  }

  async getAuth(e) {
    let qq = e.user_id;
    for (const msg of e.message || []) {
      if (msg.type === 'at') { qq = msg.qq; break; }
    }

    let uid = await redis.get(`HoYoGet:bh3_uid:${qq}`);
    let region = uid ? await redis.get(`HoYoGet:bh3_region:${qq}`) : null;
    let ck = null;
    /* 候选 ck 列表：与 Stoken 记录 stuid 配对的那条排第一，其它绑定账号只作备选。
       record 接口要求 ck 与 uid 属于同一通行证，配对不上时换一条 ck 往往就能过。 */
    const cks = [];
    const pushCk = (v) => {
      const s = String(v || '').trim();
      if (s && !cks.includes(s)) cks.push(s);
    };

    const stokenPath = `./plugins/HoYoGet-Plugin/data/Stoken/${qq}.yaml`;
    if (fs.existsSync(stokenPath)) {
      const stokenData = yaml.get(stokenPath) || {};
      if (!uid) {
        const bh3Regions = ['android01', 'ios01', 'pc01', 'bb01', 'yyb01', 'hun01', 'hun02'];
        for (const key of Object.keys(stokenData)) {
          const entry = stokenData[key];
          if (bh3Regions.includes(entry?.region || '')) {
            uid = key;
            region = entry.region || region;
            break;
          }
        }
      }
      const entry = stokenData[uid];
      if (entry) {
        region = entry.region || region;
        if (entry.ck_stoken) {
          ck = entry.ck_stoken;
          if (entry.stoken) {
            try {
              const { ensureCookieToken } = await import('../common/TL.js');
              const full = await ensureCookieToken(e, ck, entry, { forceRefresh: true });
              if (full && /cookie_token(?:_v2)?=/.test(full)) {
                ck = full;
                yaml.set(stokenPath, uid + '.ck_stoken', full);
                const cookieToken = full.match(/(?:^|;\s*)(cookie_token(?:_v2)?)=([^;]+)/);
                const ltoken = full.match(/(?:^|;\s*)(ltoken(?:_v2)?)=([^;]+)/);
                if (cookieToken) yaml.set(stokenPath, `${uid}.${cookieToken[1]}`, cookieToken[2]);
                if (ltoken) yaml.set(stokenPath, `${uid}.${ltoken[1]}`, ltoken[2]);
              }
            } catch (err) {
              logger.debug?.('[bh3_abyss] 刷新绑定 Cookie 失败：' + (err?.message || err));
            }
          }
        }
        if (!ck && entry.stuid) {
          try {
            const nu = await (await getNoteUser()).create(qq);
            for (const ltuid in nu.mysUsers || {}) {
              if (String(ltuid) === String(entry.stuid)) {
                ck = nu.mysUsers[ltuid]?.ck || null;
                break;
              }
            }
          } catch (_) {}
        }
        /* 扫码保存的凭证是 stoken 形式（stuid/stoken/mid），record 接口只认
           ltoken + cookie_token：缺 cookie_token 时会一直报「未登录」，扫码也救不回来。
           这里先用 stoken 换一次标准 cookie，换不到才退回原串。 */
        if (entry.stoken && !/cookie_token(?:_v2)?=/.test(String(ck || ''))) {
          try {
            const base = ck || `stuid=${entry.stuid || ''};stoken=${entry.stoken};mid=${entry.mid || ''};`;
            const { ensureCookieToken } = await import('../common/TL.js');
            const full = await ensureCookieToken(e, base, entry, { forceRefresh: true });
            if (full && /cookie_token(?:_v2)?=/.test(full)) ck = full;
          } catch (_) {}
        }
        pushCk(ck);
      }
    }

    if (!uid) {
      try { uid = (await (await getNoteUser()).create(qq)).getUid('bh3'); } catch (_) {}
    }
    if (!region) region = 'cn_gf01';

    /* 配对失败或没有 Stoken 记录时，退到该用户其余绑定账号的 ck 作备选 */
    if (!cks.length) {
      try {
        const nu = await (await getNoteUser()).create(qq);
        for (const ltuid in nu.mysUsers || {}) {
          if (nu.mysUsers[ltuid]?.ck) pushCk(nu.mysUsers[ltuid].ck);
          if (cks.length >= 3) break;
        }
      } catch (_) {}
    }

    if (!ck) ck = cks[0] || null;
    return { qq, uid, region, ck, cks };
  }

async abyss(e) {
    return this._abyss(e, [
      { type: 'bh3_new_abyss', label: '超弦空间' },
      { type: 'bh3_old_abyss', label: '量子流形' },
    ]);
  }

  async oldAbyss(e) {
    return this._abyss(e, [
      { type: 'bh3_old_abyss', label: '旧深渊' },
    ]);
  }

  async abyssBoss(e) {
    logger.mark(`[HoYoGet][bh3_abyss] abyssBoss ${ABYSS_BOSS_VERSION} 已加载`);
    const { getCurrentAbyssInfoByEvent, formatCurrentAbyssInfo } = await loadAbyssBossModule();
    const info = await getCurrentAbyssInfoByEvent(e);
    if (!info) {
      return sendMsg(e, [
        '暂时没有拿到当期深渊 Boss 信息。',
        '可以稍后再试，或发送 #崩三深渊 查看完整战报 / #崩三深渊攻略 查看攻略图。',
      ].join('\n'));
    }
    const abyssText = `${formatCurrentAbyssInfo(info)}\n\n可发送 #崩三深渊攻略 查看详细作业图。`;

    // 联动怪物图鉴：能匹配到 Boss 就合并转发（深渊信息 + 图鉴卡），匹配不到就附一行提示
    let codex = null;
    try { codex = await getBh3BossCodex(info.boss); } catch (_) { codex = null; }
    logger.mark(`[HoYoGet][bh3_abyss] 图鉴联动 boss=${info.boss} codex=${codex === null ? 'null(异常)' : (codex === false ? 'false(未收录)' : 'ok')} icon=${codex && typeof codex === 'object' && codex.icon ? '有' : '无'}`);

    if (codex && typeof codex === 'object') {
      const codexText = codex.text + (codex.url ? `\n数据来源：${codex.url}` : '');
      // 远程图先转 base64 再发，避免适配器自己去下载失败导致丢图
      let iconFile = codex.icon;
      let iconMode = iconFile ? 'url' : 'none';
      if (typeof iconFile === 'string' && /^https?:/i.test(iconFile)) {
        const b64 = await toBase64Url(iconFile);
        if (b64) { iconFile = b64; iconMode = 'base64'; }
      }
      logger.mark(`[HoYoGet][bh3_abyss] Boss 图准备: ${iconMode}`);
      const codexImg = iconFile ? await imageSegment(iconFile) : null;
      let sent = 0;
      const splitSend = async () => {
        await sendMsg(e, abyssText); sent++;
        if (codexImg) {
          try { await sendMsg(e, codexImg); sent++; }
          catch (err) { logger.warn(`[HoYoGet][bh3_abyss] Boss 图发送失败: ${err?.message || err}`); }
        }
        await sendMsg(e, codexText); sent++;
        logger.mark(`[HoYoGet][bh3_abyss] 已分条发送 ${sent} 条（含 Boss 图 ${codexImg ? '是' : '否'}）`);
        return true;
      };
      try {
        // 节点构造也放进 try：segment.image 等可能抛错（运行环境没有全局 segment），
        // 且每条发送都要 await——否则 e.reply 的 reject 不会被 catch 捕获，指令会静默无输出。
        const nodes = [abyssText];
        const codexNode = [];
        if (codexImg) codexNode.push(codexImg);
        codexNode.push(codexText);
        nodes.push(codexNode);
        const fwd = await makeForwardMsg(e, nodes, `崩三当前深渊 · ${info.boss}图鉴`, e.group_id);
        // makeForwardMsg 在适配器不支持时不会抛错，而是静默返回纯文本：
        // 这时改成分条发送，至少把 Boss 图发出来（否则图只剩 [图片] 占位）
        if (typeof fwd === 'string') {
          logger.warn('[HoYoGet][bh3_abyss] 合并转发被降级为纯文本（适配器不支持），改为分条发送含 Boss 图');
          return await splitSend();
        }
        await e.reply(fwd);
        logger.mark(`[HoYoGet][bh3_abyss] 已合并转发（含 Boss 图 ${codexImg ? '是' : '否'}）`);
        return true;
      } catch (err) {
        logger.warn(`[HoYoGet][bh3_abyss] 合并转发失败，回退分条发送: ${err?.message || err}`);
        try {
          return await splitSend();
        } catch (err2) {
          logger.warn(`[HoYoGet][bh3_abyss] 分条发送也失败，退回纯文本: ${err2?.message || err2}`);
        }
        // 最后兜底：至少把深渊信息和图鉴文字发出去，不能什么都不发
        try {
          await sendMsg(e, `${abyssText}\n${codexText}`);
          logger.mark('[HoYoGet][bh3_abyss] 已退回纯文本发送');
          return true;
        } catch (err3) {
          logger.error(`[HoYoGet][bh3_abyss] 纯文本兜底也失败: ${err3?.message || err3}`);
          return false;
        }
      }
    }

    const extra = codex === false ? `\n\n（图鉴暂未收录「${info.boss}」，可发 #崩三怪物 ${info.boss}图鉴 手动查）` : '';
    return sendMsg(e, abyssText + extra);
  }

  async _abyss(e, apiList, options = {}) {
    const auth = await this.getAuth(e);
    bh3Dbg('取号:', `qq=${auth.qq || e.user_id}`, `uid=${auth.uid || '(无)'}`, `region=${auth.region || '(无)'}`, `ck=${auth.ck ? '有' : '无'}`, `候选ck=${(auth.cks || []).length}`);
    if (!auth.uid) return sendMsg(e, '请先扫码绑定崩坏3账号');
    if (!auth.ck) return sendMsg(e, '未找到有效Cookie，请先扫码绑定');

    const { uid, region } = auth;
    bh3Dbg('查询目标:', apiList.map(v => v.label).join(' / '));

    /* 同一 uid 轮换已绑定的 ck：扫码换号后各条 ck 的可用性并不一致，
       只试第一条会表现成「扫码成功、查询仍报 Cookie失效」。 */
    const ckList = (auth.cks && auth.cks.length ? auth.cks : [auth.ck]).filter(Boolean).slice(0, 3);
    let indexRes = null;
    let indexErr = '';
    let lastCode = 0;
    let hitHeaders = mhy.getHeaders(e, ckList[0]);
    for (const cand of ckList) {
      const candHeaders = mhy.getHeaders(e, cand);
      let res;
      try {
        res = await api(e, { type: 'bh3_index', uid, headers: candHeaders, game: 'bh3', server: region, silent: true });
      } catch (err) {
        logger.error('[bh3_abyss] API error:', err);
        return sendMsg(e, '查询失败，请稍后重试');
      }
      /* silent 时 api 层把错误消息当返回值交回来，只有成功才是响应对象 */
      if (res && typeof res === 'object' && res.retcode === 0) {
        indexRes = res;
        hitHeaders = candHeaders;
        break;
      }
      if (typeof res === 'string') indexErr = res;
      else if (res && typeof res === 'object') lastCode = Number(res.retcode);
      const ckTag = (String(cand || '').match(/ltuid=([^;]+)/) || [])[1] || '无ltuid';
      logger.mark(`[HoYoGet][bh3_abyss] index 失败 uid=${uid} retcode=${res?.retcode ?? '-'} message=${res?.message || indexErr || ''} ck=${ckTag} len=${String(cand || '').length}`);
    }
    if (!indexRes) {
      bh3Dbg('bh3_index 失败:', `retcode=${lastCode || '-'}`, `message=${indexErr || ''}`);
      /* -100/10001/-1 既可能是登录态过期，也可能是机房 IP 被风控。
         这里区分不出具体原因，别把用户推去反复扫码。 */
      const riskCodes = [-1, -100, 1001, 10001, 10103, 10041];
      const tip = riskCodes.includes(lastCode)
        ? '米游社拒绝访问（登录态失效或机房 IP 风控），请过几分钟再试；持续出现再[刷新ck]或[扫码登录]'
        : '请[刷新ck]或[扫码登录]后重试';
      return sendMsg(e, `UID${uid} 获取玩家信息失败：${tip}`);
    }
    const headers = hitHeaders;

    const role = indexRes.data?.role || {};
    const level = Number(role.level || 0);
    bh3Dbg('玩家信息:', `昵称=${role.nickname || '(无)'}`, `等级=${level}`);
    const queryList = level > 0 && level <= 80 && apiList.some(ap => ap.type === 'bh3_old_abyss')
      ? [{ type: 'bh3_old_abyss', label: '量子流形' }, ...apiList.filter(ap => ap.type !== 'bh3_old_abyss')]
      : apiList;

    let abyssRes, label = queryList[0].label;
    // Try multiple server values: bound region, inferred official/B服. 80级未突破玩家优先查量子流形。
    let hitServer = '';
    const serverValues = [...new Set([region, mhy.getServer(uid, 'bh3'), 'cn_gf01', 'cn_qd01'].filter(Boolean))];
    for (const sv of serverValues) {
      for (const ap of queryList) {
        label = ap.label;
        try {
          abyssRes = await api(e, { type: ap.type, uid, headers, game: 'bh3', server: sv, silent: true });
          bh3Dbg('接口尝试:', `server=${sv}`, `label=${ap.label}`, `retcode=${abyssRes?.retcode}`, `message=${abyssRes?.message || ''}`);
          if (abyssRes?.retcode === 0) { hitServer = sv; break; }
        } catch (err) {
          bh3Dbg('接口异常:', `server=${sv}`, `label=${ap.label}`, err?.message || err);
        }
      }
      if (abyssRes?.retcode === 0) break;
    }
    if (!abyssRes || abyssRes.retcode !== 0) {
      bh3Dbg(`${label} 全部 server/接口均未取到数据`);
      return sendMsg(e, `UID${uid} 获取${label}数据失败`);
    }
    bh3Dbg('命中数据:', `server=${hitServer}`, `label=${label}`, `reports=${(abyssRes.data?.reports || []).length}`);

    const stats = indexRes.data?.stats || {};
    const pref = indexRes.data?.preference || {};
    const reports = (abyssRes.data?.reports || []).sort(
      (a, b) => parseInt(b.updated_time_second || b.time_second || b.settled_time_second || b.settle_time_second || b.schedule_end || b.settle_time || b.end_time || b.finish_time || 0) - parseInt(a.updated_time_second || a.time_second || a.settled_time_second || a.settle_time_second || a.schedule_end || a.settle_time || a.end_time || a.finish_time || 0)
    );

    if (!reports.length) return sendMsg(e, `UID${uid} 暂无${label}数据`);

    let charStars = {};
    try {
      const cr = await api(e, { type: 'bh3_character', uid, headers, game: 'bh3', server: region });
      if (cr?.retcode === 0 && cr.data?.characters) {
        for (const item of cr.data.characters) {
          const av = item.character?.avatar || {};
          if (av.name) charStars[av.name] = av.star || 0;
        }
      }
    } catch (_) {}

    function rankBadge(star) {
      if (!star || star <= 1) return '';
      if (star >= 5) return `<span class="star-badge" style="background:#f44">SSS</span>`;
      if (star === 4) return `<span class="star-badge" style="background:#f80">SS</span>`;
      if (star === 3) return `<span class="star-badge" style="background:#fd5">S</span>`;
      if (star === 2) return `<span class="star-badge" style="background:#8f8">A</span>`;
      return '';
    }

    const elfRank = ['', 'S', 'SS', 'SSS', 'SSS'];
    const isSimpleLevel = label === '量子流形' || label === '旧深渊';
    const simpleLevelMap = { 1: '禁忌', 2: '原罪', 3: '苦痛', 4: '红莲', 5: '寂灭' };
    const letterLevelMap = { S: '寂灭', A: '红莲', B: '苦痛', C: '原罪', D: '禁忌' };
    const newRankMap = { 1: [1, 1], 2: [2, 1], 3: [2, 2], 4: [2, 3], 5: [3, 1], 6: [3, 2], 7: [3, 3], 8: [4, 1], 9: [5, 1] };
    const oldRankMap = { 1: [1, 1], 2: [2, 1], 3: [3, 1], 4: [4, 1], 5: [5, 1] };
    const rankEmblems = Object.fromEntries([1, 2, 3, 4, 5].map(tier => {
      const image = fs.readFileSync(new URL(`../../resources/bh3_abyss/rank-${tier}.png`, import.meta.url));
      return [tier, `data:image/png;base64,${image.toString('base64')}`];
    }));
    const rankStar = fs.readFileSync(new URL('../../resources/bh3_abyss/rank-star.png', import.meta.url));
    const rankStarData = `data:image/png;base64,${rankStar.toString('base64')}`;
    const gameIcon = fs.readFileSync(new URL('../../resources/game_icons/bh3.webp', import.meta.url));
    const gameLogo = fs.readFileSync(new URL('../../resources/help/games/bh3-logo.png', import.meta.url));
    const fmtLv = lv => {
      if (lv === undefined || lv === null) return '?';
      if (typeof lv === 'string') {
        const clean = lv.replace(/^LV\.?/i, '').toUpperCase();
        if (letterLevelMap[clean]) return letterLevelMap[clean];
      }
      if (isSimpleLevel && simpleLevelMap[lv]) return simpleLevelMap[lv];
      return fmtLevel(lv);
    };
    const getRankMeta = lv => {
      const clean = String(lv ?? '').replace(/^LV\.?/i, '').toUpperCase();
      const oldLevel = ({ D: 1, C: 2, B: 3, A: 4, S: 5 })[clean] || Number.parseInt(clean, 10);
      const level = Number.parseInt(clean, 10);
      const meta = isSimpleLevel ? oldRankMap[oldLevel] : newRankMap[level];
      return meta || (isSimpleLevel ? oldRankMap[3] : newRankMap[7]);
    };

    const reportList = reports.slice(0, 8).map((r, ri) => {
      const bossAvatar = absIcon(r.boss?.avatar || '');
      const bossIcon = bossAvatar
        ? `<img src="${bossAvatar}" alt="">`
        : `<span>${(r.boss?.name || '?')[0]}</span>`;
      const bossName = r.boss?.name || '未知';
      const [rankTier, rankStarCount] = getRankMeta(r.level);
      const rankStars = Array.from({ length: rankStarCount }, () => `<img src="${rankStarData}" alt="星">`).join('');
      const rankIcon = `<span class="rank-mark"><img class="rank-emblem" src="${rankEmblems[rankTier]}" alt=""><span class="rank-stars">${rankStars}</span></span>`;
      const cupText = r.cup_number != null ? `${r.cup_number}杯` : '';
      const settledCup = r.settled_cup_number;
      const cupChange = settledCup ? ` (${settledCup > 0 ? '+' : ''}${settledCup})` : '';
      const lined = (r.lineup || []).map(c => {
        const icon = absIcon(c.icon_path || '');
        const cname = c.name || '';
        const badge = rankBadge(charStars[cname]);
        if (icon) {
          return `<div class="char"><div class="char-icon-wrap"><img class="char-icon" src="${icon}" alt="">${badge}</div><div class="char-name">${cname}</div></div>`;
        }
        return `<div class="char"><div class="char-icon-wrap"><div class="char-icon char-placeholder">${(cname || '?')[0]}</div>${badge}</div><div class="char-name">${cname}</div></div>`;
      }).join('');
      const support = r.elf || r.collaborator || r.collaboration || r.assist || r.support || r.partner;
      const elfHtml = support ? (() => {
        const avatar = support.avatar;
        const eIcon = absIcon(typeof avatar === 'string' ? avatar : (avatar?.icon || avatar?.icon_path || support.icon_path || ''));
        const supportName = support.name || support.character_name || support.avatar_name || avatar?.name || support.character?.name || support.avatar_info?.name || '';
        const fallbackName = '协同者';
        const eImg = eIcon ? `<img src="${eIcon}" alt="">` : `<span>${supportName[0] || fallbackName[0]}</span>`;
        const rankText = elfRank[support.star] || 'S';
        return `<div class="elf-card"><div class="elf-icon">${eImg}</div><div class="collab-rank">${rankText}</div><div class="elf-name">${supportName || fallbackName}</div></div>`;
      })() : '';
      return `<div class="report-card"><div class="card-header"><div class="level-badge">${rankIcon}<span>${fmtLv(r.level)}</span></div><div class="score-wrap"><div class="score">${r.score || 0}</div><div class="score-caption">战绩积分</div></div></div><div class="boss-strip"><span class="boss-label">作战目标</span><span class="boss-name">${bossName}</span></div><div class="card-body"><div class="lineup-wrap"><div class="lineup">${lined}${elfHtml}</div></div><div class="boss-area"><div class="boss-icon">${bossIcon}</div><div class="right-info"><div class="ri-line">排名 #${r.rank || 0}</div><div class="ri-line">${cupText}${cupChange}</div><div class="ri-line time">结算 ${fmtTs(getSettleTs(r))}</div></div></div></div></div>`;
    }).join('\n');

    const bgs = ['bg', 'bg1', 'IMG_20250717_034154'];
    const bg = bgs[Math.floor(Math.random() * bgs.length)];

    const data = {
      uid,
      region: serverMap[region] || region,
      nickname: role.nickname || '未知舰长',
      level: role.level || 0,
      avatarUrl: absIcon(role.AvatarUrl || ''),
      activeDays: stats.active_day_number || 0,
      rating: getMysRating(pref),
      gameIcon: `data:image/webp;base64,${gameIcon.toString('base64')}`,
      gameLogo: `data:image/png;base64,${gameLogo.toString('base64')}`,
      hideFooter: options.hideFooter ? 'hide-footer' : '',
      label, bg,
      reportHtml: reportList,
      dataTime: moment().format('MM-DD HH:mm'),
    };

    let buf;
    const t0 = Date.now();
    try {
      buf = await puppeteer.render('米哈游/bh3_abyss/abyss', {
        // {{ppath}} 不会由框架注入（只有 system/render.js 那条路会），
        // 缺了它 CSS/背景图/图标全部 404，页面退化成无样式的裸 HTML。
        // 层数 = 资源目录段数 + 3：小花火/bh3_abyss/abyss 落在 temp/html/下同深度目录。
        ppath: '../../../../../plugins/HoYoGet-Plugin/resources/',
        ...data,
        ...(options.quality ? { quality: options.quality } : {}),
        sys: { scale: scaleStyle() },
        tplFile: process.cwd() + '/plugins/HoYoGet-Plugin/resources/bh3_abyss/abyss.html',
        saveId: 'bh3_abyss',
      });
    } catch (err) {
      logger.error('[bh3_abyss] render failed:', err);
    }
    bh3Dbg('渲染:', buf && Buffer.isBuffer(buf) ? `图片 ${Math.round((buf.length || 0) / 1024)}KB ${Date.now() - t0}ms` : `失败，降级为文本 ${Date.now() - t0}ms`);

    if (buf && Buffer.isBuffer(buf)) return options.returnBuffer ? buf : sendMsg(e, buf);

    const lines = [
      `📊 UID${uid} ${data.label}战报`,
      `舰长: ${data.nickname}  Lv.${data.level}`,
      ...reports.slice(0, 4).map(r => {
        const chars = (r.lineup || []).map(c => c.name || '').join('、');
        return `[${fmtLevel(r.level)}] ${r.boss?.name || '未知'}  ${r.score || 0}分  #${r.rank || 0}\n  阵容: ${chars}\n  结算: ${fmtTs(getSettleTs(r))}`;
      }),
      `更新时间: ${data.dataTime}`,
    ];
    return sendMsg(e, lines.join('\n'));
  }
}
