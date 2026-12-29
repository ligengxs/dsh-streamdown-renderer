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

// Check the authored path before URL parsing can collapse traversal or UNC segments.
function localFilePath(url) {
  const match = /^file:\/\/(?:localhost)?(\/.+)$/i.exec(url)
  if (!match || /\/\/|\\/.test(match[1])) return
  const destination = match[1].replace(/^\/(?=[a-z]:\/)/i,'')
  // Validate the complete destination, but pass the original escapes on to Resource.
  if (fileTarget(destination)) return destination
}

// Keep Windows drive letters out of the URL scheme position during sanitization.
const drivePrefix = './__sd_drive__/'
export const protectDrives = () => tree => visitParents(tree, ['link','image','definition'], node => {
  if (/^file:/i.test(node.url)) node.url = localFilePath(node.url) ?? node.url
  if (/^[a-z]:[\\/]/i.test(node.url)) node.url = drivePrefix + node.url.replaceAll('\\','/')
})

function firstLine(location) {
  if (!location) return
  const start = Number(location[1])
  const end = Number(location[2] ?? start)
  const column = Number(location[3] ?? 1)
  if (end >= start && [start,end,column].every(n=>Number.isSafeInteger(n) && n>0)) return start
}

export function fileTarget(raw, cwd) {
  if (!raw) return
  // Validate before decoding can introduce separators or a line suffix.
  const hash = raw.indexOf('#')
  const head = hash < 0 ? raw : raw.slice(0,hash)
  const hashPart = hash < 0 ? '' : raw.slice(hash)
  if (!head || head.includes('?') || /[|\uFFFD]|%(?:2f|5c|3a|7c)/i.test(head)) return
  const fragment = hashPart.match(/^#L(\d+)(?:-L?(\d+))?$/i)
  if (hashPart && !fragment) return
  const protectedDrive = head.startsWith(drivePrefix)
  if (protectedDrive && (/\/\/|\\/.test(head) || !/^[a-z]:\//i.test(head.slice(drivePrefix.length)))) return
  let path
  try { path = decodeURIComponent(head).replaceAll('\\','/') }
  catch { return }
  if (!protectedDrive && path.startsWith(drivePrefix)) return
  if (protectedDrive) path = path.slice(drivePrefix.length)
  // Reject C:10 and /./C:10 before stripping a potential line suffix.
  if (/^(?:\/(?:\.\/)*)?[a-z]:(?!\/)/i.test(path)) return
  const suffix = path.match(/:(\d+)(?:-(\d+)|:(\d+))?$/)
  if (suffix && fragment) return
  if (suffix) path = path.slice(0, suffix.index)
  if (!path || path.replace(/^[a-z]:\//i,'').includes(':')) return
  if (!/^(?:[a-z]:)?\//i.test(path)) {
    if (!/^(?:[a-z]:)?[\\/](?![\\/])/i.test(cwd)) return
    path = cwd.replaceAll('\\','/').replace(/\/+$/,'')+'/'+path
  }
  const segments = path.split('/')
  if (segments.at(-1)==='.') return
  const normalized = segments.filter(segment=>segment!=='.')
  path = normalized.join('/')
  // Recheck the resolved path: removing dot segments can expose a leading double slash.
  if (!/^(?:[a-z]:)?\/[^/]/i.test(path) || normalized.includes('..') || /[\x00-\x1f\x7f-\x9f\uFFFD]/.test(path)) return
  return {path,line:firstLine(fragment ?? suffix)}
}

export function mediaUrl(base, path) {
  if (/^https?:\/\//i.test(base) && /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i.test(path))
    return new URL('api/file?path='+encodeURIComponent(path),base).href
}
