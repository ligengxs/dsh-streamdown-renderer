import React, {useEffect, useState} from 'react'

let serial = 0

export function Diagram({source,code,mermaid,useTheme,t}) {
  const theme = useTheme(s=>s.active.colorScheme)==='dark' ? 'dark' : 'default'
  const [result,setResult] = useState(null)
  useEffect(()=>{
    let active = true
    async function draw() {
      const engine = await mermaid.getMermaid({theme,securityLevel:'strict',htmlLabels:false,fontFamily:'sans-serif'})
      if (!active) return
      const {svg} = await engine.render('sdr-graph-'+(++serial),source)
      // Keep generated SVG in an image context, outside the chat DOM.
      if (active) setResult({source,theme,url:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)})
    }
    draw().catch(()=>{if (active) setResult({source,theme})})
    return ()=>{active=false}
  },[source,theme,mermaid])
  if (result?.source!==source || result.theme!==theme) return <small role="status">{t('loading')}</small>
  if (!result.url) return <><small role="status">{t('failed')}</small>{code}</>
  return <div>
    <img src={result.url} alt={t('mermaid')} style={{display:'block',maxWidth:'100%',margin:'auto'}}
      onError={()=>setResult({source,theme})}/>
    <details><summary style={{cursor:'pointer',color:'var(--dsw-alias-label-secondary)'}}>{t('source')}</summary>{code}</details>
  </div>
}
