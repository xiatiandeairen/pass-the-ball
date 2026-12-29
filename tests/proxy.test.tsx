// 第二版第 2 步：代答、起草、什么时候叫我
import { expect, test, type Engine } from 'claude-code/testing'

import { clockText } from '../hooks/docs'
import { changeSettings, NO_SETTINGS, type Setting } from '../hooks/settings'
import { band, comment, doc, edit, NOW, START, world, type FakeDoc, TAG } from './fake'

const texts = async ($: Engine, type: 'Text' | 'Button') => {
  const ui = await band($)
  const all = (await ui.findAll({ type })).map(t => t.text).filter(t => t !== TAG)
  await ui.unmount()
  return all
}
const lines = ($: Engine) => texts($, 'Text')
const click = async ($: Engine, label: string) => {
  const ui = await band($)
  await ui.press({ key: (await ui.findAll({ type: 'Button', text: label })).find(b => b.text === label)!.key! })
  await ui.unmount()
}
const row = (no: string, who: string, state: string, reply = '') => ({ no, topic: `事项${no}`, who, state, reply })
const BODY = '提测包是 2.0.0 (118)，明天出'
const theirs = (...rows: ReturnType<typeof row>[]): FakeDoc => ({ ...doc('发版', false, rows), body: BODY })
const set = (s: Partial<Setting>, more = {}) => ({ 'settings:guest': { docs: { 发版: { when: 'now', fact: 'draft', plan: 'draft', ...s } }, ...more } })
const AUTO = set({ fact: 'auto' })
const FACT = { about: 'fact', quote: BODY, draft: '包是 118' }
const change = ($: Engine, input: Record<string, unknown>) => $.tool.call({ tool: 'mcp__pass-the-ball__my_turn_settings', ...input } as never) as unknown as Promise<{ result: string }>
const MIN = 60_000

// S5 设了直接答、文档里有原话：贴原文，不弹通知，只留一行灰字
test('av_answer_quotes_the_doc_without_disturbing', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待确认', reply: `agent：${BODY}` })
  expect(await lines($)).toEqual([`○ 代答了  《发版》T1：${BODY}`])
  expect(log.notices).toEqual([])
  await click($, '知道了')
  expect(await lines($)).toEqual([])
})

// U23 引的原文在文档里找不到，或抄的是问题本身：不直接发，草稿给我看
for (const [name, quote] of [['made_up', '提测包是 2.0.1 (121)'], ['the_question', '事项T1']] as const) test(`av_answer_not_sent_when_quote_is_${name}`, async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: { ...FACT, quote } }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待处理', reply: '' })
  expect(await lines($)).toEqual(['● 老陈问你  《发版》T1 事项T1  草稿：包是 118'])
})

// U24 判为要本人的：就算给了原话和草稿也不代答，也不显示草稿
test('av_answer_never_for_things_that_need_me', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: { ...FACT, about: 'mine' } }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待处理', reply: '' })
  expect(await lines($)).toEqual(['● 老陈派给你  《发版》T1 事项T1'])
})

// U24.1 回复格里已经有话：不代答，免得盖掉
test('av_answer_never_over_existing_reply', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达', '小李：已改一半'))
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待处理', reply: '小李：已改一半' })
})

// U24.2 对方点了找本人：叫我本人，这件不再代答，这一类退回先过目
test('av_answer_asker_wants_me', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], AUTO)
  net.says = { T1: FACT, T2: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  edit(d, 'T1', { state: '未送达', reply: '找本人' })
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待处理', reply: '找本人' })
  expect(await lines($)).toEqual(['● 老陈要你本人看  《发版》T1 事项T1'])
  expect(log.asked.length).toBe(1)
  // 就算对方把“找本人”三个字删了再派，也不再代答。
  edit(d, 'T1', { state: '未送达', reply: '' })
  await clock.advance(16_000)
  expect(d.rows[0]!.state).toBe('待处理')
  expect(log.asked.length).toBe(1)
  // 别的同类事也改成先给我看。
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(16_000)
  expect(d.rows[1]!.state).toBe('待处理')
  expect((await lines($))[0]).toContain('草稿：包是 118')
})

// U24.4 换一台电脑，本机没有代答过的记录：对方写着“找本人”，照样不看、不代答
test('av_answer_in_person_is_known_on_another_computer', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达', '找本人'))
  const { clock, log } = world(on, [d], AUTO)
  await $.session.start(START)
  await clock.advance(16_000)
  expect([log.asked.length, await lines($)]).toEqual([0, ['● 老陈要你本人看  《发版》T1 事项T1']])
})

// U24.3 我点改一下，同样收回；对方在网页里直接打回也一样
for (const how of ['me', 'web'] as const) test(`av_answer_corrected_by_${how}`, async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  if (how === 'me') await click($, '改一下')
  else edit(d, 'T1', { state: '待处理' })
  await clock.advance(16_000)
  expect((log.stored['settings:guest'] as { docs: Record<string, Setting> }).docs['发版']!.fact).toBe('draft')
  if (how === 'me') expect([log.filled, await lines($)]).toEqual(['回复《发版》T1改成：', []])
})

