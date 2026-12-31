import React, {useContext, useState, useEffect, useMemo} from 'react'
import {Streamdown,useIsCodeFenceIncomplete,defaultRemarkPlugins,defaultRehypePlugins} from 'streamdown/core'
import hljs from 'highlight.js/lib/common'
import {fileTarget,localDirectory,mediaUrl,protectDrives} from './content.js'
import {h} from 'hastscript'
import {visitParents} from 'unist-util-visit-parents'
import {useRendering} from './addons.js'
import {languagesFor} from './plugins.js'
import {Diagram} from './mermaid.jsx'

const Context = React.createContext(null)
const remark = [...Object.values(defaultRemarkPlugins),protectDrives]

// Transform only sanitized nodes. Titles and captions stay plain text.
export const layout = ({t}) => tree => visitParents(tree, 'element', (node, parents) => {
  const {tagName,children} = node
  if (tagName === 'img') node.data = {linked:parents.some(p=>p.tagName==='a')}
  if (tagName === 'p') {
    const figures = []
    for (const item of children) {
      if (item.type==='text' && !item.value.trim()) continue
      const img = item.tagName==='a' && item.children.length===1 ? item.children[0] : item
      if (img.tagName!=='img') return
      const caption = img.properties.title
      figures.push(h('figure',item,caption && h('figcaption',caption)))
    }
    if (figures.length) Object.assign(node,h('div.sdr-gallery',figures))
  }
  if (tagName !== 'blockquote') return
  const first = children.find(n=>n.type==='element')
  const lead = first?.tagName==='p' && first.children[0]
  const match = lead?.type==='text' && /^\[!(note|tip|important|warning|caution)\]([+-]?)(?=\s|$)[ \t]*([^\n]*)\n?/i.exec(lead.value)
  if (!match) return
  const [marker,kind,fold,title] = match
  lead.value = lead.value.slice(marker.length)
  if (!lead.value && first.children.length===1) children.splice(children.indexOf(first),1)
  const props = {dataKind:kind.toLowerCase(),open:fold==='+'}
  const label = h(fold?'summary':'strong', title.trim() || t(props.dataKind))
  Object.assign(node, h(fold?'details.sdr-note':'aside.sdr-note', props, label, children))
})

function openLocal({getOpener,cwd,openFile},target,kind,event) {
  const {path,relativePath,line,endLine,column} = target
  try {
    const nativeEvent = event?.nativeEvent
    const opener = nativeEvent && getOpener?.()
    if (opener?.version===1 && typeof opener.tryOpen==='function') {
      const request = {path:relativePath ?? path,kind}
      if (cwd) request.cwd = cwd
      if (line) request.line = line
      if (endLine) request.endLine = endLine
      if (column) request.column = column
      if (opener.tryOpen(request,nativeEvent)===true) return
    }
  } catch { /* An unavailable bridge leaves the click to Chat. */ }
  openFile(path,line ? {line} : undefined)
}

function Resource({node,href,src,alt,title,children}) {
  const context = useContext(Context)
  const {cwd,running,t} = context
  const [bad,setBad] = useState(null)
  const path = node.tagName==='img' ? src : href
  const external = /^https?:\/\//i.test(path)
  const target = !external && fileTarget(path,cwd)
  const link = {href:path,target:'_blank',rel:'noreferrer noopener'}
  if (node.tagName==='img') {
    if (running) return <span className="sdr-pending">{alt}</span>
    const url = external ? src : target && mediaUrl(globalThis.document?.baseURI,target.path)
    if (!url || url===bad) return <span className="sdr-muted">{t('missing')}{alt && ' · '+alt}</span>
    const label = alt || title || t('image')
    const photo = <img src={url} alt={label} loading="lazy" referrerPolicy="no-referrer" onError={()=>setBad(url)}/>
    if (node.data?.linked) return photo
    if (external) return <a {...link} aria-label={label}>{photo}</a>
    return <button className="sdr-photo" type="button" aria-label={label} onClick={event=>openLocal(context,target,'image',event)}>{photo}</button>
  }
  if (external) return <a {...link}>{children}</a>
  if (!target || running) return <span>{children}</span>
  const open = event=>openLocal(context,target,'file',event)
  return <button className="sdr-file" type="button" title={target.path} onClick={open}>{children}</button>
}

