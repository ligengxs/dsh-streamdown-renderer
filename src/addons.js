import {useSyncExternalStore} from 'react'
import {downloadErrors,isPackageAction,selection,versions} from '../bundle/catalog.js'
import {addonURL,request} from './addon-api.js'
import {activate} from './plugins.js'

export const recommended = [...versions.keys()]
const listeners = new Set()
const subscribe = fn=>{listeners.add(fn); return ()=>listeners.delete(fn)}
const initial = {
  rows:[],selected:[],rendering:{plugins:{},active:[],failed:[]},
  issues:[],remote:null,pending:'initial',error:'',ready:false,readOnly:false
}
let state = initial
const snapshot = ()=>state
const rendering = ()=>state.rendering
export const useAddons = ()=>useSyncExternalStore(subscribe,snapshot,snapshot)
export const useRendering = ()=>useSyncExternalStore(subscribe,rendering,rendering)

function replaceState(next) {
  state = next
  for (const notify of listeners) notify()
}
const publish = patch=>replaceState({...state,...patch})

let revision = 0
let endpoint
let inFlight = null

async function setSwitch(row,source,current) {
  const action = row.enabled ? 'disable' : 'enable'
  let rows = state.rows
  for (let attempt=0;attempt<2;attempt++) {
    const selected = selection(rows)
    if (action==='enable') {
      // Validate untrusted modules in the browser, never in the Host.
      const preview = await activate(rows,[...selected,row.file],source.load)
      if (current!==revision) return
      const failure = preview.failed.find(item=>item.file===row.file)
      if (failure) throw Error(failure.reason)
    }
    try {
      return await source.request(action,row.name,row.file,selected)
    } catch (err) {
      if (err.message!=='stale' || attempt) throw err
      const latest = await source.request()
      if (current!==revision) return
      const same = latest.rows.find(item=>item.file===row.file)
      if (!same || same.enabled!==row.enabled || latest.remote || latest.readOnly) return latest
      rows = latest.rows
    }
  }
}

const packageErrors = new Set([...downloadErrors,'unsupported','installFailed','uninstallFailed'])
const knownErrors = new Set([...packageErrors,'busy','stale','saveFailed','signIn','noRoute','forbidden',
  'invalid','conflict','loadFailed'])

function fulfilled(rows,job) {
  return rows.some(row=>row.name===job.target)===(job.pending==='install')
}

// A dropped POST may precede the first host progress report. Once reported,
// the host owns the job and the local confirmation deadline no longer applies.
function reconcile({rows,remote:reported,readOnly=false},job,issues) {
  const waiting = job?.confirmUntil>Date.now() && !fulfilled(rows,job)
  const current = reported || (waiting && job)
  const remote = current ? {...current,retries:0} : null
  if (job && job.target!==remote?.target && !fulfilled(rows,job)) {
    issues = [{pending:job.pending,target:job.target,error:job.pending+'Unconfirmed'},...issues]
  }
  issues = issues.filter(issue=>issue.target!==remote?.target && !fulfilled(rows,issue))
  return {
    remote,pending:remote?.pending || '',target:remote?.target,readOnly,
    issues,error:issues[0]?.error || ''
  }
}

function failure(err,job,issues,mutation,name) {
  const error = knownErrors.has(err?.message) ? err.message : 'offline'
  if (error==='offline' && job && (mutation || state.pending)) {
    const retries = (job.retries || 0)+1
    if (retries<=3) return {
      pending:job.pending,target:job.target,remote:{...job,retries},issues,error:'reconnecting'
    }
  }
  if (mutation && packageErrors.has(error)) issues = [{pending:job.pending,target:name,error},...issues]
  // Keep unresolved work across access interruptions for the next successful read.
  const remote = mutation && error!=='offline' ? null : job
  return {pending:'',target:name || job?.target,remote,issues,error}
}

