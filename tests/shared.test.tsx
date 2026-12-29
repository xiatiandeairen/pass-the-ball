// 同事在我的文档里给我加任务，约定写成双向的
import { expect, test, type Engine } from 'claude-code/testing'

import { clockText } from '../hooks/docs'
import { band, click, comment, doc, edit, type FakeDoc, type FakeRow, kindsOf, lines, NOW, START, world } from './fake'

const row = (no: string, by: string, who: string, state: string, reply = ''): FakeRow => ({ no, topic: `事项${no}`, by, who, state, reply })
const pact = (who: string, confirm = '已确认', duty = '测试') => ({ who, duty, needs: '版本', confirm })
/** 我的文档，约定都确认过。 */
const mine = (...rows: FakeRow[]): FakeDoc => ({ ...doc('协作', true, rows), pacts: [pact('@我', '已确认', 'iOS'), pact('@小李')] })
/** 老陈的文档。 */
const theirs = (...rows: FakeRow[]): FakeDoc => ({ ...mine(...rows), isMine: false })

// U32 同事在我的文档里派给我：写明是谁派的，状态变待处理
test('av_shared_task_from_colleague_reaches_me', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '未送达'))
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  expect(await lines($)).toEqual(['要办 · 小李 · 协作 T1：事项T1'])
  expect(d.rows[0]!.state).toBe('待处理')
  expect(log.notices.length).toBe(1)
})

// U33 办完了找派的人确认，文档主人不被打扰
test('av_shared_answer_goes_to_the_one_who_asked', async ($, on) => {
  const d = theirs(row('T1', '@我', '@老陈', '在办'), row('T2', '@小李', '@老陈', '待确认', '好了'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual([])
  edit(d, 'T1', { state: '待确认', reply: '修好了' })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['要确认 · 老陈 · 协作 T1：回复：修好了 / 事项：事项T1'])
  await click($, '可以')
  expect(d.rows[0]!.state).toBe('已完成')
})
test('av_shared_answer_is_quiet_for_doc_owner', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '待确认', '修好了'), row('T2', '@小李', '@小王', '待确认', '好了'), row('T3', '@小李', '@小王', '待补充', 'agent：缺版本'))
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(await lines($)).toEqual([])
  expect(log.notices).toEqual([])
})

// U34 派的人说不行，原因只认派的人写的；撤回和删行都告诉我
test('av_shared_sent_back_carries_the_reason_of_the_one_who_asked', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '待确认', '修好了'))
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '小李', 'iPad 上还是白屏')
  edit(d, 'T1', { state: '待处理' })
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['要办 · 小李 · 协作 T1：不行：iPad 上还是白屏 / 事项：事项T1'])
  expect(log.notices.length).toBe(1)
})
test('av_shared_withdrawn_in_my_own_doc_is_told', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '在办'), row('T2', '@小李', '@我', '在办'), row('T3', '@我', '@我', '在办'), row('T4', '', '@我', '在办'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  for (const no of ['T1', 'T3', 'T4']) edit(d, no, { state: '已撤回' })
  d.rows = d.rows.filter(r => r.no !== 'T2')
  d.rev += 1
  await clock.advance(50_000)
  // 自己派给自己的、没写谁派的，都是我自己撤的，不用说。
  expect((await lines($)).sort()).toEqual(['撤回 · 小李 · 协作 T1 事项T1：撤回了', '撤回 · 小李 · 协作 T2 事项T2：不用办了'])
})

