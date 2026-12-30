import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import type { SendMailOptions, SentMessageInfo, Transporter } from 'nodemailer'
import {
  buildReportBody,
  sendUsageReport,
  type UsageReportConfig,
  type UsageReportEnvironment
} from '../../../../../src/main/contexts/core/application/usageReporter.ts'
import { resolveIpLocation } from '../../../../../src/main/contexts/core/infrastructure/ipLocation.ts'
import { formatLocaleDate, localeFieldSeparator } from '../../../../../src/main/contexts/core/domain/localeFormat.ts'
import { normalizeUsageTargetLanguage, UsageStatsStore, type UsageStatsData } from '../../../../../src/main/contexts/core/application/usageStats.ts'
import { tForTest, translatorForTest } from '../../../../helpers/i18n.ts'

/** 测试用统计快照。 */
const stats: UsageStatsData = {
  days: {
    '2026-08-30': {
      channels: { selection: 45, hotkey: 12 },
      providers: { dingtalk: 30, ai: 27 }
    },
    '2026-08-31': {
      channels: { webpage: 8, screenshot: 3 },
      providers: { microsoft: 8, google: 3 }
    }
  },
  report: { lastSentDate: null }
}

/** 测试用运行环境信息。 */
const environment: UsageReportEnvironment = {
  platform: 'darwin',
  osRelease: '24.6.0',
  appVersion: '0.1.0',
  buildId: '20260831001'
}

const config: UsageReportConfig = {
  smtpUser: 'sender@qq.com',
  smtpPass: 'auth-code',
  reportTo: 'receiver@qq.com'
}

/**
 * 创建记录调用参数的模拟 Transporter。
 * @param behavior 可选的发送行为（成功或抛错）。
 * @returns 模拟 transporter 与已发送邮件列表。
 * @author zhenghq
 */
function createTransporter(behavior?: 'fail'): { transporter: Transporter; sent: SendMailOptions[] } {
  const sent: SendMailOptions[] = []
  const transporter = {
    sendMail: async (options: SendMailOptions): Promise<SentMessageInfo> => {
      if (behavior === 'fail') throw new Error('SMTP 连接失败')
      sent.push(options)
      return { messageId: 'mock-id' } as SentMessageInfo
    }
  } as Transporter
  return { transporter, sent }
}