// Inventory changes do not invalidate a loaded file ID. An unavailable script does,
// even when a second poll arrives before the previous activation finishes.
function canReuse(rows,selected) {
  const {active,failed} = state.rendering
  return !failed.length && selected.length===active.length &&
    selected.every((file,i)=>file===active[i]) && !rows.some(row=>row.enabled && row.unavailable)
}

function allowed(action) {
  const {pending,remote,readOnly,error} = state
  if (pending && pending!=='initial') return !action && (pending==='restoring' || !!remote)
  if (!action || action==='refresh') return true
  return !readOnly && error!=='offline'
}

export async function change(action,name,source={request}) {
  if (!allowed(action)) return false
  const current = ++revision
  const manual = action==='refresh'
  const mutation = isPackageAction(action)
  const toggle = action==='toggle'
  const row = toggle && state.rows.find(item=>item.name===name)
  const job = mutation ? {pending:action,target:name,confirmUntil:Date.now()+3000} : state.remote
  const issues = manual ? [] : mutation ? state.issues.filter(issue=>issue.target!==name) : state.issues

  // Keep the job private while an action blocks polling. Cleanup can hand it
  // back to the next watcher without restarting the confirmation window.
  if (action) inFlight = job
  if (manual) publish({pending:'refresh',remote:null})
  else if (action) publish({pending:action,target:name,remote:null,issues,error:issues[0]?.error || ''})

  try {
    if (toggle && !row) throw Error('stale')
    const result = toggle ? await setSwitch(row,source,current) : await source.request(manual?undefined:action,name)
    if (current!==revision) return false
    const {rows} = result
    const selected = selection(rows)
    const progress = reconcile(result,job,issues)
    // Toggles keep the switch locked until activation, even after a stale retry saw a host job.
    inFlight = toggle ? progress.remote : null
    const rejected = toggle && !rows.some(item=>item.file===row.file && item.enabled===!row.enabled)
    if (rejected) progress.error = 'saveFailed'
    const next = {...progress,rows,selected,ready:true}

    if (!action && state.ready && canReuse(rows,selected)) {
      if (progress.remote || state.pending || state.error || progress.error || progress.readOnly!==state.readOnly ||
          JSON.stringify(rows)!==JSON.stringify(state.rows)) publish(next)
      return true
    }
    if (!toggle) publish({...next,pending:progress.pending || 'restoring'})
    const rendering = await activate(rows,selected,source.load)
    if (current!==revision) return false
    inFlight = null
    publish({...next,rendering})
    return !rejected && (!mutation || (progress.remote?.target!==name && fulfilled(rows,job)))
  } catch (err) {
    if (current!==revision) return false
    inFlight = null
    publish(failure(err,job,issues,mutation,name))
    return false
  }
}

let panels = 0
export function watchPanel() {
  panels++
  change()
  return ()=>{panels--}
}

export function watchFeatures(enabled) {
  const url = globalThis.document?.baseURI && addonURL().href
  if (endpoint!==url && state!==initial) replaceState(initial)
  endpoint = url
  const refresh = ()=>change()
  const unsubscribe = enabled?.subscribe?.(refresh)
  window.addEventListener('focus',refresh)
  refresh()
  // DSH only pushes config to owners. Open panels also need package and job updates.
  let timer = setTimeout(async function tick() {
    const check = !state.pending && (state.readOnly || !unsubscribe || !state.ready || (panels && !state.error))
    if (!document.hidden && ((state.pending && state.remote) || check)) await refresh()
    if (timer!=null) timer = setTimeout(tick,state.pending && state.remote?1500:5000)
  },5000)
  return ()=>{
    revision++
    const remote = inFlight || state.remote
    inFlight = null
    state = {...state,remote,pending:state.pending && remote ? remote.pending : '',target:remote?.target}
    unsubscribe?.()
    window.removeEventListener('focus',refresh)
    clearTimeout(timer)
    timer = null
  }
}
