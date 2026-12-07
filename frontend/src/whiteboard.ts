export const drawioVersion = 'v32.8.2'
export const drawioBase = `${import.meta.env.BASE_URL}drawio/${drawioVersion}/`
export const blankWhiteboard = '<mxfile><diagram name="画板"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>'
export function whiteboardId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}
export function whiteboardPreview(value: unknown): string {
  return typeof value === 'string' && value.length <= 1024 * 1024 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : ''
}
export function downloadWhiteboard(title: string, content: string, type: 'drawio' | 'png') {
  const blob = type === 'drawio' ? new Blob([content], { type: 'application/xml' })
    : new Blob([Uint8Array.from(atob(content.split(',')[1]), char => char.charCodeAt(0))], { type: 'image/png' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = (title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || '画板') + '.' + type
  document.body.append(anchor); anchor.click(); anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10000)
}