// S5 提问的人看得出是代答的，能点找本人
test('answer_asker_side_buttons', async ($, on) => {
  const d = doc('发版', true, [row('T1', '@小王', '待确认', 'agent：提测包是 2.0.0 (118)')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 小王的 agent 代答了  《发版》T1：提测包是 2.0.0 (118)'])
  expect(await texts($, 'Button')).toEqual(['可以', '找本人'])
  await click($, '找本人')
  expect(d.rows[0]).toMatchObject({ state: '未送达', reply: '找本人' })
})

// U26 别的窗口正在看这件事：这个窗口不再看，也不代答
test('av_answer_only_once_with_two_windows', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  d.rows[0]!.id = 900
  const { clock, log, net } = world(on, [d], { ...AUTO, 'looks:guest': [{ key: `发版/s1.90000/${NOW + 2_000}`, uid: '发版/s1.90000', slug: '发版', label: '', at: NOW, result: 'looking' }] })
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(40_000)
  expect([log.asked.length, log.writes, d.rows[0]!.state]).toEqual([0, 0, '未送达'])
})

// U26.1 看的时候别的窗口（或我在网页里）已经答了：不盖掉
test('av_answer_not_over_a_reply_just_written', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  net.onAsk = () => edit(d, 'T1', { state: '待确认', reply: '我自己答了' })
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待确认', reply: '我自己答了' })
})

// S5 草稿：发就写进文档；连着三次没改，问一次要不要以后直接答
test('draft_sent_three_times_offers_auto', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({}))
  net.says = { T1: FACT, T2: FACT, T3: FACT }
  await $.session.start(START)
  for (const no of ['T1', 'T2', 'T3']) {
    if (no !== 'T1') d.rows.push(row(no, '@我', '未送达'))
    d.rev += 1
    await clock.advance(16_000)
    expect((await lines($)).filter(l => l.includes('以后')).length).toBe(0)
    await click($, '发')
    expect(d.rows.at(-1)).toMatchObject({ state: '待确认', reply: '包是 118' })
  }
  expect((await lines($)).length).toBe(1)
  await click($, '以后直接答')
  expect((log.stored['settings:guest'] as { docs: Record<string, Setting> }).docs['发版']).toMatchObject({ when: 'now', fact: 'auto', plan: 'draft' })
  expect(await lines($)).toEqual([])
})

// S5 三次里有一次是我自己答的：不问
test('draft_streak_broken_by_my_own_answer', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'), row('T2', '@我', '未送达'), row('T3', '@我', '未送达'))
  const { clock, net } = world(on, [d], set({}))
  net.says = { T1: FACT, T2: FACT, T3: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  await click($, '我来答')
  await click($, '发')
  await click($, '发')
  expect(d.rows.filter(r => r.state === '待确认').length).toBe(2)
  expect((await lines($)).filter(l => l.includes('以后')).length).toBe(0)
})

// S5 草稿要改，或我自己答：填进输入框，不写文档；不算“没改就发”
test('draft_edit_or_take_over_writes_nothing', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({}))
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  await click($, '改')
  expect(log.filled).toBe('回复《发版》T1：包是 118')
  await click($, '我来答')
  expect(log.filled).toBe('回复《发版》T1：')
  expect(await lines($)).toEqual(['● 老陈派给你  《发版》T1 事项T1'])
  expect(d.rows[0]).toMatchObject({ state: '待处理', reply: '' })
})

// S5 发之前对方在回复格里写了话：不盖掉
test('av_draft_not_sent_over_new_words', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({}))
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  edit(d, 'T1', { reply: '不用查了，找到了' })
  await click($, '发')
  expect([d.rows[0]!.reply, log.toasts.length]).toEqual(['不用查了，找到了', 1])
})

// U27 文档里没写：后台去查，草稿回到提醒行，主会话没动静
test('draft_by_background_comes_back_to_the_line', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({}))
  net.says = { T1: { about: 'plan' } }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['● 老陈问你  《发版》T1 事项T1  文档里没写'])
  await click($, '帮我起草')
  expect(await lines($)).toEqual(['● 老陈问你  《发版》T1 事项T1  正在起草…'])
  expect([log.spawned.length, log.spawned[0]!.includes('事项T1')]).toEqual([1, true])
  const report = { agentId: 'bg-1', subagentType: 'pass-the-ball:drafter', provider: { kind: 'plugin', name: 'pass-the-ball' }, status: 'completed', text: '好的\n{"draft":"会提示重试","basis":"Login.swift:20"}' }
  expect(await $.agent.report(report as never)).toMatchObject({ consumed: '草稿放到提醒行上了' })
  expect(await lines($)).toEqual(['● 老陈问你  《发版》T1 事项T1  草稿：会提示重试（依据：Login.swift:20）'])
  expect([log.submitted, log.notices.length]).toEqual(['', 1])
})

