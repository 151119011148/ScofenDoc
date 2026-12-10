export const TEXT_COLORS = [
  { name: '红', value: '#f54a45' }, { name: '橙', value: '#ff8800' },
  { name: '黄', value: '#f5c400' }, { name: '绿', value: '#34c759' },
  { name: '蓝', value: '#3370ff' }, { name: '紫', value: '#7b61ff' },
  { name: '洋红', value: '#eb2f96' }, { name: '灰', value: '#8f959e' },
]
export const BACKGROUND_COLORS = [
  { name: '浅红', value: '#fbbfbc' }, { name: '浅橙', value: '#fed4a4' },
  { name: '浅黄', value: '#fff1b8' }, { name: '浅绿', value: '#d9f0d8' },
  { name: '浅蓝', value: '#dbe6ff' }, { name: '浅紫', value: '#e8defa' },
  { name: '浅粉', value: '#f9d9e7' }, { name: '浅灰', value: '#e9ebef' },
]
export function highlightColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (/^#[\da-f]{6}$/i.test(value)) return value.toLowerCase()
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(value)
  if (rgb && rgb.slice(1).every(n => Number(n) <= 255)) return '#' + rgb.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('')
  return null
}
