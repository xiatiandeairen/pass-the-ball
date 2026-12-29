// 别人写的字和 Claude 交来的字，进提醒、确认框和文档之前怎么收拾。

/** 控制字符会让整条提醒画不出来；零宽、反向、空白填充这些会让我看到的和写进去的不一样。 */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u
/** 再长一屏看不完，我也就没法判断该不该写。 */
export const MAX_TEXT = 300

export const cut = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n)}…` : s)
/** 标题、名字和引用的原话是别人写的：去掉看不见的字符、压成一行、截短，不能把别的内容顶出去或冒充另一段。 */
export const quoted = (s: string, n = 60) => cut(s.replace(/\s+/g, ' ').replace(new RegExp(INVISIBLE, 'gu'), '').trim(), n)

/** Claude 交来的一句话，压成一行。 */
export const lineOf = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
/** 这句话为什么不能写；能写就返回空。 */
export const faultIn = (text: string): string | undefined => {
  if (INVISIBLE.test(text)) return '里面有看不见的字符，去掉再交'
  return text.length > MAX_TEXT ? `有一样超过 ${MAX_TEXT} 字，压短再交` : undefined
}