// U27.1 没查到、失败：说清楚，不编；别人的后台任务不碰
test('draft_by_background_finds_nothing', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], set({}))
  net.says = { T1: { about: 'plan' } }
  on('agent.report', () => ({ text: '原样' }) as never)
  await $.session.start(START)
  await clock.advance(16_000)
  await click($, '帮我起草')
  const report = { agentId: 'bg-9', subagentType: 'Explore', provider: { kind: 'engine' }, status: 'completed', text: '别人的' }
  expect(await $.agent.report(report as never)).toEqual({ text: '原样' })
  await $.agent.report({ ...report, agentId: 'bg-1', subagentType: 'pass-the-ball:drafter', status: 'failed', text: '{"draft":"半截"}' } as never)
  expect(await lines($)).toEqual(['● 老陈问你  《发版》T1 事项T1  没查到：没查出结果'])
})

// U25 攒到固定时间：没到不弹，留一行灰字，告诉对方大概什么时候看；到点弹一次
test('av_timing_holds_until_the_set_time', async ($, on) => {
  const at = clockText(NOW + 4 * MIN)
  const d = theirs(row('T1', '@我', '未送达'), row('T2', '@我', '未送达', '先看这个'))
  const { clock, log } = world(on, [d], set({ when: [at] }))
  await $.session.start(START)
  await clock.advance(3 * MIN)
  expect(log.notices).toEqual([])
  expect(await lines($)).toEqual([`○ 攒着 2 件，${at} 叫你`])
  expect(d.rows.map(r => [r.state, r.reply])).toEqual([['待处理', `agent：已收到，预计 ${at} 看`], ['待处理', '先看这个']])
  await clock.advance(1.5 * MIN)
  expect(log.notices.length).toBe(1)
  expect(log.notices[0]).toContain('2 件：')
  expect((await lines($)).length).toBe(2)
})

// U25.1 命中例外：不等，马上叫；没命中的照样攒着
test('av_timing_urgent_breaks_through', async ($, on) => {
  const at = clockText(NOW + 4 * MIN)
  const d = theirs(row('T1', '@我', '未送达'), row('T2', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({ when: [at], urgent: '提到闪退的' }, { quietUntil: NOW + 3 * MIN }))
  net.says = { T1: { about: 'mine', urgent: true } }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(log.notices).toEqual(['老陈派给你  《发版》T1 事项T1'])
  expect(await lines($)).toEqual(['● 老陈派给你  《发版》T1 事项T1', `○ 攒着 1 件，${at} 叫你`])
  expect(log.asked[0]).toContain('马上叫我="提到闪退的"')
})

// U25.8 要马上叫的排最前：事多时也不会被挤到看不见的地方
test('av_timing_urgent_is_first_in_line', async ($, on) => {
  const d = theirs(...['T1', 'T2', 'T3', 'T4', 'T5'].map(no => row(no, '@我', '未送达')))
  const { clock, net } = world(on, [d], set({ urgent: '提到闪退的' }))
  net.says = { T5: { about: 'mine', urgent: true } }
  await $.session.start(START)
  await clock.advance(16_000)
  const first = (await lines($)).filter(l => l.startsWith('●'))
  expect([first.length, first[0]]).toEqual([3, '● 老陈派给你  《发版》T5 事项T5'])
})

// U25.2 评论、回复也算：设了例外的，攒着时看一眼急不急
test('av_timing_urgent_comment_breaks_through', async ($, on) => {
  const at = clockText(NOW + 4 * MIN)
  const d: FakeDoc = { ...doc('发版', true, [row('T1', '@小王', '在办'), row('T2', '@小王', '在办')]) }
  // 我是主人时账号认得出来，存储键跟着变。
  const { clock, log, net } = world(on, [d], { 'settings:acc': set({ when: [at], urgent: '提到闪退的' })['settings:guest'] })
  net.urgentText = '闪退'
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '小王', '又闪退了')
  comment(d, 'T2', '小王', '文案定了吗')
  await clock.advance(26_000)
  expect(log.notices).toEqual(['小王评论  《发版》T1：又闪退了'])
  expect((await lines($)).at(-1)).toBe(`○ 攒着 1 件，${at} 叫你`)
  // 看过的不反复看。
  expect(log.asked.length).toBe(1)
})

// U25.3 设了例外但没看成：不知道急不急，宁可马上叫
test('av_timing_failed_look_with_urgent_rule_tells_now', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({ when: [clockText(NOW + 4 * MIN)], urgent: '提到闪退的' }))
  net.look = 'down'
  await $.session.start(START)
  await clock.advance(16_000)
  expect(log.notices.length).toBe(1)
})

