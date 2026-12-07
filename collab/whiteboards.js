import * as Y from 'yjs'

// Called synchronously on an isolated copy of the current room. No partial update on conflicts.
export function updateWhiteboard(doc, { boardId, revision, title, xml, preview }) {
  if (!/^[a-f0-9]{32}$/.test(boardId) || !Number.isSafeInteger(revision) || revision < 0
      || typeof xml !== 'string' || xml.length > 1024 * 1024
      || typeof title !== 'string' || title.length > 120
      || typeof preview !== 'string' || preview.length > 1024 * 1024
      || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(preview)) {
    return { status: 400, result: { error: '画板数据无效或超过大小限制' } }
  }
  const matches = []
  function visit(fragment) {
    for (const child of fragment.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue
      if (child.nodeName === 'whiteboard' && child.getAttribute('id') === boardId) matches.push(child)
      visit(child)
    }
  }
  visit(doc.getXmlFragment('default'))
  if (matches.length !== 1) return { status: 409, result: { error: '画板已删除或存在重复标识，请重新打开文档' } }
  const node = matches[0]
  if (Number(node.getAttribute('revision') || 0) !== revision) {
    return { status: 409, result: { error: '画板已被其他人修改，请下载当前草稿后重新打开画板' } }
  }
  doc.transact(() => {
    for (const [name, value] of Object.entries({ title, xml, preview, revision: revision + 1 })) node.setAttribute(name, value)
  }, 'whiteboard-save')
  return { status: 200, result: { revision: revision + 1 } }
}
