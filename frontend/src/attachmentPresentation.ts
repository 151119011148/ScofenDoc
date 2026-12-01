export function attachmentName(name: string) {
  const dot = name.lastIndexOf('.')
  if (dot < 1 || !/^\.[a-z0-9]{1,8}$/i.test(name.slice(dot))) return { stem: name, extension: '' }
  return { stem: name.slice(0, dot), extension: name.slice(dot) }
}

export function attachmentKind(name: string) {
  const ext = attachmentName(name).extension.slice(1).toLowerCase()
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) return { icon: '🖼', label: 'IMG', cls: 'img' }
  if (ext === 'pdf') return { icon: '📕', label: 'PDF', cls: 'pdf' }
  if (['doc', 'docx'].includes(ext)) return { icon: '📘', label: 'DOC', cls: 'word' }
  if (['xls', 'xlsx', 'csv'].includes(ext)) return { icon: '📗', label: 'XLS', cls: 'excel' }
  if (['ppt', 'pptx'].includes(ext)) return { icon: '📙', label: 'PPT', cls: 'ppt' }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return { icon: '🗜', label: 'ZIP', cls: 'zip' }
  if (['txt', 'md', 'log', 'json', 'xml', 'yaml', 'yml'].includes(ext)) return { icon: '📄', label: 'TXT', cls: 'text' }
  return { icon: '📎', label: '', cls: 'other' }
}

export function attachmentSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}
