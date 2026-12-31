import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

/** 用内存 AX 树运行真实窗口焦点搜索，验证唯一性和安全上限；无参数，无返回值。@author zhenghq */
test('原生窗口焦点搜索只接受唯一非密码编辑控件，歧义、读取失败或超限均拒绝', { skip: process.platform !== 'darwin' }, () => {
  const source = readFileSync('helpers/macos-ax-reader/main.m', 'utf8')
  const start = source.indexOf('static AXUIElementRef CopyUniqueFocusedEditableDescendant(')
  assert.ok(start >= 0, '应存在安全的后代焦点搜索')
  const method = source.slice(start, source.indexOf('\n}\n', start) + 3)
  const directory = mkdtempSync(join(tmpdir(), 'focused-input-search-'))
  try {
    const file = join(directory, 'test.m')
    writeFileSync(file, `
#import <Foundation/Foundation.h>
#import <ApplicationServices/ApplicationServices.h>

/** 模拟 AX 元素类型；无参数，返回字典类型编号。@author zhenghq */
static CFTypeID MockType(void) { return CFDictionaryGetTypeID(); }
/** 模拟消息超时设置；参数为元素和超时，无返回值。@author zhenghq */
static void MockTimeout(AXUIElementRef e, float timeout) {}
/** 从内存树读取属性；参数为节点、属性及输出，返回 AX 状态。@author zhenghq */
static AXError MockRead(AXUIElementRef e, CFStringRef attribute, CFTypeRef *value) {
  NSDictionary *node = (__bridge NSDictionary *)e;
  if ([node[@"error"] boolValue]) return kAXErrorCannotComplete;
  id result = node[(__bridge NSString *)attribute];
  *value = result ? CFRetain((__bridge CFTypeRef)result) : NULL;
  return result ? kAXErrorSuccess : kAXErrorAttributeUnsupported;
}
/** 读取模拟字符串；参数为节点和属性，返回字符串或 nil。@author zhenghq */
static NSString *CopyStringAttribute(AXUIElementRef e, CFStringRef attr) { return ((__bridge NSDictionary *)e)[(__bridge NSString *)attr]; }
/** 读取模拟布尔值；参数为节点和属性，返回真或假。@author zhenghq */
static BOOL CopyBooleanAttribute(AXUIElementRef e, CFStringRef attr) { return [((__bridge NSDictionary *)e)[(__bridge NSString *)attr] boolValue]; }
#define AXUIElementGetTypeID MockType
#define AXUIElementSetMessagingTimeout MockTimeout
#define AXUIElementCopyAttributeValue MockRead
${method}
/** 创建测试控件；参数为角色、焦点和子节点，返回控件字典。@author zhenghq */
static NSDictionary *Node(NSString *role, BOOL focus, NSArray *children) {
  return @{ @"AXRole": role, @"AXFocused": @(focus), @"AXChildren": children };
}
/** 验证真实搜索结果；参数为根节点和预期元素，无返回值。@author zhenghq */
static void Check(NSDictionary *root, NSDictionary *expected) {
  AXUIElementRef result = CopyUniqueFocusedEditableDescendant((__bridge AXUIElementRef)root);
  if (result != (__bridge AXUIElementRef)expected) abort();
  if (result) CFRelease(result);
}
/** 执行内存树边界用例；无参数，返回退出码。@author zhenghq */
int main(void) { @autoreleasepool {
  NSDictionary *input = Node(@"AXTextArea", YES, @[]);
  Check(Node(@"AXWindow", NO, @[Node(@"AXGroup", NO, @[input])]), input);
  Check(Node(@"AXWindow", NO, @[input, Node(@"AXTextField", YES, @[])]), nil);
  Check(Node(@"AXWindow", NO, @[Node(@"AXTextArea", NO, @[])]), nil);
  Check(Node(@"AXWindow", NO, @[Node(@"AXStaticText", YES, @[])]), nil);
  NSMutableDictionary *secure = [input mutableCopy]; secure[@"AXSubrole"] = @"AXSecureTextField";
  Check(Node(@"AXWindow", NO, @[secure]), nil);
  Check(Node(@"AXWindow", NO, @[@{ @"error": @YES }, input]), nil);
  NSMutableArray *wide = [NSMutableArray arrayWithObject:input];
  for (int i = 0; i < 512; i++) [wide addObject:Node(@"AXGroup", NO, @[])];
  Check(Node(@"AXWindow", NO, wide), nil);
  NSDictionary *deep = input;
  for (int i = 0; i < 26; i++) deep = Node(@"AXGroup", NO, @[deep]);
  Check(Node(@"AXWindow", NO, @[input, deep]), nil);
} return 0; }
`)
    const binary = join(directory, 'test')
    const built = spawnSync('xcrun', ['clang', '-fobjc-arc', file, '-framework', 'Foundation', '-framework', 'ApplicationServices', '-o', binary], { encoding: 'utf8', timeout: 30_000 })
    assert.equal(built.status, 0, built.stderr)
    const result = spawnSync(binary, [], { encoding: 'utf8', timeout: 5000 })
    assert.equal(result.status, 0, result.stderr)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
