import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeSelectedText } from '../../../../../src/shared/contexts/selection/domain/selectionText.ts'
import { SelectionCaptureCoordinator } from '../../../../../src/shared/contexts/selection/domain/selectionCaptureCoordinator.ts'

/**
 * 校验英文句子中的浏览器硬换行会在翻译前合并为空格。
 * @returns 无返回值。
 * @author zhenghq
 */
test('英文整句中的单个硬换行应合并为空格', () => {
  assert.equal(
    normalizeSelectedText('This is a complete\nEnglish sentence selected from a browser.'),
    'This is a complete English sentence selected from a browser.'
  )
})

/**
 * 校验连续软换行和行首尾空格都能稳定规范化。
 * @returns 无返回值。
 * @author zhenghq
 */
test('连续软换行应合并且不产生重复空格', () => {
  assert.equal(
    normalizeSelectedText('  A sentence can be\n  wrapped across\nseveral visual lines.  '),
    'A sentence can be wrapped across several visual lines.'
  )
})

/**
 * 校验 Windows 浏览器划词复制产生的 CRLF 视觉软换行会与 LF 一致地合并，
 * 避免浏览器里视觉换行的完整句子被逐行拆开翻译。
 * @returns 无返回值。
 * @author zhenghq
 */
test('Windows 浏览器整句的 CRLF 视觉换行应合并为空格', () => {
  assert.equal(
    normalizeSelectedText(
      'The quick brown fox jumps\r\nover the lazy dog near the\r\nriver bank every morning.'
    ),
    'The quick brown fox jumps over the lazy dog near the river bank every morning.'
  )
})

/**
 * 校验中文整句中的 CRLF 视觉换行合并时不会在汉字之间引入多余空格。
 * @returns 无返回值。
 * @author zhenghq
 */
test('中文整句中的 CRLF 视觉换行应直接连接', () => {
  assert.equal(
    normalizeSelectedText('这是一个完整的\r\n中文句子，\r\n不应被拆开翻译。'),
    '这是一个完整的中文句子，不应被拆开翻译。'
  )
})

/**
 * 校验 Windows 剪贴板只用单个 CRLF 分隔完整段落时不会被误判为视觉软换行。
 * @returns 无返回值。
 * @author zhenghq
 */
test('Windows 单个换行分隔的完整段落应保留段落边界', () => {
  assert.equal(
    normalizeSelectedText('First paragraph ends here.\r\nSecond paragraph starts here.'),
    'First paragraph ends here.\nSecond paragraph starts here.'
  )
})

/**
 * 校验 Windows 选区末尾的 CRLF 不会把内部换行标记泄漏到最终文本。
 * @returns 无返回值。
 * @author zhenghq
 */
test('Windows 选区末尾带空格或连续 CRLF 时不应出现私有区字符', () => {
  assert.equal(normalizeSelectedText('hello  \r\n'), 'hello')
  assert.equal(normalizeSelectedText('hello \r\n\r\n'), 'hello')
})

/**
 * 校验 Windows 多行选区在去除行尾空格后仍按软换行合并，不产生重复空格。
 * @returns 无返回值。
 * @author zhenghq
 */
test('Windows 多行选区的行尾空格不应污染合并结果', () => {
  assert.equal(normalizeSelectedText('hello \r\nworld  '), 'hello world')
})

/**
 * 校验中文视觉换行合并时不会在汉字之间引入多余空格。
 * @returns 无返回值。
 * @author zhenghq
 */
test('中文整句中的单个硬换行应直接连接', () => {
  assert.equal(normalizeSelectedText('这是一个完整的\n中文句子。'), '这是一个完整的中文句子。')
})

/**
 * 校验浏览器中不带列表符号的多个列表项选区不会被压成一行。
 * 场景：网页列表项没有可选中的项目符号，每项独占一行且无句末标点。
 * @returns 无返回值。
 * @author zhenghq
 */
