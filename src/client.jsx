import React from 'react'
import {Markdown} from './markdown.jsx'
import {parts} from './content.js'
import {messages} from './messages.js'
import {watchFeatures} from './addons.js'
import {Extensions} from './extensions.jsx'
import css from './theme.css'
import manifest from '../bundle/package.json'

const ns = 'local-streamdown'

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
  if (!rows.length && !stopped) return null
  const select = status==='settled' && finalNode?.messageId!=null
  function render({id,kind,text,images}) {
    if (kind==='reasoning') return <Reasoning text={text} useDisclosure={useDisclosure} t={t}
      active={running && id===blocks.length-1}/>
    if (kind==='image') return renderFactorySlot('conversation.images.content',
      {images,loadImage,align:'start'},{fallback:<span>{t('missing')}</span>})
    if (kind!=='text') return <small>{t('unknown')}</small>
    return <div className="sdr-prose" data-text-interaction-source={select?'':undefined}>
      <Markdown text={text} running={running} t={t} cwd={cwd} openFile={openFile} getOpener={getOpener} useTheme={useTheme}/>
    </div>
  }
  return <>
    <style href={ns+'-'+manifest.version} precedence={ns}>{css}</style>
    <div className="sdr-message" data-streaming={running||undefined}>
      {rows.map(row=><React.Fragment key={row.id}>{render(row)}</React.Fragment>)}
      {stopped && <small className="sdr-muted">{t('stop')}</small>}
    </div>
  </>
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