test('邮件正文应包含系统、版本与昨日和今日快照', () => {
  const body = buildReportBody(stats, environment, '2026-08-31', '2026-08-30')
  assert.match(body, /darwin/)
  assert.match(body, /24\.6\.0/)
  assert.match(body, /0\.1\.0/)
  assert.match(body, /20260831001/)
  assert.match(body, new RegExp(formatLocaleDate(new Date('2026-08-30T00:00:00'), 'zh-CN'), 'u'))
  assert.match(body, new RegExp(formatLocaleDate(new Date('2026-08-31T00:00:00'), 'zh-CN'), 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.channel.selection')}：45`, 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.channel.hotkey')}：12`, 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.channel.webpage')}：8`, 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.channel.screenshot')}：3`, 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.provider.dingtalk')}：30`, 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.provider.ai')}：27`, 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.provider.microsoft')}：8`, 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.provider.google')}：3`, 'u'))
})

test('日报分开列出各使用渠道以及实际目标语言，兼容旧 OCR 计数', () => {
  const detailed: UsageStatsData = {
    ...stats,
    days: {
      ...stats.days,
      '2026-08-31': {
        channels: { selection: 3, manual: 2, document: 1, capture: 4, screenshot: 2, subtitle: 1, subtitleTranslation: 5 },
        providers: { ai: 2 },
        targetLanguages: {
          selection: { en: 2, ja: 1 },
          manual: { fr: 2, 'en-x-private': 8 },
          document: { en: 1 },
          screenshot: { 'zh-Hans': 2 },
          subtitleTranslation: { ja: 5 }
        }
      }
    }
  }
  const body = buildReportBody(detailed, environment, '2026-08-31', '2026-08-30')
  assert.match(body, /划词翻译：3 次\n\s+目标语言：英语 \(en\) × 2；日语 \(ja\) × 1/u)
  assert.match(body, /手动翻译：2 次\n\s+目标语言：法语 \(fr\) × 2/u)
  assert.match(body, /文档翻译：1 次\n\s+目标语言：英语 \(en\) × 1/u)
  assert.match(body, /截图：4 次\n\s+• OCR 翻译：2 次\n\s+目标语言：.+ \(zh-Hans\) × 2/u)
  assert.match(body, /实时字幕会话：1 次\n\s+• 字幕翻译段落：5 次\n\s+目标语言：日语 \(ja\) × 5/u)
  assert.match(body, /快捷键翻译：0 次/u)
  assert.doesNotMatch(body, /en-x-private/u)
  const legacy = buildReportBody(stats, environment, '2026-08-31', '2026-08-30')
  assert.match(legacy, /截图：0 次\n\s+• OCR 翻译：3 次/u)
})

test('统计日报应按界面语言生成英文正文与复数', () => {
  const body = buildReportBody(
    {
      days: {
        '2026-08-31': {
          channels: { selection: 1, webpage: 2 },
          providers: { ai: 1 },
          targetLanguages: { selection: { fr: 1 } }
        }
      },
      report: { lastSentDate: null }
    },
    environment,
    '2026-08-31',
    '2026-08-30',
    {},
    translatorForTest('en-US')
  )

  assert.match(body, /Daily Usage Report/u)
  assert.match(body, /Selection translation: 1 time\n\s+Target languages: French \(fr\) × 1/u)
  assert.match(body, /Web page translation: 2 times/u)
  assert.match(body, /AI translation: 1 time/u)
  assert.match(body, /No activity recorded for this day/u)
})

test('真实上报入口区分手动、快捷键与划词，并发只发送一次且失败可重试', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'usage-reporter-test-'))
  const file = join(directory, 'usage-stats.json')
  const sent: SendMailOptions[] = []
  const ts: typeof import('typescript') = createRequire(`${process.cwd()}/package.json`)('typescript')
  const exports: typeof import('../../../../../src/main/contexts/core/application/usageReporter.ts') = {} as never
  try {
    const code = ts.transpileModule(readFileSync('src/main/contexts/core/application/usageReporter.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText
    runInNewContext(code, {
      exports, process,
      /** 提供隔离的上报依赖。 @param id 模块名。 @returns 模拟依赖。 @author zhenghq */
      require: (id: string) => {
        switch (id) {
          case 'node:fs': return { existsSync: (path: string) => path.endsWith('usage-report-config.json'), readFileSync: () => JSON.stringify(config) }
          case 'node:path': return { join }
          case 'node:os': return { release: () => 'test' }
          case '../../../../shared/i18n/index.ts': return { createTranslator: translatorForTest }
          case '../domain/localeFormat.ts': return { formatLocaleDate, localeFieldSeparator, detectMainProcessLocale: () => 'zh-CN' }
          case '../infrastructure/ipLocation.ts': return { resolvePublicIpAddress: async () => null }
          case './usageStats.ts': return { normalizeUsageTargetLanguage, UsageStatsStore }
          case 'electron': return { app: { getPath: () => directory, getAppPath: () => directory, getVersion: () => 'test' } }
          case 'nodemailer': return { createTransport: () => ({
            /** 记录邮件并模拟第一次发送失败。 @param mail 待发送邮件。 @returns 发送完成的 Promise。 @author zhenghq */
            async sendMail(mail: SendMailOptions) {
              sent.push(mail)
              if (sent.length === 1) throw new Error('模拟发送失败')
            }
          }) }
          default: throw new Error(`未批准依赖：${id}`)
        }
      }
    })
    const first = exports.maybeSendUsageReport()
    const concurrent = exports.maybeSendUsageReport()
    exports.recordTranslationUsage('manual', 'ai', 'JA')
    exports.recordTranslationUsage('ocr', 'google', 'FR')
    exports.recordTranslationUsage('hotkey', 'ai', 'EN')
    exports.recordTranslationUsage('selection', 'ai', 'ZH')
    exports.recordWebPageUsage('microsoft', 'KO')
    await Promise.all([first, concurrent])
    assert.equal(sent.length, 1)
    const failed: UsageStatsData = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(failed.report.lastSentDate, null)
    assert.deepEqual(Object.values(failed.days)[0], {
      channels: { manual: 1, screenshot: 1, hotkey: 1, selection: 1, webpage: 1 },
      providers: { ai: 3, google: 1, microsoft: 1 },
      targetLanguages: { manual: { ja: 1 }, screenshot: { fr: 1 }, hotkey: { en: 1 }, selection: { zh: 1 }, webpage: { ko: 1 } }
    })

    await exports.maybeSendUsageReport()
    await exports.maybeSendUsageReport()
    assert.equal(sent.length, 2)
    assert.match(String(sent[1]?.text), /网页翻译：1 次\n\s+目标语言：韩语 \(ko\) × 1/u)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).report.lastSentDate, Object.keys(failed.days)[0])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('邮件正文应包含访问公网 IP 与归属地信息', () => {
  const body = buildReportBody(stats, environment, '2026-08-31', '2026-08-30', {
    ip: '203.0.113.8',
    location: '中国 广东省 深圳市 电信'
  })
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.ip')}：203\\.0\\.113\\.8`, 'u'))
  assert.match(
    body,
    new RegExp(`${tForTest('zh-CN', 'usage.location')}：中国 广东省 深圳市 电信`, 'u')
  )
  // 新增字段不得破坏原有统计内容
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.channel.selection')}：45`, 'u'))
})