// U25.4 忙完再说：有窗口在忙就等，停下就叫；一直忙，10 分钟也叫
for (const how of ['this', 'other', 'never'] as const) test(`av_timing_waits_while_busy_${how}`, async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log } = world(on, [d], how === 'other' ? { 'busy:guest': { 'win-2': NOW + 5_000 } } : {})
  await $.session.start(START)
  if (how !== 'other') await $.session.state({ status: 'busy' })
  await clock.advance(20_000)
  expect(log.notices).toEqual([])
  expect(await lines($)).toEqual(['○ 攒着 1 件，忙完叫你'])
  // 已经收到了，让对方知道；很快就叫，不用写预计时间。
  expect(d.rows[0]).toMatchObject({ state: '待处理', reply: '' })
  if (how === 'this') await $.session.state({ status: 'idle' })
  await clock.advance(how === 'never' ? 8 * MIN : 30_000)
  expect(log.notices.length).toBe(how === 'never' ? 0 : 1)
  if (how === 'never') await clock.advance(3 * MIN)
  expect(log.notices.length).toBe(1)
  // 叫过了，再忙起来也不收回去。
  await $.session.state({ status: 'busy' })
  await clock.advance(20_000)
  expect(await lines($)).toEqual(['● 老陈派给你  《发版》T1 事项T1'])
})

// U25.5 点“现在看”：攒着的都放出来，后来的照样攒
test('av_timing_peek_releases_what_is_held', async ($, on) => {
  const at = clockText(NOW + 4 * MIN)
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock } = world(on, [d], set({ when: [at] }))
  await $.session.start(START)
  await clock.advance(16_000)
  await click($, '现在看')
  expect(await lines($)).toEqual(['● 老陈派给你  《发版》T1 事项T1'])
  await clock.advance(MIN)
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(16_000)
  expect((await lines($)).at(-1)).toBe(`○ 攒着 1 件，${at} 叫你`)
})

// U25.6 别打扰：对所有文档生效，到点自动恢复
test('av_timing_quiet_until', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log } = world(on, [d], set({ when: 'now' }))
  await $.session.start(START)
  await clock.advance(3_000)
  const until = clockText(NOW + 2 * MIN)
  expect(JSON.parse((await change($, { quietUntil: until })).result).settings.quietUntil).toContain(until)
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(16_000)
  expect((await lines($)).at(-1)).toContain(`${until} 叫你`)
  const before = log.notices.length
  await clock.advance(2 * MIN)
  expect(log.notices.length).toBe(before + 1)
})

// U25.7 到点时没开着 Claude：下次打开马上叫
test('av_timing_missed_slot_is_told_on_open', async ($, on) => {
  const d = theirs(row('T1', '@我', '待处理'))
  d.rows[0]!.id = 900
  const at = NOW - 60 * MIN
  const seen = { uid: 's1.90000', no: 'T1', topic: '事项T1', state: '待处理', isMine: true, isSentBack: false, isHandedOver: false, reasons: [], at }
  const box = { at, busyUntil: 0, okAt: at, fails: 0, notified: [], docs: { 发版: { slug: '发版', title: '发版', url: 'https://x/发版', isOwner: false, seen: { 's1.90000': seen }, rows: [], threads: [], gone: [], pacts: [], seq: 0, scannedAt: 0 } } }
  const { clock, log } = world(on, [d], { ...set({ when: [clockText(NOW - 30 * MIN)] }), 'box:guest': box })
  await $.session.start(START)
  await clock.advance(16_000)
  expect(log.notices.length).toBe(1)
})

// S6 改设置：看不懂的不猜，说明哪里不对，原来的不动
test('settings_reject_what_they_cannot_read', async ($, on) => {
  const { clock, log } = world(on, [theirs()], set({}))
  await $.session.start(START)
  await clock.advance(6_000)
  for (const bad of [{}, { preset: '盯紧' }, { doc: '发版', preset: '随便' }, { doc: '发版', when: ['25:00'] }, { doc: '发版', when: [] }, { doc: '发版', fact: '直接答' }, { quietUntil: '下午' }]) {
    expect(typeof JSON.parse((await change($, bad)).result).error).toBe('string')
  }
  expect(log.stored['settings:guest']).toBe(undefined)
  const ok = JSON.parse((await change($, { doc: '发版', preset: '少打扰', urgent: '线上的' })).result)
  expect(ok.settings.docs).toEqual([{ doc: '发版', title: '发版', is: '提醒：攒到 11:00、17:00；问进度和资料：直接答；问方案：先过目；马上叫我：线上的' }])
})

// 问“有什么要我办的”时，攒着的也列出来
test('my_turn_lists_what_is_still_held', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const at = clockText(NOW + 4 * MIN)
  const { clock } = world(on, [d], set({ when: [at] }))
  await $.session.start(START)
  await clock.advance(16_000)
  const { result } = (await $.tool.call({ tool: 'mcp__pass-the-ball__my_turn' } as never)) as unknown as { result: string }
  expect(JSON.parse(result).items.map((i: { waitingUntil?: string; row: { no: string } }) => [i.row.no, i.waitingUntil])).toEqual([['T1', at]])
})

