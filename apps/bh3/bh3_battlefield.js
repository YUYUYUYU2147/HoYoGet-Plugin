import { yaml, mhy, api, pluginPriority, scaleStyle } from '#HoYoGet';
import fs from 'fs';
import puppeteer from '../../../../lib/puppeteer/puppeteer.js';
import moment from 'moment';
import { sendBh3Image } from '../../system/bh3_image.js';
import { fixBh3BossIconCase } from '../../system/bh3_boss_icons.js';

// genshin 的 NoteUser 必须动态加载：静态 import 在 genshin 缺失或版本变动时会让**整个插件**
// 加载失败（ESM 解析阶段抛 ERR_MODULE_NOT_FOUND，没有 try/catch 兜底）。
import { makeGenshinLoader } from '../../system/genshin_loader.js'
const getNoteUser = makeGenshinLoader('model/mys/NoteUser.js', ['model/mys/NoteUser.js'])

function sendMsg(e, msg, opts = {}) {
  if (opts?.recallMsg !== undefined) return e.reply(msg, true, opts);
  if (typeof msg === 'object' && msg.constructor?.name === 'Buffer') {
    return sendBh3Image(e, msg, opts);
  }
  if (e.group) return e.group.sendMsg([{ type: 'text', data: { text: msg } }]);
  if (e.friend) return e.friend.sendMsg([{ type: 'text', data: { text: msg } }]);
  return e.reply(msg, true, opts);
}

function fmtTs(ts) {
  if (!ts) return '';
  try {
    const sec = parseInt(ts);
    const ms = sec > 1e12 ? sec : sec * 1000;
    return moment(ms).format('MM-DD HH:mm');
  } catch {
    return '';
  }
}

const ICON_BASE = 'https://api-takumi-static.mihoyo.com';

/**
 * 崩三战场 Boss 图标兜底表（resources/bh3_battlefield/boss_icons.json）。
 * 接口偶尔返回错误大小写或失效链接，命中 id 时优先用这里的稳定地址。
 */
