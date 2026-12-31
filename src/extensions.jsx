import React, {useEffect,useState} from 'react'
import {isPackageAction,validName} from '../bundle/catalog.js'
import {change,recommended,useAddons,watchPanel} from './addons.js'
import css from './extensions.css'

export function Extensions({t}) {
  const {rows,rendering:{failed},pending,target,error,issues,readOnly,ready} = useAddons()
  const [adding,setAdding] = useState(false)
  const [custom,setCustom] = useState('')
  const [submitted,setSubmitted] = useState('')
  useEffect(watchPanel,[])
  const installed = new Map(rows.map(row=>[row.name,row]))
  const names = new Set([...recommended,...installed.keys()])
  const changing = isPackageAction(pending)
  if (changing) names.add(target)
  const value = custom.trim()
  const name = value.includes('/') ? value : '@streamdown/'+value
  const valid = validName(name)
  const duplicate = installed.has(name)
  const disabled = !!pending || !ready || readOnly || ['forbidden','signIn','noRoute','offline'].includes(error)
  const scopeLabel = t(readOnly?'forbidden':'scope')
  useEffect(()=>{
    if (submitted===name && duplicate) {
      setAdding(false)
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
  return <section className="sdr-extensions" aria-label={t('options')} aria-busy={!!pending}>
    <style>{css}</style>
    <div className="sdr-line">
      <h3>{t('options')}</h3>
      {readOnly ? <small>{scopeLabel}</small> :
        <button type="button" className="sdr-add" title={scopeLabel} aria-expanded={adding} onClick={()=>setAdding(!adding)}>
          <span aria-hidden="true">{adding?'−':'+'}</span>{t(adding?'collapse':'add')}
        </button>}
    </div>
    {adding && !readOnly && <form onSubmit={submit}>
      <label>{t('custom')}<input type="text" placeholder="@streamdown/code"
        autoComplete="off" spellCheck={false} value={custom} disabled={disabled}
        onChange={event=>{setSubmitted('');setCustom(event.target.value)}}/></label>
      <button type="submit" data-action="install" title={scopeLabel} disabled={disabled || !valid || duplicate}>{t('install')}</button>
      <small>{t('trust')}</small>
      {value && submitted!==name && (!valid || duplicate) && <small role="status">{t(duplicate?'duplicate':'invalid')}</small>}
    </form>}
    {pending==='restoring' && <small role="status">{t('restoring')}</small>}
    {!ready && pending==='initial' && <small role="status">{t('loadingList')}</small>}
    <ul className="sdr-list">
      {[...names].map(pkg=>{
        const row = installed.get(pkg)
        const [scope,id] = pkg.split('/')
        const enabled = !!row?.enabled
        const reason = row?.unavailable ? 'loadFailed' : failed.find(item=>item.name===pkg)?.reason
        const action = row ? 'uninstall' : 'install'
        const switching = target===pkg && pending==='toggle'
        const updating = changing && target===pkg
        const label = t(updating ? pending+'ing' : action)
        return <li key={pkg}>
          <span className="sdr-name" title={row?.version ? pkg+' · v'+row.version : pkg}>
            <span className="sdr-scope">{scope}/</span>{id}
          </span>
          <button type="button" data-action={action} disabled={disabled}
            aria-label={label+' '+pkg} title={scopeLabel} onClick={()=>change(action,pkg)}>{label}</button>
          <button type="button" role="switch" aria-checked={enabled}
            disabled={!row || (row.unavailable && !enabled) || (!switching && disabled)} aria-disabled={switching || undefined}
            aria-label={t('enable')+' '+pkg} title={scopeLabel} onClick={()=>!switching && change('toggle',pkg)}/>
          {(updating || switching) && <progress aria-label={(switching?t(enabled?'disabling':'enabling'):label)+' '+pkg}/>}
          {reason && <small role="alert">{t(reason)}</small>}
        </li>
      })}
    </ul>
    {error && <div className="sdr-line" role="alert">
      <div>{issues[0]?.error===error ? issues.map(job=><div key={job.target}>
        {job.target+' · '}{t(job.error)}
        {job.pending==='install' && !readOnly && !installed.has(job.target) &&
          <button type="button" disabled={disabled} aria-label={t('retry')+' '+job.target}
            onClick={()=>change('install',job.target)}>{t('retry')}</button>}
      </div>)
        : <>{target && target+' · '}{t(error)}</>}</div>
      <button type="button" disabled={!!pending} onClick={()=>change('refresh')}>{t(pending==='refresh'?'refreshing':'refresh')}</button>
    </div>}
  </section>
}
