import type { UploadedFile } from '../types';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 文件名里可能有 ] ( ) 等字符，插入 Markdown 前转义，避免链接被截断 */
export function escapeLabel(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/([[\]()])/g, '\\$1');
}

/** 按链接目标锚定某附件的 Markdown 引用。
 *  label 部分既允许转义序列（\]、\\ 等），也允许普通字符，遇到真正的 ] 才结束；
 *  只认 ![label](url) / [label](url) 形式，正文里以纯文本提到的 URL 不会被当成引用。 */
function refPattern(file: UploadedFile, global: boolean): RegExp {
  const target = escapeRegExp(`/api/files/${file.id}`);
  const source =
    String.raw`!?\[(?:\\.|[^\\\]])*\]\(` + target + String.raw`(?:\?[^)\n]*)?\)`;
  return new RegExp(source, global ? 'g' : '');
}

/** 正文里是否真的插入了该附件的 Markdown 引用（与 removeRef 完全同一套匹配） */
export function hasRef(content: string, file: UploadedFile): boolean {
  return refPattern(file, false).test(content);
}

/** 把引用作为独立段落追加到正文末尾。不依赖光标位置，避免光标落在另一个链接内部时语法断裂。 */
export function appendRef(content: string, file: UploadedFile): string {
  const label = escapeLabel(file.name);
  const md = file.mime.startsWith('image/') ? `![${label}](${file.url})` : `[${label}](${file.url})`;
  const base = content.replace(/\s+$/, '');
  return base ? `${base}\n\n${md}\n` : `${md}\n`;
}

/** 移除该附件的所有 Markdown 引用，保留其余内容原样。
 *  忽略 token 具体内容以兼容旧格式；不再 trim 全文或压缩空行，避免清掉用户有意留的排版。 */
export function removeRef(content: string, file: UploadedFile): string {
  return content.replace(refPattern(file, true), '');
}