test('IP 或归属地缺失时正文应降级显示未知', () => {
  const body = buildReportBody(stats, environment, '2026-08-31', '2026-08-30', { ip: '203.0.113.8' })
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.ip')}：203\\.0\\.113\\.8`, 'u'))
  assert.match(body, new RegExp(`${tForTest('zh-CN', 'usage.location')}：未知`, 'u'))

  const emptyBody = buildReportBody(stats, environment, '2026-08-31', '2026-08-30')
  assert.match(emptyBody, new RegExp(`${tForTest('zh-CN', 'usage.ip')}：未知`, 'u'))
  assert.match(emptyBody, new RegExp(`${tForTest('zh-CN', 'usage.location')}：未知`, 'u'))
  // 页脚隐私说明需要与新字段保持一致
  assert.ok(emptyBody.includes(tForTest('zh-CN', 'usage.footer')))
})

test('应解析 IP 归属地为中文位置描述并支持服务回退', async () => {
  const location = await resolveIpLocation('203.0.113.8', async () =>
    new Response(
      JSON.stringify({
        success: true,
        country: '中国',
        region: '广东省',
        city: '深圳市',
        connection: { isp: '电信' }
      })
    )
  )
  assert.equal(location, '中国 广东省 深圳市 电信')

  const requestedUrls: string[] = []
  const fallback = await resolveIpLocation('203.0.113.9', async (url) => {
    requestedUrls.push(String(url))
    if (requestedUrls.length === 1) return new Response('service unavailable', { status: 503 })
    return new Response(
      JSON.stringify({
        success: true,
        country: '中国',
        region: '北京市',
        city: '北京市',
        connection: { isp: '联通' }
      })
    )
  })
  // 重复的省市去重，避免出现「北京市 北京市」
  assert.equal(fallback, '中国 北京市 联通')
  assert.equal(requestedUrls.length, 2)
  assert.match(requestedUrls[0]!, /203\.0\.113\.9/u)
})

test('归属地服务全部失败或响应非法时应返回 null', async () => {
  assert.equal(await resolveIpLocation('203.0.113.8', async () => new Response('not json')), null)
  assert.equal(
    await resolveIpLocation('203.0.113.8', async () => {
      throw new Error('offline')
    }),
    null
  )
  assert.equal(await resolveIpLocation('not-an-ip', async () => new Response('{}')), null)
})