const said = (body: string): FakeDoc => ({ ...theirs(row('T1', '@我', '未送达')), body })
// U23.3 截半句会把意思弄反，问题那一行也不是答案：都不直接发
for (const [name, body, quote] of [
  ['half_a_sentence', '我们不能按时上线', '能按时上线'],
  ['cut_before_the_condition', '能按时上线，前提是周三前提测', '能按时上线'],
  ['part_of_the_question_row', BODY, 'T1 | 事项T1'],
  ['the_whole_question_row', BODY, 'T1 | 事项T1 | @我 | 未送达 | | 12-23 09:00'],
  ['somebody_elses_words', '“提测包是 118。”这话不对。', '提测包是 118'],
  ['second_sentence_somebody_said', '“先看情况。提测包是 118。”这话不对。', '提测包是 118'],
  ['asked_with_its_question_mark', 'iOS 能按时上线？不能。', 'iOS 能按时上线？'],
  ['itself_a_question', 'iOS 能按时上线？不能。', 'iOS 能按时上线'],
] as const) test(`av_answer_not_sent_when_quote_is_${name}`, async ($, on) => {
  const d = said(body)
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: { about: 'fact', quote } }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待处理', reply: '' })
})
const table = (...cells: string[]) => `<table id='.600'><row id='.601'>${cells.map((c, i) => `<cell id='.61${i}'><paragraph id='.62${i}'><text id='.63${i}'>${c}</text></paragraph></cell>`).join('')}</row></table>`
for (const [name, cells, quote] of [
  ['one_cell_of_a_row', ['iOS 能按时上线', '否'], 'iOS 能按时上线'],
  ['part_of_an_english_row', ['Android', 'Not done. Ships on Tuesday', 'Lee'], 'Ships on Tuesday | Lee'],
  ['an_english_sentence_in_a_cell', ['Android', 'Not done. Ships on Tuesday. ', 'Lee'], 'Ships on Tuesday.'],
  ['one_sentence_in_a_cell', ['安卓', '没做完。下周二上线。', '小李'], '下周二上线。'],
] as [string, string[], string][]) test(`av_answer_not_sent_when_quote_is_${name}`, async ($, on) => {
  const d = { ...said('无'), xml: table(...cells) }
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: { about: 'fact', quote } }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]).toMatchObject({ state: '待处理', reply: '' })
})
// 正常的原话不能误拒
for (const [name, body, quote, topic = '事项T1', xml = ''] of [
  ['one_of_several', '先说背景。提测包是 2.0.0 (118)。明天出', '提测包是 2.0.0 (118)'],
  ['repeats_the_question', 'iOS 进度：已提测 2.0.0', 'iOS 进度：已提测 2.0.0', 'iOS 进度'],
  ['english', 'The build is 118. Next one on Friday.', 'The build is 118'],
  ['table_with_two_sentences_in_a_cell', '无', '安卓 | 没做完。下周二上线。 | 小李', '安卓呢', table('安卓', '没做完。下周二上线。', '小李')],
  ['table_row_ending_with_a_period', '无', '安卓 | 下周二上线。', '安卓呢', table('安卓', '下周二上线。')],
  ['with_somebody_elses_words', '先说背景。老陈说“先别发。”提测包是 118。', '老陈说“先别发。”提测包是 118。'],
  ['in_brackets', '（提测包是 118。）其他待定', '提测包是 118。'],
  ['ends_with_a_comma', '提测包是 118，', '提测包是 118'],
  ['whole_table_row', '无', '提测包 | 118', '提测包多少', table('提测包', '118')],
] as [string, string, string, string?, string?][]) test(`answer_sentence_${name}`, async ($, on) => {
  const d = { ...said(body), xml }
  d.rows[0]!.topic = topic
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: { about: 'fact', quote } }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(d.rows[0]!.reply).toBe(`agent：${quote}`)
})

// U24.4 写文档拖到超时之后才成：也要让我知道替我答过
test('av_answer_written_late_is_still_told', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  let go = () => {}
  net.beforeWrite = () => { net.beforeWrite = undefined; net.slowWrite = new Promise<void>(r => { go = r }) }
  await $.session.start(START)
  await clock.advance(32_000)
  net.slowWrite = undefined
  go()
  await clock.advance(40_000)
  expect(d.rows[0]!.reply).toBe(`agent：${BODY}`)
  expect(await lines($)).toEqual([`○ 代答了  《发版》T1：${BODY}`])
})