// U35 缺信息退回给派的人，不打扰我；她那边看到缺什么
test('av_shared_lack_goes_back_to_the_one_who_asked', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '未送达'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  await $.session.start(START)
  await clock.advance(26_000)
  expect([d.rows[0]!.state, d.rows[0]!.reply]).toEqual(['待补充', 'agent：缺版本'])
  expect(await lines($)).toEqual([])
  expect(log.notices).toEqual([])
  edit(d, 'T1', { state: '未送达', reply: '版本 1.38' })
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['要办 · 小李 · 协作 T1：事项T1 / 回复格里写着：版本 1.38'])
})
test('av_shared_lack_reaches_the_one_who_asked', async ($, on) => {
  const d = theirs(row('T1', '@我', '@老陈', '待补充', 'agent：缺版本'), row('T2', '@小李', '@老陈', '待补充', 'agent：缺版本'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['要补充 · 老陈 · 协作 T1：缺版本 / 事项：事项T1'])
  await click($, '照样发')
  expect(d.rows[0]!.state).toBe('未送达')
})

// U36 没写谁派的，照样提醒我；手打的名字也认得出是谁，但找不到人，结果还是给文档主人
test('av_shared_without_asker_still_reminds_me', async ($, on) => {
  const d = mine(row('T1', '', '@我', '未送达'), row('T2', '小李', '@我', '未送达'), row('T3', '小李', '@小王', '待确认', '好了'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'], T2: ['版本'] }
  await $.session.start(START)
  await clock.advance(26_000)
  expect((await lines($)).sort()).toEqual(['要办 · 小李 · 协作 T2：事项T2（谁派的没有 @，对方收不到回复）', '要确认 · 小王 · 协作 T3：回复：好了 / 事项：事项T3', '要办 · 有人 · 协作 T1：事项T1（没写谁派的）'].sort())
  // 退回去也没人补，直接给我。
  expect(log.checked).toEqual([])
})

// 派的人和办的人都收得到这一行的评论，不相干的文档主人收不到
test('av_shared_comment_reaches_the_one_who_asked', async ($, on) => {
  const d = theirs(row('T1', '@我', '@老陈', '在办'), row('T2', '@小李', '@老陈', '在办'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '老陈', '哪个机型')
  comment(d, 'T2', '老陈', '哪个系统')
  await clock.advance(12_000)
  expect(await lines($)).toEqual(['评论 · 老陈 · 协作 T1：哪个机型'])
})
test('av_shared_comment_between_others_is_quiet_for_doc_owner', async ($, on) => {
  const d = mine(row('T1', '@小李', '@小王', '在办'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  comment(d, 'T1', '小王', '哪个机型')
  await clock.advance(12_000)
  expect(await lines($)).toEqual([])
})

// 我在那张约定上评论过，就算看过了；对方再改才重新提醒
test('av_pact_news_gone_after_i_comment', async ($, on) => {
  const d = mine()
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  d.pacts!.push(pact('@小赵', '已确认', '设计'))
  d.rev += 1
  await clock.advance(56_000)
  expect((await lines($)).length).toBe(1)
  comment(d, '@小赵', '我', '给我 UI 稿', true)
  await clock.advance(26_000)
  expect(await lines($)).toEqual([])
})

// U37 别人写了或改了自己的约定：告诉文档主人一次；只点头的、还没确认的不说
test('av_pact_news_tells_doc_owner_once', async ($, on) => {
  const d = mine()
  d.pacts!.push(pact('@小王', '未确认'))
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  // 装好时已经在那的，不翻旧账。
  expect(await lines($)).toEqual([])
  d.pacts![2]!.confirm = '已确认'
  d.pacts!.push(pact('@小赵', '已确认', '设计'), pact('@小钱', '未确认', '安卓'))
  d.rev += 1
  await clock.advance(56_000)
  expect(await lines($)).toEqual(['约定 · 小赵 · 协作：负责：设计 / 不负责：需求（找产品） / 什么事来找： / · 修 bug：带上版本'])
  expect(log.notices.length).toBe(1)
  await click($, '有意见')
  expect(log.filled).toBe('对小赵在《协作》的约定有意见：')
  await click($, '知道了')
  expect(await lines($)).toEqual([])
  d.pacts![1]!.needs = '版本和日志'
  d.rev += 1
  await clock.advance(56_000)
  expect(await lines($)).toEqual(['约定 · 小李 · 协作：负责：测试 / 不负责：需求（找产品） / 什么事来找： / · 修 bug：带上版本和日志'])
})
// U37.1 在网页里一个字一个字改的，停下来才说一次
test('av_pact_news_waits_until_typing_stops', async ($, on) => {
  const d = mine(row('T1', '@小李', '@小王', '在办'))
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  for (const needs of ['版', '版本号', '版本号和日', '版本号和日志']) {
    d.pacts![1]!.needs = needs
    d.rev += 1
    await clock.advance(10_000)
  }
  expect(log.notices).toEqual([])
  await clock.advance(50_000)
  expect(log.notices.length).toBe(1)
})
test('av_pact_news_is_only_for_doc_owner', async ($, on) => {
  const d = theirs()
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  d.pacts!.push(pact('@小赵', '已确认', '设计'))
  d.rev += 1
  await clock.advance(56_000)
  expect(await lines($)).toEqual([])
})
// 等我确认时，整张卡都给我看；事情表里改了一格也要重新看过
test('av_pact_shows_the_whole_card', async ($, on) => {
  const d = { ...theirs(), pacts: [pact('@我', '未确认')] }
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['约定 · 老陈 · 协作：等小林确认： / 负责：测试 / 不负责：需求（找产品） / 什么事来找： / · 修 bug：带上版本'])
  d.pacts[0]!.needs = '什么都不用带'
  d.rev += 1
  await click($, '可以')
  expect(d.pacts[0]!.confirm).toBe('未确认')
})

// U38 约定行上的评论：本人和文档主人都收到，一件没办完的事都没有时也一样；别人的约定不找我
for (const isMine of [true, false]) test(`av_pact_comment_reaches_${isMine ? 'doc_owner' : 'the_person'}`, async ($, on) => {
  const d = isMine ? mine() : theirs()
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  comment(d, isMine ? '@小李' : '@我', isMine ? '小李' : '老陈', '日志拿不到')
  await clock.advance(26_000)
  expect(await lines($)).toEqual([isMine ? '评论 · 小李 · 协作 小李的约定：日志拿不到' : '评论 · 老陈 · 协作 小林的约定：日志拿不到'])
  expect(log.notices.length).toBe(1)
})
test('av_pact_comment_on_others_is_quiet_for_me', async ($, on) => {
  const d = theirs()
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  comment(d, '@小李', '老陈', '日志呢')
  await clock.advance(26_000)
  expect(await lines($)).toEqual([])
})
// 说明书一直开着：同事在正文上问、提建议，事都办完了也要告诉文档主人
test('av_pact_doc_keeps_listening_after_everything_is_done', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '已完成', '好了'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  comment(d, '', '小李', '第二步没看懂')
  await clock.advance(26_000)
  expect(await lines($)).toEqual(['评论 · 小李 · 协作：第二步没看懂'])
})

// U37.2 在网页里手动写：先是“未确认”，填完再选“已确认”。改主人起草的那行再确认也一样
test('av_pact_news_told_when_filled_in_before_confirming', async ($, on) => {
  const d = mine(row('T1', '@小李', '@小王', '在办'))
  d.pacts!.push(pact('@小王', '未确认'), pact('@小赵', '未确认', ''))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  d.pacts![2]!.needs = '日志'
  d.pacts![3]!.duty = '设计'
  d.rev += 1
  await clock.advance(20_000)
  d.pacts![2]!.confirm = d.pacts![3]!.confirm = '已确认'
  d.rev += 1
  await clock.advance(50_000)
  expect((await lines($)).map(l => l.slice(0, 7)).sort()).toEqual(['约定 · 小王', '约定 · 小赵'])
})
// U37.3 约定没变就不说：剪切粘贴换了行、有一轮读不到、“谁”删掉重打
test('av_pact_news_not_claimed_when_nothing_changed', async ($, on) => {
  const d = mine(row('T1', '@小李', '@小王', '在办'))
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  const steps: (() => void)[] = [
    () => { d.pacts![1]!.id = undefined },
    () => { d.pacts![1]!.who = '' },
    () => { d.pacts![1]!.who = '@小李' },
    () => { Object.assign(d, { kept: d.pacts, pacts: undefined }) },
    () => { d.pacts = (d as unknown as { kept: FakeDoc['pacts'] }).kept },
  ]
  for (const step of steps) {
    step()
    d.rev += 1
    await clock.advance(12_000)
  }
  await clock.advance(40_000)
  expect(log.notices).toEqual([])
})
// U38.1 我对别人的约定提过意见，对方在那串里回了，我要收得到
test('av_pact_comment_reply_reaches_the_one_who_raised_it', async ($, on) => {
  const d = theirs()
  comment(d, '@老陈', '我', '日志拿不到', true)
  d.pacts!.unshift(pact('@老陈'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  d.comments.push({ id: 'c2', root: 'c1', name: '老陈', isSelf: false, body: '给时间点也行', seq: 2 })
  await clock.advance(26_000)
  expect(await lines($)).toEqual(['评论 · 老陈 · 协作 老陈的约定：给时间点也行'])
})
// U36.1 谁派的是手打的名字：撤回和不行的原因照样告诉我，办完不让我自己确认自己
test('av_shared_typed_asker_is_treated_as_somebody_else', async ($, on) => {
  const d = mine(row('T1', '小李', '@我', '在办'), row('T2', '小李', '@我', '待确认', '好了'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['在办 · 小李 · 协作 T1：事项T1'])
  comment(d, 'T2', '小李', 'iPad 还是白屏')
  edit(d, 'T2', { state: '待处理' })
  edit(d, 'T1', { state: '已撤回' })
  await clock.advance(16_000)
  expect((await lines($)).sort()).toEqual(['撤回 · 小李 · 协作 T1 事项T1：撤回了', '要办 · 小李 · 协作 T2：不行：iPad 还是白屏 / 事项：事项T2'])
})
// 两个同事同时加，撞了编号：两件都要到
test('av_shared_two_colleagues_with_the_same_number_both_arrive', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '未送达'), { ...row('T1', '@小王', '@我', '未送达'), topic: '另一件' })
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  // 分不清哪件先来，另外告诉文档主人一声。
  expect((await lines($)).filter(l => !l.startsWith('出错')).sort()).toEqual(['要办 · 小李 · 协作 T1：事项T1', '要办 · 小王 · 协作 T1：另一件'])
  expect((await lines($)).filter(l => l.startsWith('出错')).length).toBe(1)
  expect(d.rows.map(r => r.state)).toEqual(['待处理', '待处理'])
})
// 第一次看到这份文档：办完的事上留着的旧评论不翻出来，没办完的照样说
test('av_shared_old_comments_on_finished_items_stay_quiet', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '已完成', '好了'), row('T2', '@小李', '@我', '在办'))
  comment(d, 'T1', '小李', '谢谢')
  comment(d, 'T2', '小李', '快了吗')
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(26_000)
  expect((await lines($)).sort()).toEqual(['在办 · 小李 · 协作 T2：事项T2', '评论 · 小李 · 协作 T2：快了吗'].sort())
})

const add = async ($: Engine, input: Record<string, unknown>) => ((await $.tool.call({ tool: 'mcp__pass-the-ball__add_task', ...input } as never)) as unknown as { result: string }).result
const ADD_DIALOG = { text: '加到老陈的《协作》，派给老陈？\n\n事项：登录白屏，1.38.1', options: ['加上', '改一下'] }

// U45、U53 先弹确认框给我看全文，我点了“加上”才写；写在没完成的后面，编号接着最大的排；提醒行上不出现
test('av_add_task_written_only_after_i_press', async ($, on) => {
  const d = theirs({ ...row('T1', '', '', ''), topic: '', time: ' ' }, row('T4', '@小李', '@老陈', '在办'), row('T2', '@小李', '@老陈', '已完成'))
  const { clock, log, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  net.onDialog = async () => { expect([log.writes, d.rows.length, await lines($)]).toEqual([0, 3, []]) }
  expect(await add($, { doc: '协作', topic: ' 登录白屏，1.38.1\n' })).toContain('加上了')
  expect(log.dialogs).toEqual([ADD_DIALOG])
  expect(d.rows[2]).toMatchObject({ no: 'T5', topic: '登录白屏，1.38.1', by: '@我', who: '@老陈', state: '未送达', reply: '' })
  expect(d.rows[2]!.time).toMatch(/^\d\d-\d\d \d\d:\d\d$/)
  expect([await lines($), d.rows.map(r => r.no)]).toEqual([[], ['T1', 'T4', 'T5', 'T2']])
})
// U45.1 “改一下”、按 Esc、自己打一句话：都不写，并把我的意思告诉 Claude
for (const [name, answer, said] of [['change', '改一下', '改'], ['escape_key', null, '没写'], ['own_words', '先别加，等我确认版本', '等我确认版本']] as const) test(`av_add_task_declined_${name}`, async ($, on) => {
  const d = theirs(row('T1', '@小李', '@老陈', '在办'))
  const { clock, log, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  net.answer = answer
  const told = await add($, { doc: '协作', topic: '登录白屏，1.38.1' })
  expect(told).toContain(said)
  expect(told).not.toContain('加上了')
  expect([await lines($), log.writes, d.rows.length]).toEqual([[], 0, 1])
})
// U45.2 加不了的当场说清楚，不弹确认框
for (const [name, d, topic, why] of [
  ['own_doc_without_who', mine(row('T1', '@我', '@小李', '在办')), '登录白屏', 'who'],
  ['no_asker_column', theirs({ no: 'T1', topic: '旧的', who: '@老陈', state: '在办' }), '登录白屏', '谁派的'],
  ['no_table', { ...theirs(), hasTable: false }, '登录白屏', '事项表'],
  ['too_long', theirs(row('T1', '@小李', '@老陈', '在办')), '长'.repeat(301), '300'],
  ['empty', theirs(row('T1', '@小李', '@老陈', '在办')), '  ', '写明'],
] as const) test(`av_add_task_refused_${name}`, async ($, on) => {
  const { clock, log } = world(on, [d as FakeDoc])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(JSON.parse(await add($, { doc: '协作', topic })).error).toContain(why)
  expect([log.dialogs, log.writes]).toEqual([[], 0])
})
// U45.3 没写成要说原因；写成了却没收到回音，再来一次也不会加成两行
test('av_add_task_failure_is_said_and_never_doubles', async ($, on) => {
  const d = theirs(row('T1', '@小李', '@老陈', '在办'))
  const { clock, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  const task = { doc: '协作', topic: '登录白屏，1.38.1' }
  d.isLocked = true
  expect([JSON.parse(await add($, task)).error, d.rows.length]).toEqual([expect.stringContaining('没有权限'), 1])
  d.isLocked = false
  net.isAnswerLost = true
  expect(await add($, task)).toContain('加上了')
  expect(d.rows.length).toBe(2)
  // 又交了一遍一样的：上一件还没办完，不再加，也不说加上了。
  expect(await add($, task)).toContain('没有另加')
  expect(d.rows.length).toBe(2)
})

// U46 退回满一天还没补：告诉我一次，点“给我看”就回到我手上；没满一天、已经补了的不说
test('av_returned_for_a_day_is_told', async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '待补充', 'agent：缺版本'), row('T2', '@小李', '@小王', '待补充', '缺截图'))
  const { clock, log, net } = world(on, [d])
  let save: (key: string, value: unknown) => unknown = () => undefined
  net.onStore = (_key, _value, put) => { save = put }
  const age = async (hours: number) => {
    const box = JSON.parse(JSON.stringify(log.stored['box:acc']))
    for (const s of Object.values(box.docs['协作'].seen) as { at: number }[]) s.at -= hours * 3_600_000
    await save('box:acc', box)
    await clock.advance(16_000)
  }
  await $.session.start(START)
  await clock.advance(16_000)
  await age(23)
  expect([await lines($), log.notices]).toEqual([[], []])
  await age(1)
  expect(await lines($)).toEqual(['要办 · 小李 · 协作 T1：退回一天了还没补：缺版本 / 事项：事项T1'])
  await clock.advance(16_000)
  expect(log.notices.length).toBe(1)
  await click($, '拿回来办')
  expect(d.rows.map(r => r.state)).toEqual(['待处理', '待补充'])
  expect(await lines($)).toEqual(['要办 · 小李 · 协作 T1：事项T1 / 回复格里写着：缺版本'])
})

// U45.4 一直没回音不能永远卡住：说清楚，再来一次写成了，迟到的那次不会再加一行
test('av_add_task_slow_write_ends_and_never_doubles', async ($, on) => {
  const d = theirs(row('T1', '@小李', '@老陈', '在办'))
  const { clock, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  let land = () => {}
  net.slowWrite = new Promise<void>(done => { land = done })
  const adding = add($, { doc: '协作', topic: '登录白屏，1.38.1' })
  await clock.advance(40_000)
  expect(JSON.parse(await adding).error).toContain('没收到回音')
  net.slowWrite = undefined
  expect(await add($, { doc: '协作', topic: '登录白屏，1.38.1' })).toContain('加上了')
  land()
  await clock.advance(16_000)
  expect(d.rows.length).toBe(2)
})
// U45.8 写完就算点完：查文档很慢（文档多）也不能拖着按钮，引擎只等 10 秒，超了会冒一行英文报错
for (const [name, label] of [['take', '来办'], ['agree', '可以']] as const) test(`av_press_ends_when_written_${name}`, async ($, on) => {
  const d = label === '可以' ? { ...mine(), pacts: [pact('@我', '未确认', 'iOS')] } : mine(row('T1', '@小李', '@我', '待处理'))
  const { clock, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  let release = () => {}
  net.isSlow = new Promise<void>(done => { release = done })
  const ui = await band($)
  let isOver = false
  const pressing = ui.press({ key: (await ui.findAll({ type: 'Button', text: label })).find(b => b.text === label)!.key! }).then(() => { isOver = true })
  await clock.advance(9_000)
  expect(isOver).toBe(true)
  release()
  await pressing
  await ui.unmount()
})
for (const [name, label] of [['peek', '现在看'], ['preset', '盯紧']] as const) test(`av_press_ends_when_written_${name}`, async ($, on) => {
  const d = { ...theirs(row('T1', '@小李', '@我', '未送达')), pacts: [pact('@我', label === '盯紧' ? '未确认' : '已确认', 'iOS')] }
  const { clock, net } = world(on, [d], label === '现在看' ? { 'settings:guest': { docs: { 协作: { when: [clockText(NOW + 240_000)] } } } } : undefined)
  await $.session.start(START)
  await clock.advance(16_000)
  if (label === '盯紧') await click($, '可以')
  await clock.advance(12_000)
  let release = () => {}
  net.isSlow = new Promise<void>(done => { release = done })
  const ui = await band($)
  let isOver = false
  const pressing = ui.press({ key: (await ui.findAll({ type: 'Button', text: label })).find(b => b.text === label)!.key! }).then(() => { isOver = true })
  await clock.advance(9_000)
  expect(isOver).toBe(true)
  release()
  await pressing
  await ui.unmount()
})
// U45.7 一次交两件：各写一行，编号不重
test('av_add_task_two_at_once_get_two_numbers', async ($, on) => {
  const d = theirs(row('T1', '@小李', '@老陈', '在办'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  await Promise.all([add($, { doc: '协作', topic: '甲' }), add($, { doc: '协作', topic: '乙' })])
  expect(d.rows.map(r => r.no).sort()).toEqual(['T1', 'T2', 'T3'])
  expect(d.rows.map(r => r.topic).sort()).toEqual(['事项T1', '乙', '甲'].sort())
})
// 没有空行：接在没完成的后面，编号往后排
test('av_add_task_numbered_after_the_biggest', async ($, on) => {
  const d = theirs(row('T4', '@小李', '@老陈', '在办'), row('T2', '@小李', '@老陈', '已完成'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  await add($, { doc: '协作', topic: '登录白屏' })
  expect(d.rows.map(r => r.no)).toEqual(['T4', 'T5', 'T2'])
})
// U45.5 看不见的字符会让显示的和写进去的不一样；标题下面 @ 的是我自己，就不知道主人是谁；表没读全会排错编号
for (const [name, d, topic, why] of [
  ['escape', theirs(row('T1', '@小李', '@老陈', '在办')), '登录\u001b[2K白屏', '看不见的字符'],
  ['bidi', theirs(row('T1', '@小李', '@老陈', '在办')), '登录\u202e白屏', '看不见的字符'],
  ['hidden_selector', theirs(row('T1', '@小李', '@老陈', '在办')), '登录\u{e0170}白屏', '看不见的字符'],
  ['blank_filler', theirs(row('T1', '@小李', '@老陈', '在办')), '登录\u3164白屏', '看不见的字符'],
  ['owner_is_me', { ...theirs(row('T1', '@小李', '@老陈', '在办')), byline: "<mention id='.18' user='我' name='我' self='true'/>" }, '登录白屏', '认不出文档主人'],
  ['partial_table', { ...theirs(row('T1', '@小李', '@老陈', '在办'), row('T2', '@小李', '@老陈', '在办')), isLong: true, cap: 1 }, '登录白屏', '读不全'],
] as const) test(`av_add_task_refused_${name}`, async ($, on) => {
  const { clock, log } = world(on, [d as FakeDoc])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(JSON.parse(await add($, { doc: '协作', topic })).error).toContain(why)
  expect([log.dialogs, log.writes]).toEqual([[], 0])
})
// U45.6 全都办完了：新的排在已完成的前面
test('av_add_task_goes_before_finished_rows', async ($, on) => {
  const d = theirs(row('T1', '@小李', '@老陈', '已完成'), row('T2', '@小李', '@老陈', '已撤回'))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  await add($, { doc: '协作', topic: '登录白屏，1.38.1' })
  expect(d.rows.map(r => r.no)).toEqual(['T3', 'T1', 'T2'])
})
// U46.1 插件替我退回的：满一天提醒过我，之后撤回也要说；没满一天就撤回的，我从头到尾不知道，不说
for (const [name, hours, told] of [['after_a_day', 24, ['撤回 · 小李 · 协作 T1 事项T1：撤回了']], ['before_a_day', 1, []]] as const) test(`av_returned_then_withdrawn_${name}`, async ($, on) => {
  const d = mine(row('T1', '@小李', '@我', '未送达'), row('T2', '@小李', '@小王', '在办'))
  const { clock, log, net } = world(on, [d])
  net.lacks = { T1: ['版本'] }
  let save: (key: string, value: unknown) => unknown = () => undefined
  net.onStore = (_key, _value, put) => { save = put }
  await $.session.start(START)
  await clock.advance(26_000)
  expect(d.rows[0]).toMatchObject({ state: '待补充', reply: 'agent：缺版本' })
  const box = JSON.parse(JSON.stringify(log.stored['box:acc']))
  for (const s of Object.values(box.docs['协作'].seen) as { at: number }[]) s.at -= hours * 3_600_000
  await save('box:acc', box)
  await clock.advance(16_000)
  expect(await lines($)).toEqual(told.length ? ['要办 · 小李 · 协作 T1：退回一天了还没补：缺版本 / 事项：事项T1'] : [])
  edit(d, 'T1', { state: '已撤回' })
  await clock.advance(16_000)
  expect(await lines($)).toEqual([...told])
})

const promise = async ($: Engine, input: Record<string, unknown>) => ((await $.tool.call({ tool: 'mcp__pass-the-ball__write_pact', clashes: [], ...input } as never)) as unknown as { result: string }).result
const TERMS = { duty: 'iOS 开发', not: '服务端（找后端）', kinds: [{ name: '修 bug', bring: '版本号' }] }
/** 老陈的文档，约定里还没有我。 */
const strangers = (): FakeDoc => ({ ...doc('协作', false, [row('T1', '@小李', '@老陈', '在办')]), pacts: [pact('@老陈')] })

// U39.1、U53 第一次协作：确认框里看全文，点“写上”才写进去，直接是已确认；点“改一下”不变；回音丢了也只写一行
test('av_pact_line_written_only_after_i_press', async ($, on) => {
  const d = strangers()
  const { clock, log, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  net.answer = '改一下'
  expect(await promise($, { doc: '协作', ...TERMS })).not.toContain('写上了')
  expect([await lines($), log.writes, d.pacts!.length]).toEqual([[], 0, 1])
  net.answer = undefined
  net.isAnswerLost = true
  expect(await promise($, { doc: '协作', ...TERMS, said: '做 iOS' })).toContain('写上了')
  expect(log.dialogs[1]).toEqual({ text: '写进老陈的《协作》约定里？\n\n原话：“做 iOS”。下面是照这句话拟的，不对就改。\n\n负责：iOS 开发\n不负责：服务端（找后端）\n什么事来找：\n· 修 bug：带上版本号', options: ['写上', '改一下'] })
  expect(d.pacts!.slice(1).map(p => [p.who, p.duty, p.not, kindsOf(p).map(k => [k.name, k.bring]), p.confirm])).toEqual([['@我', 'iOS 开发', '服务端（找后端）', [['修 bug', '版本号']], '已确认']])
})
// U39.2 已经有我那一行的就改那一行，不另加；给我看之后又被人改过就不写
test('av_pact_line_changes_mine_in_place', async ($, on) => {
  const d = strangers()
  d.pacts!.push(pact('@我', '已确认', '测试'))
  const { clock, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  net.onDialog = () => { d.pacts![1]!.needs = '老陈刚改的'; d.rev += 1 }
  expect(JSON.parse(await promise($, { doc: '协作', ...TERMS })).error).toContain('被改过')
  expect([d.pacts![1]!.duty, d.pacts![1]!.needs]).toEqual(['测试', '老陈刚改的'])
  net.onDialog = undefined
  await promise($, { doc: '协作', ...TERMS })
  expect(d.pacts!.slice(1).map(p => [p.who, p.duty, p.not, kindsOf(p).map(k => [k.name, k.bring]), p.confirm])).toEqual([['@我', 'iOS 开发', '服务端（找后端）', [['修 bug', '版本号']], '已确认']])
})
// U39.3 写不了的当场说清楚
for (const [name, d, terms, why] of [
  ['no_table', { ...strangers(), pacts: undefined }, TERMS, '约定表'],
  ['old_table', { ...strangers(), hasOldPact: true }, TERMS, '以前的一张表'],
  ['no_kinds', strangers(), { ...TERMS, kinds: [] }, 'kinds'],
  ['same_kind_twice', strangers(), { ...TERMS, kinds: [...TERMS.kinds, ...TERMS.kinds] }, '名字一样'],
  ['no_duty', strangers(), { ...TERMS, duty: ' ' }, '负责什么'],
  ['escape', strangers(), { ...TERMS, kinds: [{ name: '修 bug', bring: '版本\u001b[2K号' }] }, '看不见的字符'],
] as const) test(`av_pact_line_refused_${name}`, async ($, on) => {
  const { clock, log } = world(on, [d as FakeDoc])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(JSON.parse(await promise($, { doc: '协作', ...terms })).error).toContain(why)
  expect([log.dialogs, log.writes]).toEqual([[], 0])
})

const changers = (): FakeDoc => { const d = strangers(); d.pacts!.push({ ...pact('@我', '已确认', '测试'), needs: '包的版本' }); return d }
// U39.4 这次没提到的那两样，保留原来写的，也显示给我看；回音丢了也只算写了一次
test('av_pact_line_keeps_what_i_did_not_mention', async ($, on) => {
  const d = changers()
  const { clock, log, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  net.isAnswerLost = true
  await promise($, { doc: '协作', duty: 'iOS 开发' })
  expect(log.dialogs.map(x => x.text)).toEqual(['改老陈的《协作》里自己的约定？\n\n负责：iOS 开发（原来：测试）\n不负责：需求（找产品）\n什么事来找：\n· 修 bug：带上包的版本'])
  expect(d.pacts!.slice(1)).toMatchObject([{ duty: 'iOS 开发', needs: '包的版本', confirm: '已确认' }])
  expect(log.writes).toBe(1)
})
// U45.10 给我看之后文档主人换了人：不写，不然会派给别人
test('av_add_task_not_written_after_owner_changed', async ($, on) => {
  const d = theirs(row('T1', '@小李', '@老陈', '在办'))
  const { clock, log, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  net.onDialog = () => { d.byline = "<mention id='.18' user='p' name='小王'/>" }
  expect(JSON.parse(await add($, { doc: '协作', topic: '登录白屏，1.38.1' })).error).toBeTruthy()
  expect([d.rows.length, log.writes]).toEqual([1, 0])
})
// U47.1 约定表里有两行我：拟的时候就说；拟完才多出来的，点了也不写
test('av_pact_line_refused_when_i_have_two', async ($, on) => {
  const d = changers()
  const { clock, log, net } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  net.onDialog = () => { d.pacts!.push(pact('@我')); d.rev += 1 }
  expect(JSON.parse(await promise($, { doc: '协作', ...TERMS })).error).toBeTruthy()
  expect(log.writes).toBe(0)
  expect(await promise($, { doc: '协作', ...TERMS })).toContain('不止一行')
})
// U39.7 要改的那格上有评论：说清是评论挡着
test('av_pact_line_refused_when_commented_cell', async ($, on) => {
  const d = changers()
  d.pacts![1]!.duty = '测试<comment id=\'c9\'/>'
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(JSON.parse(await promise($, { doc: '协作', ...TERMS })).error).toContain('评论')
})
// U45.8 文档标题里有控制字符，提醒照样画得出来
test('av_band_survives_control_chars_in_title', async ($, on) => {
  const d = { ...mine(row('T1', '@小李', '@我', '待处理')), title: '协\u001b[2K作' }
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  expect((await lines($)).length).toBe(1)
})
