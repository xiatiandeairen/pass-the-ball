/** 提醒行上的一件事，也是给 Claude 的清单里的一项：两边出自同一份数据。 */
export type Item = {
  /** 同一件事在同一次状态里不变，用来判断有没有弹过通知、有没有点过“知道了”。 */
  key: string
  kind: 'ask' | 'sentback' | 'doing' | 'answer' | 'comment' | 'gone' | 'handed' | 'bad' | 'lack' | 'pact' | 'agreed' | 'talk' | 'suggest' | 'stale'
    /** 下面几种不是文档里的事，由插件自己生成：替我代答了、要不要以后直接答、选一档提醒、还攒着几件。 */
    | 'answered' | 'open' | 'choose' | 'waiting'
  slug: string
  /** 行的 id；不在表里的事（评论在正文上、行已删）为空。 */
  row: string
  /** 《文档名》T1，按钮填输入框时也用它指明是哪一件。 */
  where: string
  text: string
  at: number
  /** 屏幕上显示的是哪一版回复：点“可以”时回复变了就不算数。 */
  reply?: string
  thread?: string
  /** 提醒行上截短了的，这里是全文：判断急不急时用；事项改了，旧草稿就不再用。 */
  full?: string
  /** 回复格里有图片这类插件不该盖掉的，不给“发” */
  isLocked?: boolean
  /** 对方写的那段话。编号不变、话改了，去掉过的也要再提醒。 */
  said?: string
  /** 到这个时间才显示。 */
  from?: number
  /** 编号以它开头的提醒告诉过我，这件才值得说：没告诉过的事被撤回，不用提。 */
  after?: string
  /** 要去文档里处理的，点开就到。 */
  url?: string
  /** 替我拟好的回复，发之前给我看全文。 */
  draft?: string
  /** 同事想把我那行约定的一格从 from 改成 to。 */
  talk?: { term: 'duty' | 'when' | 'needs'; from: string; to: string }
  /** 我说过要马上叫的：收起时也直接显示。 */
  isUrgent?: boolean
  /** 是问题，但没有草稿：可以让后台去查。 */
  canDraft?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'pass-the-ball': { items: Item[]; /** 这个会话里点开了明细。 */ isOpen: boolean }
  }
}
