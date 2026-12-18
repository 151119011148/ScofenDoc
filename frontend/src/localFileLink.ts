/** Accept machine-local file URLs, including older links saved with an extra HTTPS prefix. */
export function localFileUrl(href: string): URL | null {
  const source = href.trim().replace(/^https?:\/\/(?=file:\/\/\/)/i, '')
  if (!/^file:\/\//i.test(source) || /[\x00-\x1f\x7f]/.test(source)) return null
  try {
    const url = new URL(source)
    const filePath = decodeURIComponent(url.pathname)
    if (url.hostname || !filePath.startsWith('/') || /^[\\/]{2}/.test(filePath)
      || /[\x00-\x1f\x7f]/.test(filePath)) return null
    return url
  } catch {
    return null
  }
}

export function localFileLinkAt(target: EventTarget | null): URL | null {
  if (!(target instanceof Element)) return null
  const anchor = target.closest('a[href]')
  return anchor ? localFileUrl(anchor.getAttribute('href') || '') : null
}