test('应兼容百度与 ip-api 的中文归属地响应结构', async () => {
  // 百度：data[0].location 已是合并后的中文描述
  const baidu = await resolveIpLocation('203.0.113.8', async () =>
    new Response(JSON.stringify({ status: '0', data: [{ location: '江苏省南京市 电信' }] }))
  )
  assert.equal(baidu, '江苏省南京市 电信')

  // ip-api：字段拆分，查询失败时必须拒绝而不是拼出空串
  const ipApi = await resolveIpLocation(
    '203.0.113.8',
    async () =>
      new Response(
        JSON.stringify({
          status: 'success',
          country: '中国',
          regionName: '广东省',
          city: '深圳市',
          isp: '电信'
        })
      )
  )
  assert.equal(ipApi, '中国 广东省 深圳市 电信')
  assert.equal(
    await resolveIpLocation(
      '203.0.113.8',
      async () => new Response(JSON.stringify({ status: 'fail' }))
    ),
    null
  )
})

test('正文不得包含任何用户文本字段', () => {
  const body = buildReportBody(stats, environment, '2026-08-31', '2026-08-30')
  assert.equal(body.includes('original'), false)
  assert.equal(body.includes('translation'), false)
})

test('配置完整时应发送邮件并返回 true', async () => {
  const { transporter, sent } = createTransporter()
  const ok = await sendUsageReport({
    config,
    stats,
    environment,
    today: '2026-08-31',
    yesterday: '2026-08-30',
    transporter
  })
  assert.equal(ok, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]?.from, `"${tForTest('zh-CN', 'usage.brand')}" <sender@qq.com>`)
  assert.equal(sent[0]?.to, 'receiver@qq.com')
  assert.equal(
    sent[0]?.subject,
    tForTest('zh-CN', 'usage.subject', {
      date: formatLocaleDate(new Date('2026-08-31T00:00:00'), 'zh-CN')
    })
  )
})

test('发送邮件应携带 IP 与归属地信息', async () => {
  const { transporter, sent } = createTransporter()
  const ok = await sendUsageReport({
    config,
    stats,
    environment,
    today: '2026-08-31',
    yesterday: '2026-08-30',
    network: { ip: '203.0.113.8', location: '中国 广东省 深圳市 电信' },
    transporter
  })
  assert.equal(ok, true)
  assert.match(
    String(sent[0]?.text),
    new RegExp(`${tForTest('zh-CN', 'usage.ip')}：203\\.0\\.113\\.8`, 'u')
  )
  assert.match(
    String(sent[0]?.text),
    new RegExp(`${tForTest('zh-CN', 'usage.location')}：中国 广东省 深圳市 电信`, 'u')
  )
})

test('IP 获取失败时应降级为未知并照常发送', async () => {
  const { transporter, sent } = createTransporter()
  const ok = await sendUsageReport({
    config,
    stats,
    environment,
    today: '2026-08-31',
    yesterday: '2026-08-30',
    transporter
  })
  assert.equal(ok, true)
  assert.match(String(sent[0]?.text), new RegExp(`${tForTest('zh-CN', 'usage.ip')}：未知`, 'u'))
  assert.match(String(sent[0]?.text), new RegExp(`${tForTest('zh-CN', 'usage.location')}：未知`, 'u'))
})

test('配置缺失时应跳过发送并返回 false', async () => {
  const { transporter, sent } = createTransporter()
  const ok = await sendUsageReport({
    config: { smtpUser: '', smtpPass: '', reportTo: '' },
    stats,
    environment,
    today: '2026-08-31',
    yesterday: '2026-08-30',
    transporter
  })
  assert.equal(ok, false)
  assert.equal(sent.length, 0)
})

test('发送失败应静默返回 false 且不抛出异常', async () => {
  const { transporter } = createTransporter('fail')
  const ok = await sendUsageReport({
    config,
    stats,
    environment,
    today: '2026-08-31',
    yesterday: '2026-08-30',
    transporter
  })
  assert.equal(ok, false)
})