test('无符号浏览器列表项的换行应保留', () => {
  const listText = [
    '论文导入',
    '支持软件内浏览 Cool Papers 网站并导入文献',
    '支持魔搭网站导入文献',
    '支持 RSS 订阅',
    '支持根据已有文献库推荐arXiv今日文献',
    '支持搜索论文名字导入',
    '支持 Zotero 浏览器插件导入文献'
  ].join('\n')

  assert.equal(normalizeSelectedText(listText), listText)
})

/**
 * 校验短小标题行与后续列表项之间不会被合并成一行。
 * @returns 无返回值。
 * @author zhenghq
 */
test('小标题行与后续无符号列表项的换行应保留', () => {
  const listText = [
    '论文导入',
    '支持搜索论文名字导入',
    '支持页码导航、适应宽/整页、大纲、⌘F 查找、平滑划词、高亮、批注、提问与翻译'
  ].join('\n')

  assert.equal(normalizeSelectedText(listText), listText)
})

/**
 * 校验段落和列表等语义换行不会被错误压平成一行。
 * @returns 无返回值。
 * @author zhenghq
 */
test('空行分隔的段落和列表项换行应保留', () => {
  assert.equal(
    normalizeSelectedText('First paragraph.\n\nSecond paragraph.'),
    'First paragraph.\n\nSecond paragraph.'
  )
  assert.equal(
    normalizeSelectedText('- First item\n- Second item'),
    '- First item\n- Second item'
  )
})

/**
 * 校验 IDEA 等编辑器选中的无缩进代码不会被当成浏览器视觉软换行合并。
 * @returns 无返回值。
 * @author zhenghq
 */
test('无缩进代码选区的换行应完整保留', () => {
  assert.equal(
    normalizeSelectedText('function foo() {\nconst a = 1\nconst b = 2\nreturn a + b\n}'),
    'function foo() {\nconst a = 1\nconst b = 2\nreturn a + b\n}'
  )
})

/**
 * 校验两空格缩进的 JSON / 脚本代码换行与缩进都应保留。
 * @returns 无返回值。
 * @author zhenghq
 */
test('两空格缩进代码选区的换行与缩进应完整保留', () => {
  assert.equal(
    normalizeSelectedText('if (ready) {\n  start()\n} else {\n  stop()\n}'),
    'if (ready) {\n  start()\n} else {\n  stop()\n}'
  )
  assert.equal(
    normalizeSelectedText('{\n  "name": "demo",\n  "version": 1\n}'),
    '{\n  "name": "demo",\n  "version": 1\n}'
  )
})

/**
 * 校验多行 SQL 选区的换行应完整保留。
 * @returns 无返回值。
 * @author zhenghq
 */
test('SQL 多行选区的换行应完整保留', () => {
  assert.equal(
    normalizeSelectedText('SELECT id, name\nFROM users\nWHERE id = 1'),
    'SELECT id, name\nFROM users\nWHERE id = 1'
  )
})

/**
 * 校验带类型声明的代码行（如 Java / C# 局部变量）也会被识别为代码选区。
 * @returns 无返回值。
 * @author zhenghq
 */
test('带类型声明的两行代码选区换行应完整保留', () => {
  assert.equal(
    normalizeSelectedText('String name = "demo"\nint count = 1'),
    'String name = "demo"\nint count = 1'
  )
})

/**
 * 校验 Windows CRLF 代码选区不会因换行标记而漏判，且结果使用 LF 换行。
 * @returns 无返回值。
 * @author zhenghq
 */
test('Windows CRLF 代码选区的换行应完整保留', () => {
  assert.equal(
    normalizeSelectedText('public class Foo {\r\n    private int a;\r\n    private int b;\r\n}'),
    'public class Foo {\n    private int a;\n    private int b;\n}'
  )
})

/**
 * 校验带缩进的普通文本仍会按浏览器视觉软换行合并，避免代码识别误伤散文。
 * @returns 无返回值。
 * @author zhenghq
 */
test('带缩进的普通文本仍应合并软换行', () => {
  assert.equal(
    normalizeSelectedText('  A sentence can be\n  wrapped across\nseveral visual lines.  '),
    'A sentence can be wrapped across several visual lines.'
  )
})

/**
 * 校验终端中带时间戳与日志级别的多行日志不会被当成视觉软换行合并。
 * @returns 无返回值。
 * @author zhenghq
 */
