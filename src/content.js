import {visitParents} from 'unist-util-visit-parents'

export function visibleReasoning(text) {
  if ('<signature>'.startsWith(text)) return ''
  return text.replace(/^<signature>[\s\S]*?(?:<\/signature>[\r\n]*|$)/, '')
}

export function parts(blocks, groupPart, hidden) {
  const rows = []
  for (const [id, block] of blocks.entries()) {
    const {kind} = block
    if (kind === 'tool-call' || (groupPart === 'reasoning' && kind !== 'reasoning')) continue
    if (kind === 'reasoning') {
      if (hidden || groupPart === 'response') continue
      const text = visibleReasoning(block.text)
      if (text.trim()) rows.push({kind, text, id})
    } else if (kind === 'image') {
      if (blocks[id-1]?.kind !== kind) rows.push({kind, id, images:[]})
      rows.at(-1).images.push({attachment:block.attachment})
    } else rows.push({...block, id})
  }
  return rows
}

// Keep Windows drive letters out of the URL scheme position during sanitization.
const drivePrefix = './__sd_drive__/'
export const protectDrives = () => tree => visitParents(tree, ['link','image','definition'], node => {
  if (/^[a-z]:[\\/]/i.test(node.url)) node.url = drivePrefix + node.url.replaceAll('\\','/')
})

export function fileTarget(raw, cwd) {
  if (!raw) return
  let path
  try { path = decodeURIComponent(raw.split(/[?#]/,1)[0]).replaceAll('\\','/') }
  catch { return }
  if (path.startsWith(drivePrefix)) path = path.slice(drivePrefix.length)
  const suffix = path.match(/:(\d+)(?:-\d+|:\d+)?$/)
  const line = Number(raw.match(/#L(\d+)(?:-L?\d+)?$/i)?.[1] ?? suffix?.[1])
  if (suffix) path = path.slice(0, suffix.index)
  if (!path || path.startsWith('//') || /[:\x00-\x1f\x7f]/.test(path.replace(/^[a-z]:\//i,''))) return
  if (!/^(?:[a-z]:)?\//i.test(path)) {
    if (!/^(?:[a-z]:)?[\\/](?![\\/])/i.test(cwd)) return
    path = cwd.replaceAll('\\','/').replace(/\/+$/,'')+'/'+path
  }
  if (path.split('/').includes('..')) return
  return {path:path.replace(/\/\.\//g,'/'), line:Number.isSafeInteger(line) && line>0 ? line : undefined}
}

export function mediaUrl(base, path) {
  if (/^https?:\/\//i.test(base) && /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i.test(path))
    return new URL('api/file?path='+encodeURIComponent(path),base).href
}