test('av_answer_written_but_reply_lost_is_still_told', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  net.isAnswerLost = true
  await $.session.start(START)
  await clock.advance(40_000)
  expect(d.rows[0]!.reply).toBe(`agent：${BODY}`)
  expect(await lines($)).toEqual([`○ 代答了  《发版》T1：${BODY}`])
})
test('av_answer_interrupted_while_writing_is_still_told', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  net.isAnswerLost = true
  // 写成之后网就断了，重读也读不到。
  net.beforeWrite = () => { net.beforeWrite = undefined; net.slowWrite = Promise.resolve().then(() => { net.isDown = true }) }
  await $.session.start(START)
  await clock.advance(16_000)
  net.isDown = false
  net.slowWrite = undefined
  await clock.advance(40_000)
  expect(d.rows[0]!.reply).toBe(`agent：${BODY}`)
  expect(await lines($)).toEqual([`○ 代答了  《发版》T1：${BODY}`])
})
// 对方先点了“可以”，我还没看屏幕：代答过这件事仍然要让我看到，直到我点“知道了”
for (const isLost of [false, true]) test(`av_answer_accepted_before_i_looked_${isLost ? 'and_reply_lost' : 'is_still_told'}`, async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  net.isAnswerLost = isLost
  if (isLost) net.onAnswerLost = () => edit(d, 'T1', { state: '已完成' })
  await $.session.start(START)
  await clock.advance(16_000)
  if (!isLost) edit(d, 'T1', { state: '已完成' })
  await clock.advance(40_000)
  expect(await lines($)).toEqual([`○ 代答了  《发版》T1：${BODY}`])
  await click($, '知道了')
  expect(await lines($)).toEqual([])
})
// 另一个窗口正在写代答：这个窗口不抢着弹“派给你”
test('av_answer_being_written_elsewhere_is_not_announced', async ($, on) => {
  const d = theirs({ ...row('T1', '@我', '未送达'), id: 900 } as never)
  const at = NOW - 5_000
  const seen = { uid: 's1.90000', no: 'T1', topic: '事项T1', state: '未送达', isMine: true, isSentBack: false, isHandedOver: false, reasons: [], at }
  const box = { at: 0, busyUntil: 0, okAt: 0, fails: 0, notified: [], docs: { 发版: { slug: '发版', title: '发版', url: 'https://x/发版', isOwner: false, seen: { 's1.90000': seen }, rows: [], threads: [], gone: [], pacts: [], seq: 0, scannedAt: 0 } } }
  const { clock, log } = world(on, [d], { ...AUTO, 'box:guest': box, 'looks:guest': [{ key: `发版/s1.90000/${at}`, uid: '发版/s1.90000', slug: '发版', label: '', at: NOW, result: 'looking', fate: 'auto', topic: '事项T1', rule: '' }] })
  await $.session.start(START)
  await clock.advance(16_000)
  expect([log.notices, d.rows[0]!.state]).toEqual([[], '未送达'])
})
test('answer_not_marked_when_someone_wrote_first', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], AUTO)
  net.says = { T1: FACT }
  net.beforeWrite = () => { net.beforeWrite = undefined; edit(d, 'T1', { reply: '我自己写的' }) }
  await $.session.start(START)
  await clock.advance(16_000)
  expect((log.stored['looks:guest'] as { fate?: string }[]).map(l => l.fate)).toEqual([undefined])
})

// 草稿是照旧的事项拟的：事项改了就不再显示，点了也不发
test('av_draft_dropped_when_the_item_changes', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({}))
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  edit(d, 'T1', { topic: '安卓能周五前上线吗' })
  await click($, '发')
  expect([d.rows[0]!.reply, log.toasts.length]).toEqual(['', 1])
  await clock.advance(16_000)
  expect((await lines($)).join()).not.toContain('包是 118')
  expect(await texts($, 'Button')).not.toContain('发')
})
test('av_draft_not_sent_over_a_picture', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({}))
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  const replyXml = "<image id='.5' src='x'/>"
  edit(d, 'T1', { replyXml })
  await click($, '发')
  expect([d.rows[0]!.reply, d.rows[0]!.replyXml, log.toasts.length]).toEqual(['', replyXml, 1])
})
test('av_draft_not_sent_over_words_added_after_the_plugin', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达', 'agent：已收到，预计 17:00 看'))
  const { clock, log, net } = world(on, [d], set({}))
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  const reply = 'agent：已收到，预计 17:00 看。老陈：不用答了，已经问到'
  edit(d, 'T1', { reply })
  await click($, '发')
  expect([d.rows[0]!.reply, log.toasts.length]).toEqual([reply, 1])
  // 查过一轮之后，补的话要显示出来，换不换由我看过再定
  await clock.advance(16_000)
  expect((await lines($)).join()).toContain('不用答了，已经问到')
})
test('draft_shows_what_it_would_replace', async ($, on) => {
  const { clock, net } = world(on, [theirs(row('T1', '@我', '未送达', '版本是 2.0.1'))], set({}))
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  expect((await lines($)).join()).toContain('回复格里现在是：版本是 2.0.1')
})
// 图片和字在同一格也不盖；一开始就有图片的，不给点了没用的“发”
test('av_draft_not_sent_over_a_picture_beside_words', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达', '小李：在看'))
  const { clock, net } = world(on, [d], set({}))
  net.says = { T1: FACT }
  await $.session.start(START)
  await clock.advance(16_000)
  const replyXml = "<text id='.4'>小李：在看</text><image id='.5' src='x'/>"
  edit(d, 'T1', { replyXml })
  await click($, '发')
  expect(d.rows[0]!.replyXml).toBe(replyXml)
  await clock.advance(16_000)
  expect(await texts($, 'Button')).not.toContain('发')
})
test('answer_corrected_later_restarts_the_streak', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], AUTO)
  const draft = { about: 'fact', draft: '包是 118' }
  net.says = { T1: FACT, T2: draft, T3: draft, T4: draft }
  await $.session.start(START)
  await clock.advance(16_000)
  for (const no of ['T2', 'T3', 'T4']) {
    d.rows.push(row(no, '@我', '未送达'))
    d.rev += 1
    await clock.advance(16_000)
    await click($, '发')
  }
  edit(d, 'T1', { state: '未送达', reply: '找本人' })
  await clock.advance(16_000)
  expect((await lines($)).join()).not.toContain('直接替你答')
})
// 刚说代答得不对，不能马上又问“以后直接答？”
test('answer_corrected_does_not_offer_auto_again', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, net } = world(on, [d], set({}))
  net.says = { T1: FACT, T2: FACT, T3: FACT, T4: FACT }
  await $.session.start(START)
  for (const no of ['T1', 'T2', 'T3']) {
    if (no !== 'T1') d.rows.push(row(no, '@我', '未送达'))
    d.rev += 1
    await clock.advance(16_000)
    await click($, '发')
  }
  await click($, '以后直接答')
  d.rows.push(row('T4', '@我', '未送达'))
  d.rev += 1
  await clock.advance(16_000)
  expect(d.rows[3]!.reply).toContain('agent：')
  edit(d, 'T4', { state: '未送达', reply: '找本人' })
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['● 老陈要你本人看  《发版》T4 事项T4'])
})

