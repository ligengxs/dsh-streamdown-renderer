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
  // A bare filename with a numeric suffix otherwise looks like a URL scheme.
  else if (/^[^\\/:?#]+\.[a-z0-9]+:\d+(?:[-:]\d+)?$/i.test(node.url)) node.url = './'+node.url
})

function selection(location) {
  if (!location) return {line:undefined}
  const [line,endLine,column] = location.slice(1).map(value=>value===undefined ? undefined : Number(value))
  if ([line,endLine,column].some(n=>n!==undefined && (!Number.isSafeInteger(n) || n<1))) return
  if (endLine!==undefined && endLine<line) return
  if (endLine!==undefined) return {line,endLine}
  return column===undefined ? {line} : {line,column}
}

function safePath(path) {
  return !/[\x00-\x1f\x7f-\x9f\uFFFD|]/.test(path) && !path.replace(/^[a-z]:\//i,'').includes(':')
    && !path.split('/').some(part=>/^\.\. *$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(part))
}

export function localDirectory(cwd) {
  if (typeof cwd!=='string' || !/^(?:\/|[a-z]:[\\/])/i.test(cwd)) return
  const path = cwd.replaceAll('\\','/').split('/').filter(part=>part!=='.').join('/')
  if (/^(?:[a-z]:)?\/(?!\/)/i.test(path) && safePath(path)) return path
}

export function fileTarget(raw, cwd) {
  if (!raw || /^file:/i.test(raw)) return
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
  if (/^\/?(?:\.\/)*[a-z]:(?!\/)/i.test(path)) return
  const suffix = path.match(/:(\d+)(?:-(\d+)|:(\d+))?$/)
  if (suffix && fragment) return
  const position = selection(fragment ?? suffix)
  if (!position) return
  if (suffix) path = path.slice(0, suffix.index)
  if (!path || !safePath(path)) return
  const segments = path.split('/')
  if (segments.at(-1)==='.') return
  const absolute = /^(?:[a-z]:)?\//i.test(path)
  path = segments.filter(segment=>segment!=='.').join('/')
  if (absolute) {
    // Removing dot segments can expose a leading double slash.
    if (/^(?:[a-z]:)?\/[^/]/i.test(path)) return {path,...position}
    return
  }
  const directory = localDirectory(cwd)
  if (!directory || !path.trim() || path.startsWith('/')) return
  return {path:directory.replace(/\/+$/,'')+'/'+path,relativePath:path,...position}
}

export function mediaUrl(base, path) {
  if (/^https?:\/\//i.test(base) && /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i.test(path))
    return new URL('api/file?path='+encodeURIComponent(path),base).href
}
