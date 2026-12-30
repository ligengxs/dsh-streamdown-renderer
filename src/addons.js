import {useSyncExternalStore} from 'react'

import {versions,validName} from '../bundle/catalog.js'
export {validName}
export const recommended = [...versions.keys()]
const listeners = new Set()
const subscribe = fn=>{listeners.add(fn); return ()=>listeners.delete(fn)}
let state = {rows:[],plugins:{},active:[],selected:[],failed:[],issues:[],pending:'initial',error:''}
const snapshot = ()=>state
export const useAddons = ()=>useSyncExternalStore(subscribe,snapshot,snapshot)
function publish(patch) {
  state = {...state,issues:[],...patch}
  for (const notify of listeners) notify()
}

// Streamdown accepts one provider per built-in slot and multiple language renderers.
const wrappers = ['react.memo','react.forward_ref','react.lazy'].map(name=>Symbol.for(name))
export function adapt(module,name) {
  if (name==='@streamdown/math' && typeof module.createMathPlugin==='function') {
    const math = module.createMathPlugin({singleDollarTextMath:true})
    math.rehypePlugin[1].output = 'mathml'
    return ['math',math]
  }
  for (const plugin of [module,...Object.values(module)]) {
    if (!plugin) continue
    if (plugin.type==='cjk' && Array.isArray(plugin.remarkPlugins)) return ['cjk',plugin]
    if (plugin.type==='math' && plugin.remarkPlugin && plugin.rehypePlugin) return ['math',plugin]
    if (plugin.type==='diagram' && typeof plugin.getMermaid==='function' &&
        (plugin.language==null || typeof plugin.language==='string')) return ['mermaid',plugin]
    if (plugin.type==='code-highlighter' && typeof plugin.highlight==='function' &&
        typeof plugin.getThemes==='function' && typeof plugin.supportsLanguage==='function') return ['code',plugin]
    if (typeof plugin.component==='function' || wrappers.includes(plugin.component?.$$typeof)) {
      const languages = [plugin.language].flat()
      if (languages.length && languages.every(lang=>typeof lang==='string' && lang)) return ['renderers',plugin]
    }
  }
  if (typeof module.createMathPlugin==='function') {
    const math = module.createMathPlugin()
    if (math?.type==='math' && math.remarkPlugin && math.rehypePlugin) return ['math',math]
  }
  throw Error('unsupported')
}

const load = row=>require.async('./'+row.file)
export async function withTimeout(task) {
  let timer
  const timeout = new Promise((_,reject)=>{
    timer = setTimeout(()=>reject(Error('loadFailed')),15000)
  })
  try {return await Promise.race([task(),timeout])}
  finally {clearTimeout(timer)}
}
export async function activate(rows,enabled,loader=load) {
  const loadModule = row=>withTimeout(()=>loader(row))
  const plugins = {}
  const languages = new Set()
  const failed = []
  const active = []
  for (const file of new Set(enabled)) {
    const row = rows.find(item=>item.file===file)
    if (!row) continue
    try {
      if (row.unavailable) throw Error('loadFailed')
      const [slot,plugin] = row.name==='@streamdown/mermaid'
        ? ['mermaid',{language:'mermaid',getMermaid:async opts=>adapt(await loadModule(row))[1].getMermaid(opts)}]
        : adapt(await loadModule(row),row.name)
      if (slot!=='renderers' && plugins[slot]) throw Error('conflict')
      if (slot==='renderers' || slot==='mermaid') {
        const names = [plugin.language || 'mermaid'].flat().map(lang=>lang.toLowerCase())
        if (names.some(lang=>languages.has(lang))) throw Error('conflict')
        for (const lang of names) languages.add(lang)
      }
      if (slot==='renderers') (plugins.renderers??=[]).push(plugin)
      else plugins[slot] = plugin
      active.push(row.file)
    } catch (error) {
      failed.push({name:row.name,file,reason:['unsupported','conflict'].includes(error?.message)?error.message:'loadFailed'})
    }
  }
  return {plugins,active,failed}
}

async function request(action,name,file,selected) {
  const url = new URL('api/local-streamdown/addons',document.baseURI)
  const options = action ? {method:'POST',headers:{
    'X-Streamdown-Action':action,'X-Streamdown-Package':name,
    ...(file && {'X-Streamdown-File':file,'X-Streamdown-Selection':selected.join(',')})
  }} : {}
  let response
  try {
    response = await fetch(url,{...options,signal:AbortSignal.timeout(action?210000:15000)})
  } catch (error) {
    // The host can finish a job after a browser or proxy drops the POST.
    if (action) return request()
    throw error
  }
  return decodeList(response)
}

export async function decodeList(response) {
  if (response.status===401) throw Error('signIn')
  if (response.status===403) throw Error('forbidden')
  if (response.status===404) throw Error('noRoute')
  const data = await response.json()
  if (!response.ok) throw Error(data)
  if (!Array.isArray(data)) throw Error('offline')
  const pending = response.headers.get('X-Streamdown-Action')
  const target = response.headers.get('X-Streamdown-Package')
  const remote = ['install','uninstall'].includes(pending) && validName(target) ? {pending,target} : null
  return {rows:data,remote,readOnly:response.headers.get('X-Streamdown-Access')!=='write'}
}