const LATER = clockText(NOW + 30 * MIN)
// U25.9 “马上叫我”不能因为话长、后加、看到一半、没答上而漏
test('av_timing_urgent_word_far_into_a_long_comment', async ($, on) => {
  const d = doc('发版', true, [row('T1', '@小王', '在办')])
  const { clock, log, net } = world(on, [d], { 'settings:acc': set({ when: [LATER], urgent: '闪退' })['settings:guest'] })
  net.urgentText = '闪退'
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '小王', `${'早上好，'.repeat(20)}线上大面积闪退`)
  await clock.advance(26_000)
  expect(log.notices.length).toBe(1)
})
test('av_timing_urgent_rule_added_while_waiting', async ($, on) => {
  const d = theirs({ ...row('T1', '@我', '未送达'), topic: '线上闪退' })
  const { clock, log, net } = world(on, [d], set({ when: [LATER] }))
  await $.session.start(START)
  await clock.advance(16_000)
  expect(log.notices).toEqual([])
  net.urgentText = '闪退'
  await change($, { doc: '发版', urgent: '线上闪退' })
  await clock.advance(30_000)
  expect([log.notices.length, log.asked.length]).toEqual([1, 2])
})
test('av_timing_urgent_unanswered_counts_as_urgent', async ($, on) => {
  const { clock, log, net } = world(on, [theirs(row('T1', '@我', '未送达'))], set({ when: [LATER], urgent: '闪退' }))
  net.says = { T1: { id: '99' } }
  await $.session.start(START)
  await clock.advance(16_000)
  expect(log.notices.length).toBe(1)
})
test('av_timing_urgent_look_cut_short_is_done_again', async ($, on) => {
  const at = NOW - 5000
  const seen = { uid: 's1.90000', no: 'T1', topic: '事项T1', state: '未送达', isMine: true, isSentBack: false, isHandedOver: false, reasons: [], at }
  const d = theirs({ ...row('T1', '@我', '未送达'), id: 900 } as never)
  const box = { at: 0, busyUntil: 0, okAt: 0, fails: 0, notified: [], docs: { 发版: { slug: '发版', title: '发版', url: 'https://x/发版', isOwner: false, seen: { 's1.90000': seen }, rows: [], threads: [], gone: [], pacts: [], seq: 0, scannedAt: 0 } } }
  const { clock, log, net } = world(on, [d], { ...set({ when: [LATER], urgent: '闪退' }), 'box:guest': box, 'looks:guest': [{ key: `发版/s1.90000/${at}`, uid: '发版/s1.90000', slug: '发版', label: '', at, result: 'looking', rule: '闪退' }] })
  net.urgentText = '事项T1'
  await $.session.start(START)
  await clock.advance(2 * MIN)
  expect([log.notices.length, log.asked.length]).toEqual([1, 1])
})
test('av_timing_pact_waits_too', async ($, on) => {
  const at = clockText(NOW + 2 * MIN)
  const d: FakeDoc = { ...theirs(), pacts: [{ who: '@我', duty: 'iOS', needs: '版本', confirm: '未确认' }] }
  const { clock, log } = world(on, [d], set({ when: [at] }))
  await $.session.start(START)
  await clock.advance(16_000)
  expect([log.notices.length, await lines($)]).toEqual([0, [`○ 攒着 1 件，${at} 叫你`]])
  await clock.advance(2 * MIN)
  expect(log.notices.length).toBe(1)
})
test('av_withdrawn_before_i_was_told_stays_quiet', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log } = world(on, [d], set({ when: [clockText(NOW + 2 * MIN)] }))
  await $.session.start(START)
  await clock.advance(16_000)
  edit(d, 'T1', { state: '已撤回' })
  await clock.advance(3 * MIN)
  expect([log.notices, await lines($)]).toEqual([[], []])
})
test('av_withdrawn_after_i_asked_is_told', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log } = world(on, [d], set({ when: [clockText(NOW + 2 * MIN)] }))
  await $.session.start(START)
  await clock.advance(16_000)
  await $.tool.call({ tool: 'mcp__pass-the-ball__my_turn' } as never)
  edit(d, 'T1', { state: '已撤回' })
  await clock.advance(3 * MIN)
  expect(log.notices.length).toBe(1)
})
test('av_withdrawn_after_sent_again_is_told', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log } = world(on, [d], set({ when: [clockText(NOW + MIN), clockText(NOW + 5 * MIN)] }))
  await $.session.start(START)
  await clock.advance(2 * MIN)
  expect(log.notices.length).toBe(1)
  edit(d, 'T1', { state: '未送达' })
  await clock.advance(30_000)
  edit(d, 'T1', { state: '已撤回' })
  await clock.advance(5 * MIN)
  expect(log.notices.length).toBe(2)
})
test('answers_again_once_looks_can_be_saved', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], AUTO)
  net.says = { T1: { about: 'mine' }, T2: FACT }
  net.onStore = key => { if (key.startsWith('looks')) throw new Error('disk full') }
  await $.session.start(START)
  await clock.advance(50_000)
  net.onStore = undefined
  await clock.advance(16_000)
  d.rows.push(row('T2', '@我', '未送达'))
  d.rev += 1
  await clock.advance(16_000)
  expect([log.notices.length, d.rows[1]!.reply]).toEqual([1, `agent：${BODY}`])
})
test('av_timing_urgent_still_told_when_looks_cannot_be_saved', async ($, on) => {
  const { clock, log, net } = world(on, [theirs(row('T1', '@我', '未送达'))], set({ when: [clockText(NOW + 30 * MIN)], urgent: '闪退' }))
  net.onStore = key => { if (key.startsWith('looks')) throw new Error('disk full') }
  await $.session.start(START)
  await clock.advance(50_000)
  expect(log.notices.length).toBe(1)
})
test('av_new_item_told_when_looks_cannot_be_saved', async ($, on) => {
  const d = theirs(row('T1', '@我', '未送达'))
  const { clock, log, net } = world(on, [d], set({}))
  net.onStore = key => { if (key.startsWith('looks')) throw new Error('disk full') }
  await $.session.start(START)
  await clock.advance(50_000)
  expect([log.notices.length, await lines($)]).toEqual([1, ['● 老陈派给你  《发版》T1 事项T1']])
})