function Highlight({plugin,raw,lang,useTheme,children}) {
  const dark = useTheme(s=>s.active.colorScheme)==='dark'
  const [result,setResult] = useState(null)
  useEffect(()=>{
    let live = true
    const show = value=>{if (live && value?.tokens) setResult({raw,lang,plugin,value})}
    try {
      if (plugin.supportsLanguage(lang))
        show(plugin.highlight({code:raw,language:lang,themes:plugin.getThemes()},show))
    } catch {setResult(null)}
    return ()=>{live=false}
  },[plugin,raw,lang])
  if (result?.raw!==raw || result.lang!==lang || result.plugin!==plugin) return children
  return <code>{result.value.tokens.map((line,i)=><React.Fragment key={i}>
    {i>0 && '\n'}{line.map((token,j)=><span key={j} style={{color:dark && token.htmlStyle?.['--shiki-dark'] || token.htmlStyle?.color || token.color}}>{token.content}</span>)}
  </React.Fragment>)}</code>
}

function CodeBlock({node,children}) {
  const {running,t,plugins,useTheme} = useContext(Context)
  const {mermaid,code:highlighter,renderers} = plugins
  const incomplete = useIsCodeFenceIncomplete()
  const [status,setStatus] = useState('copy')
  const [code] = node.children
  const raw = code?.children?.[0]?.value
  const lang = code?.properties?.className?.find?.(c=>c.startsWith('language-'))?.slice(9) || ''
  const language = lang.toLowerCase()
  const renderer = renderers?.find(r=>languagesFor(r).includes(language))
  const highlight = !renderer && !running && typeof raw==='string' && raw.length<=60000
  const html = useMemo(()=>highlight && hljs.getLanguage(lang)
    ? hljs.highlight(raw,{language:lang,ignoreIllegals:true}).value : null, [raw,lang,highlight])
  useEffect(()=>{
    if (status==='copy') return
    const timer = setTimeout(()=>setStatus('copy'),1800)
    return ()=>clearTimeout(timer)
  },[status])
  async function copy() {
    try {await navigator.clipboard.writeText(raw.replace(/\n$/,''));setStatus('copied')}
    catch {setStatus('fail')}
  }
  if (typeof raw!=='string') return <pre>{children}</pre>
  if (renderer) return <renderer.component code={raw} language={lang} isIncomplete={incomplete} meta={code.properties?.metastring}/>
  const fallback = html ? <code dangerouslySetInnerHTML={{__html:html}}/> : <code>{raw}</code>
  const block = <div className="sdr-code">
    <div className="sdr-bar" data-text-interaction-exclude=""><span>{lang}</span>
      <button type="button" onClick={copy} aria-live="polite">{t(status)}</button>
    </div>
    <pre tabIndex={0}>{highlighter && highlight
      ? <Highlight plugin={highlighter} raw={raw} lang={lang} useTheme={useTheme}>{fallback}</Highlight>
      : fallback}</pre>
  </div>
  if (!mermaid || running || !languagesFor(mermaid).includes(language)) return block
  return <Diagram mermaid={mermaid} source={raw} code={block} useTheme={useTheme} t={t}/>
}

const components = {
  a:Resource, img:Resource, pre:CodeBlock, code:'code', p:'p', blockquote:'blockquote',
  table:({children})=><div className="sdr-table" tabIndex={0}><table>{children}</table></div>,
  strong:'strong',em:'em',del:'del',h1:'h1',h2:'h2',h3:'h3',h4:'h4',h5:'h5',h6:'h6'
}

class MarkdownBody extends React.Component {
  state = {failed:false}
  static getDerivedStateFromError() {return {failed:true}}
  render() {
    const {text,running,t,rehype,plugins} = this.props
    if (this.state.failed) return <div><small>{t('error')}</small><pre>{text}</pre></div>
    return <Streamdown mode={running?'streaming':'static'} isAnimating={running} parseIncompleteMarkdown={running}
      plugins={plugins} components={components} remarkPlugins={remark} rehypePlugins={rehype}
      skipHtml controls={false}>{text}</Streamdown>
  }
}

export function Markdown({text,running,t,cwd,openFile,getOpener,useTheme}) {
  const rehype = useMemo(()=>[...Object.values(defaultRehypePlugins),[layout,{t}]],[t])
  const {plugins,active} = useRendering()
  const ctx = useMemo(()=>({cwd:localDirectory(cwd),openFile,getOpener,running,t,plugins,useTheme}),
    [cwd,openFile,getOpener,running,t,plugins,useTheme])
  return <Context.Provider value={ctx}>
    <MarkdownBody key={JSON.stringify([running,active])} text={text} running={running} t={t} rehype={rehype} plugins={plugins}/>
  </Context.Provider>
}