let revision = 0
// Only unacknowledged requests in this page need a grace period. The host owns running jobs.
let jobs = []
const selection = rows=>rows.filter(row=>row.enabled).map(row=>row.file)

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
      if (!same || same.enabled!==row.enabled || latest.remote) return latest
      rows = latest.rows
    }
  }
}

export async function change(action,name,source={request,load}) {
  if (state.pending && state.pending!=='initial' && (action || (!state.remote && state.pending!=='restoring'))) return false
  const toggle = action==='toggle'
  const mutation = action==='install' || action==='uninstall'
  if ((mutation || toggle) && (state.readOnly || state.error==='offline')) return false
  const manual = action==='refresh'
  if (manual) {
    publish({pending:'refresh',issues:state.issues})
    jobs = jobs.filter(job=>!job.error)
    action = undefined
  }
  const current = ++revision
  const prior = jobs.filter(job=>job.error && (!mutation || job.target!==name))
  if (mutation) jobs = [{pending:action,target:name,confirmUntil:Date.now()+3000},...prior]
  if (action || (!state.ready && !state.remote && state.pending!=='refresh')) publish({pending:action||'initial',target:name,issues:prior,error:prior[0]?.error || ''})
  try {
    const row = toggle && state.rows.find(item=>item.name===name)
    if (toggle && !row) throw Error('stale')
    const result = toggle ? await setSwitch(row,source,current) : await source.request(action,name)
    if (current!==revision) return false
    const {rows,remote:reported,readOnly=false} = result
    const selected = selection(rows)
    const fulfilled = job=>rows.some(item=>item.name===job.target)===(job.pending==='install')
    const waiting = jobs.find(job=>!job.error && job.confirmUntil>Date.now() && !fulfilled(job))
    const operation = reported || waiting
    const remote = operation ? {...operation} : null
    const issues = jobs.filter(job=>job.target!==remote?.target && !fulfilled(job))
      .map(job=>({...job,error:job.error || job.pending+'Unconfirmed'}))
    jobs = remote ? [remote,...issues] : issues
    const rejected = toggle && !rows.some(item=>item.file===row.file && item.enabled===!row.enabled)
    const error = rejected ? 'saveFailed' : issues[0]?.error || ''
    const progress = {remote,pending:remote?.pending||'',target:remote?.target,issues,readOnly,error}
    if (!action && !manual && state.ready && !state.failed.length &&
        JSON.stringify(rows)===JSON.stringify(state.rows) && JSON.stringify(selected)===JSON.stringify(state.active)) {
      if (remote || state.pending || state.error || error || readOnly!==state.readOnly) publish(progress)
      return true
    }
    if (!toggle) publish({...progress,rows,selected,ready:true,pending:progress.pending || 'restoring'})
    const next = await activate(rows,selected,source.load)
    if (current!==revision) return false
    publish({...next,rows,selected,...progress,ready:true})
    return !rejected && (!mutation || (remote?.target!==name && fulfilled({pending:action,target:name})))
  } catch (err) {
    if (current!==revision) return false
    const error = /^(busy|stale|saveFailed|signIn|noRoute|forbidden|invalid|notFound|downloadTimeout|npmUnavailable|compileFailed|invalidRegistry|unsupported|conflict|loadFailed|installFailed|uninstallFailed)$/.test(err?.message)?err.message:'offline'
    if (error==='offline' && (mutation || state.remote || !state.ready)) {
      const retries = (state.remote?.retries || 0)+1
      const job = state.remote || jobs.find(item=>!item.error)
      if (job && retries<=3) {
        publish({target:job.target,pending:job.pending,remote:{...job,retries},error:'reconnecting'})
        return false
      }
    }
    if (mutation && error!=='offline') {
      jobs = prior
      if (['notFound','downloadTimeout','npmUnavailable','compileFailed','invalidRegistry','unsupported','installFailed','uninstallFailed'].includes(error)) {
        jobs = [{pending:action,target:name,error},...prior]
        publish({pending:'',remote:null,target:name,error,issues:jobs})
        return false
      }
    }
    publish({pending:'',remote:null,target:name || state.remote?.target,error})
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
  const refresh = ()=>change()
  const unsubscribe = enabled?.subscribe?.(refresh)
  window.addEventListener('focus',refresh)
  refresh()
  // DSH only pushes config to owners. Open panels also need package and job updates.
  let timer = setTimeout(async function tick() {
    const check = !state.pending && (state.readOnly || !unsubscribe || !state.ready || (panels && !state.error))
    if (!document.hidden && (state.remote || check)) await refresh()
    if (timer!=null) timer = setTimeout(tick,state.remote?1500:5000)
  },5000)
  return ()=>{
    revision++
    state = {...state,pending:'',remote:null,target:null}
    unsubscribe?.()
    window.removeEventListener('focus',refresh)
    clearTimeout(timer)
    timer = null
  }
}