test('settings_refuse_what_cannot_work', async ($, on) => {
  const { clock, log } = world(on, [theirs(), ...Array.from({ length: 30 }, (_, i) => doc(`别的${i}`, false, []))], set({}))
  await $.session.start(START)
  await clock.advance(6_000)
  expect((await change($, { doc: '不存在', preset: '盯紧' })).result).toContain('没有这份文档')
  expect((await change($, { doc: 'uuid-发版', quietUntil: '' })).result).not.toContain('没有这份文档')
  expect((await change($, { preset: '盯紧' })).result).toContain('要写明改哪份文档')
  expect(Object.keys((log.stored['settings:guest'] as { docs: object }).docs)).toEqual(['发版'])
})
test('quiet_until_next_year', () => {
  const now = new Date(2026, 11, 23, 10).getTime()
  const quiet = (quietUntil: string) => { const s = changeSettings(NO_SETTINGS, { quietUntil }, now); return typeof s === 'string' ? s : s.quietUntil }
  expect(quiet('01-04 09:00')).toBe(new Date(2027, 0, 4, 9).getTime())
  expect(quiet('12-24 09:00')).toBe(new Date(2026, 11, 24, 9).getTime())
  expect(quiet('12-01 09:00')).toContain('30 天以内')
})
test('pact_confirmed_again_does_not_ask_how_to_call', async ($, on) => {
  const d: FakeDoc = { ...theirs(), pacts: [{ who: '@我', duty: 'iOS', needs: '版本', confirm: '未确认' }] }
  const { clock } = world(on, [d], set({ fact: 'auto' }))
  await $.session.start(START)
  await clock.advance(16_000)
  await click($, '可以')
  expect(await lines($)).toEqual([])
})
