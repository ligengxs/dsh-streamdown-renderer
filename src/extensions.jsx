import React, {useEffect,useState} from 'react'
import {change,recommended,useAddons,validName} from './addons.js'
import css from './extensions.css'

export function Extensions({t}) {
  const {rows,selected,failed,pending,target,remote,error,issues,temporary,ready} = useAddons()
  const [custom,setCustom] = useState('')
  const [submitted,setSubmitted] = useState('')
  useEffect(()=>{change()},[])
  useEffect(()=>{
    if (!remote) return
    const timer = setTimeout(()=>change(),1500)
    return ()=>clearTimeout(timer)
  },[remote])
  const names = new Set([...recommended,...rows.map(row=>row.name)])
  if (pending==='install' || pending==='uninstall') names.add(target)
  const value = custom.trim()
  const name = value.includes('/') ? value : '@streamdown/'+value
  const valid = validName(name)
  const duplicate = rows.some(row=>row.name===name)
  const locked = !!pending || !ready || ['forbidden','signIn','noRoute'].includes(error)
  const disabled = locked || error==='offline'
  useEffect(()=>{
    if (submitted===name && duplicate) {
      setCustom('')
      setSubmitted('')
    }
  },[submitted,name,duplicate])
  function submit(event) {
    event.preventDefault()
    if (disabled || !valid || duplicate) return
    setSubmitted(name)
    change('install',name)
  }
  return <section className="sdr-options" aria-label={t('options')} aria-busy={!!pending}>
    <style href="sdr-options-v5" precedence="local-streamdown">{css}</style>
    <h3>{t('options')}</h3>
    <small>{t('scope')}</small>
    {temporary && <small role="status">{t('temporary')}</small>}
    {pending==='restoring' && <small role="status">{t('restoring')}</small>}
    {!ready && pending==='initial' && <small role="status">{t('loadingList')}</small>}
    {[...names].map(pkg=>{
      const row = rows.find(r=>r.name===pkg)
      const enabled = !!row && selected.includes(row.file)
      const reason = failed?.find(item=>item.name===pkg)?.reason
      const action = row?'uninstall':'install'
      const button = target===pkg && (pending==='install'||pending==='uninstall') ? pending+'ing' : action
      const label = recommended.includes(pkg) ? t(pkg.slice(12)) : pkg
      return <div className="sdr-row" key={pkg}>
        <div>{label}
          <small>{label!==pkg && pkg} {row && 'v'+row.version}</small>
          {target===pkg && pending==='toggle' && <small role="status">{t(enabled?'disabling':'enabling')}</small>}
          {reason && <small role="alert">{t(reason)}</small>}
        </div>
        <button type="button" disabled={disabled} aria-label={t(button)+' '+pkg}
          onClick={()=>change(action,pkg)}>{t(button)}</button>
        <button type="button" role="switch" aria-checked={enabled} disabled={!row || (enabled ? locked : disabled)}
          aria-label={t('enable')+' '+pkg} onClick={()=>change('toggle',pkg)}/>
      </div>
    })}
    <form onSubmit={submit}>
      <label>{t('custom')}<input type="text" placeholder="@streamdown/code" aria-label={t('custom')}
        autoComplete="off" spellCheck={false} value={custom} disabled={disabled}
        onChange={event=>{setSubmitted('');setCustom(event.target.value)}}/></label>
      <button disabled={disabled || !valid || duplicate}>{t('install')}</button>
    </form>
    {value && submitted!==name && (!valid || duplicate) && <small role="status">{t(duplicate?'duplicate':'invalid')}</small>}
    {error && <div role="alert">
      <div>{issues.length ? issues.map(job=><div key={job.target}>{job.target+' · '}{t(job.error)}</div>)
        : <>{target && target+' · '}{t(error)}</>}</div>
      <button type="button" disabled={!!pending} onClick={()=>change('refresh')}>{t(pending==='refresh'?'refreshing':'refresh')}</button>
    </div>}
  </section>
}
