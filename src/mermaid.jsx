import React, {useEffect, useRef, useState} from 'react'

import {withTimeout} from './plugins.js'

let serial = 0

export function Diagram({source,code,mermaid,useTheme,t}) {
  const host = useRef(null)
  const appearance = useTheme(s=>s.active)
  const theme = appearance.colorScheme==='dark' ? 'dark' : 'default'
  const [result,setResult] = useState(null)
  useEffect(()=>{
    let active = true
    async function draw() {
      const {fontFamily} = getComputedStyle(host.current)
      const engine = await mermaid.getMermaid({theme,securityLevel:'strict',htmlLabels:false,fontFamily})
      if (!active) return
      const {svg} = await engine.render('sdr-graph-'+(++serial),source)
      // Keep generated SVG in an image context, outside the chat DOM.
      if (active) setResult({source,theme,url:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)})
    }
    withTimeout(draw).catch(()=>{
      if (active) setResult({source,theme})
      active = false
    })
    return ()=>{active=false}
  },[source,theme,appearance,mermaid])
  const loading = result?.source!==source || result.theme!==theme
  return <div ref={host}>
    {loading ? <small role="status">{t('loading')}</small> :
      result.url ? <img src={result.url} alt={t('mermaid')} style={{display:'block',maxWidth:'100%',margin:'auto'}}
        onError={()=>setResult({source,theme})}/> : <small role="status">{t('failed')}</small>}
    {loading || result.url
      ? <details><summary style={{cursor:'pointer',color:'var(--dsw-alias-label-secondary)'}}>{t('source')}</summary>{code}</details>
      : code}
  </div>
}
