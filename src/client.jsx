import React, {useContext, useState, useEffect, useMemo} from 'react'
import {Streamdown,useIsCodeFenceIncomplete,defaultRemarkPlugins,defaultRehypePlugins} from 'streamdown/core'
import hljs from 'highlight.js/lib/common'
import {parts,fileTarget,localDirectory,mediaUrl,protectDrives} from './content.js'
import {h} from 'hastscript'
import {visitParents} from 'unist-util-visit-parents'
import {Extensions} from './extensions.jsx'
import {useAddons,watchFeatures} from './addons.js'
import {Diagram} from './mermaid.jsx'
import css from './theme.css'
import manifest from '../bundle/package.json'

const ns = 'local-streamdown'
const Context = React.createContext(null)
const remark = [...Object.values(defaultRemarkPlugins),protectDrives]
const messages = {
  zh:{
    options:'扩展',scope:'此设置对所有用户生效',saveFailed:'未能保存共享设置，请刷新后重试。',stale:'扩展已变更，请刷新后重试。',
    add:'添加扩展',collapse:'收起',trust:'请只安装可信的扩展。',
    install:'安装',uninstall:'卸载',enable:'启用',enabling:'正在启用…',disabling:'正在关闭…',custom:'自定义包',installing:'安装中…',uninstalling:'卸载中…',loadingList:'正在读取扩展…',restoring:'正在加载扩展…',refresh:'刷新',refreshing:'刷新中…',
    invalid:'请输入 @streamdown/ 下的有效包名。',duplicate:'已安装，可在扩展列表中管理。',forbidden:'仅主机所有者可管理扩展。',
    unsupported:'扩展与当前 Streamdown 不兼容。',busy:'其他操作正在进行，请稍后刷新。',
    retry:'重试安装',notFound:'当前源找不到包或所需版本。请核对包名或更换源后重试。',
    downloadTimeout:'下载超时。请检查主机网络或更换源后重试。',
    npmUnavailable:'主机无法运行 npm。请检查 npm 安装和 PATH 后重试。',
    compileFailed:'扩展编译失败。请检查扩展兼容性和主机上的 esbuild 后重试。',
    invalidRegistry:'扩展下载源无效。请使用不含凭据、查询参数或片段的 HTTP 或 HTTPS 地址后重试。',
    installUnconfirmed:'未确认安装结果，当前未安装。',uninstallUnconfirmed:'未确认卸载结果，当前仍已安装。',
    installFailed:'安装失败，请检查主机网络、npm 配置和写入权限后重试。',uninstallFailed:'卸载失败，请检查写入权限。',
    signIn:'请重新登录 DSH（401）。',noRoute:'扩展管理接口未找到（404），请重新加载主插件。',
    reconnecting:'连接中断，正在重试…',offline:'无法获取扩展列表。',conflict:'请先关闭同类型的扩展。',loadFailed:'扩展加载失败，请重试。',
    loading:'正在绘制图表…',failed:'图表渲染失败，已显示源码。',source:'查看源码',
    note:'说明',tip:'提示',important:'重要',warning:'注意',caution:'警告',think:'思考过程',thinking:'正在思考',stop:'已停止',copy:'复制',copied:'已复制',fail:'复制失败',image:'查看图片',missing:'图片不可用',error:'排版失败，已显示原文',unknown:'暂不支持此内容'},
  en:{
    options:'Extensions',scope:'Applies to all users',saveFailed:'Could not save shared settings. Refresh and try again.',stale:'Extensions changed. Refresh and try again.',
    add:'Add extension',collapse:'Collapse',trust:'Only install extensions you trust.',
    install:'Install',uninstall:'Uninstall',enable:'Enable',enabling:'Enabling…',disabling:'Disabling…',custom:'Custom package',installing:'Installing…',uninstalling:'Removing…',loadingList:'Loading extensions…',restoring:'Loading extensions…',refresh:'Refresh',refreshing:'Refreshing…',
    invalid:'Enter a valid @streamdown/ package name.',duplicate:'Already installed. Manage it in the extension list.',forbidden:'Only the host owner can manage extensions.',
    unsupported:'Incompatible Streamdown extension.',busy:'Another change is in progress. Refresh shortly.',
    retry:'Retry install',notFound:'Package or version missing from this registry. Check the name or switch registries and retry.',
    downloadTimeout:'Download timed out. Check the host network or switch registries and retry.',
    npmUnavailable:'Cannot run npm on the host. Check the npm installation and PATH, then retry.',
    compileFailed:'Build failed. Check extension compatibility and esbuild on the host, then retry.',
    invalidRegistry:'Invalid registry. Use an HTTP or HTTPS URL without credentials, query or fragment and retry.',
    installUnconfirmed:'Install result unknown. Currently not installed.',uninstallUnconfirmed:'Removal result unknown. Currently installed.',
    installFailed:'Install failed. Check the host network, npm settings and write access, then retry.',uninstallFailed:'Uninstall failed. Check write access.',
    signIn:'Sign in to DSH again (401).',noRoute:'Extension endpoint not found (404). Reload the main plugin.',
    reconnecting:'Connection interrupted. Retrying…',offline:'Could not load extensions.',conflict:'Disable the other provider first.',loadFailed:'Could not load extension. Try again.',
    loading:'Rendering diagram…',failed:'Unable to render the diagram. Showing source.',source:'View source',
    note:'Note',tip:'Tip',important:'Important',warning:'Warning',caution:'Caution',think:'Reasoning',thinking:'Thinking',stop:'Stopped',copy:'Copy',copied:'Copied',fail:'Copy failed',image:'View image',missing:'Image unavailable',error:'Formatting failed. Showing source.',unknown:'Unsupported content'}
}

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
  const html = useMemo(()=>!running && typeof raw==='string' && raw.length<=60000 && hljs.getLanguage(lang)
    ? hljs.highlight(raw,{language:lang,ignoreIllegals:true}).value : null, [raw,lang,running])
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
  const renderer = renderers?.find(r=>[r.language].flat().some(id=>id.toLowerCase()===lang.toLowerCase()))
  if (renderer) return <renderer.component code={raw} language={lang} isIncomplete={incomplete} meta={code.properties?.metastring}/>
  const fallback = html ? <code dangerouslySetInnerHTML={{__html:html}}/> : <code>{raw}</code>
  const block = <div className="sdr-code">
    <div className="sdr-bar" data-text-interaction-exclude=""><span>{lang}</span>
      <button type="button" onClick={copy} aria-live="polite">{t(status)}</button>
    </div>
    <pre tabIndex={0}>{highlighter && !running && raw.length<=60000
      ? <Highlight plugin={highlighter} raw={raw} lang={lang} useTheme={useTheme}>{fallback}</Highlight>
      : fallback}</pre>
  </div>
  if (!mermaid || running || lang.toLowerCase()!==(mermaid.language||'mermaid').toLowerCase()) return block
  return <Diagram mermaid={mermaid} source={raw} code={block} useTheme={useTheme} t={t}/>
}