test('带时间戳的终端日志选区换行应完整保留', () => {
  assert.equal(
    normalizeSelectedText(
      '2026-10-09 15:41:42.123 INFO [main] com.example.Foo - started\n' +
        '2026-10-09 15:41:43.456 WARN [main] com.example.Foo - slow\n' +
        '2026-10-09 15:41:44.789 ERROR [main] com.example.Foo - failed'
    ),
    '2026-10-09 15:41:42.123 INFO [main] com.example.Foo - started\n' +
      '2026-10-09 15:41:43.456 WARN [main] com.example.Foo - slow\n' +
      '2026-10-09 15:41:44.789 ERROR [main] com.example.Foo - failed'
  )
})

/**
 * 校验无时间戳但带方括号级别的终端日志换行也应完整保留。
 * @returns 无返回值。
 * @author zhenghq
 */
test('方括号级别的终端日志选区换行应完整保留', () => {
  assert.equal(
    normalizeSelectedText('[INFO] application starting\n[WARN] cache miss\n[ERROR] startup failed'),
    '[INFO] application starting\n[WARN] cache miss\n[ERROR] startup failed'
  )
})

/**
 * 校验应用自身输出的模块前缀结构化日志（如 [capture] key=value）换行应完整保留。
 * @returns 无返回值。
 * @author zhenghq
 */
test('模块前缀的 key=value 终端日志选区换行应完整保留', () => {
  const logText = [
    '[macForeground] 记录源应用 bundleId=com.google.Chrome pid=27547',
    '[capture] button-prefetch status=empty waitedMs=0',
    '[capture] button-capture-start platform=darwin copyFallback=true',
    '[capture] copy-start platform=darwin timeoutMs=800',
    '[capture] copy-shortcut-sent attempt=1 observed=true elapsedMs=256',
    '[capture] copy-retry elapsedMs=428',
    '[capture] copy-shortcut-sent attempt=2 observed=true elapsedMs=552',
    '[capture] copy-finish status=timeout elapsedMs=1188',
    '[macForeground] 跳过交还：应用已不在最前，丢弃过期记录 bundleId=com.google.Chrome'
  ].join('\n')

  assert.equal(normalizeSelectedText(logText), logText)
})

/**
 * 校验模块前缀但没有 key=value 的终端日志（如启动提示、中文状态）换行应完整保留。
 * @returns 无返回值。
 * @author zhenghq
 */
test('模块前缀的中文状态日志选区换行应完整保留', () => {
  const logText = [
    '[autoLaunch] 当前环境不写入自启动配置: skipped',
    '[network] 代理模式已应用: custom',
    '[main] 启动完成 autoTrigger = false triggerMode = button hotkey = Alt + 1 proxyMode = custom',
    '[selectionListener] 模式切换为 button mode=button running=false pauseReasons=[]',
    '[autoTrigger] 划词监听已启动',
    '[selectionListener] 划词监听已启动 mode=button running=true pauseReasons=[]',
    '[autoTrigger] 设置窗口失焦发生在外部 mousedown 之后，保留当前划词起点',
    '[autoTrigger] 设置窗口失焦发生在外部 mousedown 之后，保留当前划词起点',
    '[autoTrigger] 检测到选区 clicks=1 distance=611 duration=937ms button=1'
  ].join('\n')

  assert.equal(normalizeSelectedText(logText), logText)
})

/**
 * 校验选区协调器会在缓存和翻译前统一规范化捕获文本。
 * @returns 测试完成后的 Promise。
 * @author zhenghq
 */
test('选区捕获结果应在进入按钮缓存和翻译流程前合并软换行', async () => {
  const coordinator = new SelectionCaptureCoordinator(async () => (
    'This sentence is\nwrapped by the source document.'
  ))

  const result = await coordinator.prepare({ x: 100, y: 100 })

  assert.deepEqual(result, {
    text: 'This sentence is wrapped by the source document.',
    anchor: { x: 100, y: 100 }
  })
  assert.deepEqual(coordinator.consumePrepared(), result)
})
