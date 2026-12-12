import { pluginPriority, config, makeForwardMsg } from '#HoYoGet'
import { getCodes } from '../../system/ww_api.js'

/**
 * 鸣潮兑换码
 * 指令：ww兑换码 / 鸣潮兑换码 / 潮兑换码 / ww礼包码 / ww cdk
 * 来源：4399 鸣潮专区 JSONP 为主 + loping151 自有服务为备，本地按有效期过滤。
 * 输出：合并转发；每条「有效期一行」「兑换码一行」分开，便于单独复制。
 */
export class ww_code extends plugin {
  constructor() {
    super({
      name: '[鸣潮]兑换码',
      dsc: '鸣潮兑换码查询（4399 汇总）',
      event: 'message',
      priority: pluginPriority('ww_code', 0),
      rule: [
        { reg: '^[#*%!＃＊％！]?\\s*(?:米哈游)?\\s*(?:ww|mc|MC|鸣潮|潮|万达|明朝)\\s*(?:兑换码|礼包码|cdk|CDK)\\s*$', fnc: 'showCodes' },
      ],
    })
  }

  async showCodes() {
    const cfg = config() || {}
    if (cfg.ww_code_enable === false) return this.reply('鸣潮兑换码查询已关闭')
    await this.reply('正在获取鸣潮兑换码…', true, { recallMsg: 60 })
    let codes = []
    try { codes = await getCodes({ wavesToken: cfg.ww_waves_token || '' }) } catch (err) {
      logger.warn?.(`[HoYoGet][ww兑换码] 获取失败：${err?.message || err}`)
    }
    if (!codes.length) return this.reply('暂时没取到有效的鸣潮兑换码，请稍后再试。', true)

    if (cfg.ww_code_forward === 'off') {
      // 逐条：每个码一条，前面带有效期
      for (const c of codes) {
        const exp = c.expireTs ? `有效期至 ${new Date(c.expireTs).toLocaleDateString('zh-CN')}` : '长期/未知'
        await this.e.reply(`${exp}\n${c.code}`, false)
      }
      return
    }

    // 合并转发：日期一条、码一条，独立节点
    const nodes = [['【鸣潮兑换码】有效期内，日期与码分开各一条，方便复制']]
    for (const c of codes) {
      const exp = c.expireTs ? `有效期至 ${new Date(c.expireTs).toLocaleDateString('zh-CN')}` : '长期/未知有效期'
      nodes.push([exp])
      nodes.push([c.code])
    }
    return this.e.reply(await makeForwardMsg(this.e, nodes, '鸣潮兑换码'))
  }
}

export default ww_code
