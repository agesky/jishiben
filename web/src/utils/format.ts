function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地时间「YYYY-MM-DD HH:mm」，用作新建便签的默认标题 */
export function formatLocalDateTime(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 列表底部展示的最后更新时间 */
export function formatUpdatedAt(ts: number): string {
  return `更新于: ${formatLocalDateTime(new Date(ts))}`;
}