const components = {
  a:Resource, img:Resource, pre:CodeBlock, code:'code', p:'p', blockquote:'blockquote',
  table:({children})=><div className="sdr-table" tabIndex={0}><table>{children}</table></div>,
  strong:'strong',em:'em',del:'del',h1:'h1',h2:'h2',h3:'h3',h4:'h4',h5:'h5',h6:'h6'
}

class Markdown extends React.Component {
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

function Reasoning({text,useDisclosure,t,active}) {
  const {expanded,toggle} = useDisclosure()
  return <div className="sdr-reason">
    <button type="button" aria-expanded={expanded} onClick={()=>toggle()}>
      <span aria-hidden="true">{expanded?'▾':'▸'} </span>{t(active?'thinking':'think')}
    </button>
    {expanded && <div>{text}</div>}
  </div>
}

export function Assistant({node,groupPart,turnProcess,usePresentation,useDisclosure,openFile,cwd,getOpener,loadImage,renderFactorySlot,useTheme,t}) {
  const {status,blocks,step,finalNode} = node.data
  const running = status==='running'
  const keep = usePresentation(p=>p.foldedReplies==='all')
  const hidden = turnProcess?.foldable && !turnProcess.open && (keep ? groupPart!=='reasoning' :
    turnProcess.spec.answerStep===step && turnProcess.spec.inlineReasoning)
  const rows = parts(blocks,groupPart,hidden)
  const stopped = status==='interrupted' && (groupPart!=='reasoning' ||
    !blocks.some(b=>b.kind!=='reasoning' && b.kind!=='tool-call'))
  const rehype = useMemo(()=>[...Object.values(defaultRehypePlugins),[layout,{t}]],[t])
  const {plugins,active} = useAddons()
  const ctx = useMemo(()=>({cwd:localDirectory(cwd),openFile,getOpener,running,t,plugins,useTheme}),
    [cwd,openFile,getOpener,running,t,plugins,useTheme])
  if (!rows.length && !stopped) return null
  const select = status==='settled' && finalNode?.messageId!=null
  function render({id,kind,text,images}) {
    if (kind==='reasoning') return <Reasoning text={text} useDisclosure={useDisclosure} t={t}
      active={running && id===blocks.length-1}/>
    if (kind==='image') return renderFactorySlot('conversation.images.content',
      {images,loadImage,align:'start'},{fallback:<span>{t('missing')}</span>})
    if (kind!=='text') return <small>{t('unknown')}</small>
    return <div className="sdr-prose" data-text-interaction-source={select?'':undefined}>
      <Markdown key={JSON.stringify([running,active])} text={text} running={running} t={t} rehype={rehype} plugins={plugins}/>
    </div>
  }
  return <Context.Provider value={ctx}>
    <style href={ns+'-'+manifest.version} precedence={ns}>{css}</style>
    <div className="sdr-message" data-streaming={running||undefined}>
      {rows.map(row=><React.Fragment key={row.id}>{render(row)}</React.Fragment>)}
      {stopped && <small className="sdr-muted">{t('stop')}</small>}
    </div>
  </Context.Provider>
}

export const inject = ['slots','locale']
export function apply(ctx,config={}) {
  ctx.locale.register(ns,messages)
  const slot = {name:'conversation.chat.node',key:'assistant-step',priority:-1,locale:ns}
  let active = true
  ctx.effect(()=>()=>{active=false})
  const getOpener = ()=>active && ctx.get?.('dshLocalFileOpenerV1',false)
  function ChatNode(props) {
    return <Assistant {...props} getOpener={getOpener}/>
  }
  ctx.slots.inject(slot.name,()=>ctx.slots.register(slot,ChatNode))
  ctx.effect(()=>watchFeatures(config.enabled))
  const options = {name:'plugins.bundle.config',key:manifest.name,locale:ns,registrant:ns+'/extensions'}
  ctx.slots.inject(options.name,()=>ctx.slots.register(options,Extensions))
}