let BOSS_ICONS = null;
function loadBossIcons() {
  if (BOSS_ICONS !== null) return BOSS_ICONS;
  try {
    const file = new URL('../../resources/bh3_battlefield/boss_icons.json', import.meta.url);
    BOSS_ICONS = JSON.parse(fs.readFileSync(file, 'utf8')).bosses || {};
  } catch {
    BOSS_ICONS = {};
  }
  return BOSS_ICONS;
}
function bossIconOf(boss) {
  const table = loadBossIcons();
  const hit = table[String(boss?.id ?? '')];
  if (hit?.avatar) return hit.avatar;
  return boss?.avatar ?? boss?.icon ?? boss?.icon_path
    ?? (Array.isArray(boss?.avatars) ? (boss.avatars[0]?.icon || boss.avatars[0]?.avatar) : '')
    ?? '';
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

const areaMap = {
  4: '终极组',
};
function fmtArea(area) {
  return areaMap[area] || `第${area}组`;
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

export class bh3_battlefield extends plugin {
  constructor(e) {
    super({
      name: '[米哈游]崩三记忆战场',
      dsc: '崩坏3记忆战场战报',
      event: 'message',
      priority: pluginPriority('bh3_battlefield', 100),
      rule: [
        { reg: '^[#!！]*(崩三|崩坏3|崩坏三|BH3)(战场|记忆战场|战场战报)$', fnc: 'battlefield' },
        { reg: '^[!！](战场|记忆战场|战场战报)$', fnc: 'battlefield' },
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
              logger.debug?.('[bh3_battlefield] 刷新绑定 Cookie 失败：' + (err?.message || err));
            }
          }
        }
        if (!ck && entry.stuid) {
          try {
            const nu = await (await getNoteUser()).create(qq);
            for (const ltuid in nu.mysUsers || {}) {
              if (String(ltuid) === String(entry.stuid)) {
                ck = nu.mysUsers[ltuid].ck;
                break;
              }
            }
          } catch (_) {}
        }
      }
    }

    if (!uid) {
      try { uid = (await (await getNoteUser()).create(qq)).getUid('bh3'); } catch (_) {}
    }
    if (!region) region = 'cn_gf01';

    if (!ck) {
      try {
        const nu = await (await getNoteUser()).create(qq);
        for (const ltuid in nu.mysUsers || {}) {
          if (nu.mysUsers[ltuid]?.ck) {
            ck = nu.mysUsers[ltuid].ck;
            break;
          }
        }
      } catch (_) {}
    }

    /* 扫码存下的是 stoken 形式凭证（stuid/stoken/mid），record 接口只认
       ltoken + cookie_token，缺了必然报「未登录」，这里统一补一次。 */
    if (!ck) {
      try {
        const { ensureCookieToken } = await import('../common/TL.js');
        const full = await ensureCookieToken(e, ck, null, { forceRefresh: true });
        if (full && /cookie_token(?:_v2)?=/.test(full)) ck = full;
      } catch (_) {}
    }
    return { qq, uid, region, ck };
  }

  async battlefield(e, options = {}) {
    const auth = await this.getAuth(e);
    if (!auth.uid) return sendMsg(e, '请先扫码绑定崩坏3账号');
    if (!auth.ck) return sendMsg(e, '未找到有效Cookie，请先扫码绑定');

    const { uid, region, ck } = auth;
    const headers = mhy.getHeaders(e, ck);

    let indexRes, bfRes;
    try {
      [indexRes, bfRes] = await Promise.all([
        api(e, { type: 'bh3_index', uid, headers, game: 'bh3', server: region }),
        api(e, { type: 'bh3_battle_field', uid, headers, game: 'bh3', server: region }),
      ]);
    } catch (err) {
      logger.error('[bh3_battlefield] API error:', err);
      return sendMsg(e, '查询失败，请稍后重试');
    }

    if (!indexRes || indexRes.retcode !== 0) return sendMsg(e, `UID${uid} 获取玩家信息失败`);
    if (!bfRes || bfRes.retcode !== 0) return sendMsg(e, `UID${uid} 获取战场数据失败`);

    const role = indexRes.data?.role || {};
    const stats = indexRes.data?.stats || {};
    const pref = indexRes.data?.preference || {};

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

    const collabRank = ['', 'S', 'SS', 'SSS'];

    const reports = (bfRes.data?.reports || []).sort(
      (a, b) => parseInt(b.time_second || 0) - parseInt(a.time_second || 0)
    );

    if (!reports.length) return sendMsg(e, `UID${uid} 暂无战场数据`);

    const displayReports = reports.slice(0, 8);
    const latest = displayReports[0];
    const totalScore = latest.score || 0;
    const rank = latest.rank || 0;
    const rankingPct = latest.ranking_percentage || '0';
    const area = latest.area || 0;

    const reportCards = displayReports.map((report, reportIndex) => {
      const battleInfos = (report.battle_infos || []).slice(0, 3);
      const bossCards = battleInfos.map((bi, bossIndex) => {
        const boss = bi.boss || {};
        // 崩三战场 boss 图标字段在不同版本里可能是 avatar / icon / icon_path，
        // 或放在 avatars 数组里，这里逐个兜底，避免某个 boss 图渲染不出来。
        const bossAvatar = bossIconOf(boss)
        const bossIcon = fixBh3BossIconCase(absIcon(typeof bossAvatar === 'string' ? bossAvatar : (bossAvatar?.icon || bossAvatar?.icon_path || '')));
        const bossImg = bossIcon
          ? `<img src="${bossIcon}" alt="">`
          : `<span>${(boss.name || '?')[0]}</span>`;
        const bossName = boss.name || '未知Boss';
        const bossScore = bi.score || 0;

        const lineup = (bi.lineup || []).slice(0, 3).map(c => {
          const icon = absIcon(c.icon_path || '');
          const cname = c.name || '';
          const badge = rankBadge(charStars[cname]);
          if (icon) {
            return `<div class="char"><div class="char-icon-wrap"><img class="char-icon" src="${icon}" alt="">${badge}</div><div class="char-name">${cname}</div></div>`;
          }
          return `<div class="char"><div class="char-icon-wrap"><div class="char-icon char-placeholder">${(cname || '?')[0]}</div>${badge}</div><div class="char-name">${cname}</div></div>`;
        }).join('');

        const support = bi.elf || bi.collaborator || bi.collaboration || bi.assist || bi.support || bi.partner;
        const elfHtml = support ? (() => {
          const avatar = support.avatar;
          const eIcon = absIcon(typeof avatar === 'string' ? avatar : (avatar?.icon || avatar?.icon_path || support.icon_path || ''));
          const supportName = support.name || support.character_name || support.avatar_name || avatar?.name || support.character?.name || support.avatar_info?.name || '';
          const fallbackName = '协同者';
          const eImg = eIcon ? `<img src="${eIcon}" alt="">` : `<span>${supportName[0] || fallbackName[0]}</span>`;
          const rankText = collabRank[support.star] || 'S';
          return `<div class="elf-card"><div class="elf-icon">${eImg}</div><div class="collab-rank">${rankText}</div><div class="elf-name">${supportName || fallbackName}</div></div>`;
        })() : '';

        return `<div class="battle-boss"><div class="boss-icon">${bossImg}</div><div class="boss-details"><div class="boss-title"><span class="boss-index">BOSS ${bossIndex + 1}</span><span class="boss-name">${bossName}</span></div><div class="boss-score">${bossScore}</div></div><div class="lineup">${lineup}${elfHtml}</div></div>`;
      }).join('');
      const reportRank = report.rank || 0;
      const reportPct = report.ranking_percentage || '0';
      return `<section class="report-card"><div class="report-heading"><div class="period"><span class="period-index">RECORD ${String(reportIndex + 1).padStart(2, '0')}</span><span class="period-date">${fmtTs(report.time_second)}</span></div><div class="period-stats"><div><span>总分</span><b>${report.score || 0}</b></div><div><span>档位</span><b>${reportRank}</b></div><div><span>排名</span><b>前${reportPct}%</b></div><div><span>分组</span><b>${fmtArea(report.area || 0)}</b></div></div></div><div class="boss-list">${bossCards || '<div class="empty-report">本期暂无 Boss 记录</div>'}</div></section>`;
    }).join('\n');

    const bgs = ['bg', 'bg1', 'IMG_20250717_034154'];
    const bg = bgs[Math.floor(Math.random() * bgs.length)];
    const gameIcon = fs.readFileSync(new URL('../../resources/game_icons/bh3.webp', import.meta.url));
    const gameLogo = fs.readFileSync(new URL('../../resources/help/games/bh3-logo.png', import.meta.url));

    const data = {
      uid,
      region: serverMap[region] || region,
      nickname: role.nickname || '未知舰长',
      level: role.level || 0,
      avatarUrl: absIcon(role.AvatarUrl || ''),
      gameIcon: `data:image/webp;base64,${gameIcon.toString('base64')}`,
      gameLogo: `data:image/png;base64,${gameLogo.toString('base64')}`,
      hideFooter: options.hideFooter ? 'hide-footer' : '',
      activeDays: stats.active_day_number || 0,
      rating: getMysRating(pref),
      totalScore,
      rank,
      rankingPct,
      area: fmtArea(area),
      bg,
      reportCards,
      reportCount: displayReports.length,
      dataTime: moment().format('MM-DD HH:mm'),
    };

    let buf;
    try {
      buf = await puppeteer.render('米哈游/bh3_battlefield/battlefield', {
        // {{ppath}} 不会由框架注入（只有 system/render.js 那条路会），
        // 缺了它 CSS/背景图/图标全部 404，页面退化成无样式的裸 HTML。
        // 层数 = 资源目录段数 + 3：小花火/bh3_battlefield/battlefield 落在 temp/html/下同深度目录。
        ppath: '../../../../../plugins/HoYoGet-Plugin/resources/',
        ...data,
        ...(options.quality ? { quality: options.quality } : {}),
        sys: { scale: scaleStyle() },
        tplFile: process.cwd() + '/plugins/HoYoGet-Plugin/resources/bh3_battlefield/battlefield.html',
        saveId: 'bh3_battlefield',
      });
    } catch (err) {
      logger.error('[bh3_battlefield] render failed:', err);
    }

    if (buf && Buffer.isBuffer(buf)) return options.returnBuffer ? buf : sendMsg(e, buf);

    const lines = [
      `⚔️ UID${uid} 记忆战场战报`,
      `舰长: ${data.nickname}  Lv.${data.level}`,
      `${data.area} 总分:${totalScore}  ${rank}档  前${rankingPct}%`,
      ...displayReports.flatMap((report, reportIndex) => [
        `\n[第${reportIndex + 1}期] ${fmtTs(report.time_second)}  ${report.score || 0}分  ${report.rank || 0}档  前${report.ranking_percentage || '0'}%`,
        ...(report.battle_infos || []).slice(0, 3).map((bi, i) => {
          const boss = bi.boss || {};
          const chars = (bi.lineup || []).map(c => c.name || '').join('、');
          return `  #${i+1} ${boss.name || '?'} ${bi.score || 0}分\n  阵容: ${chars}`;
        }),
      ]),
      `更新时间: ${data.dataTime}`,
    ];
    return sendMsg(e, lines.join('\n'));
  }
}
