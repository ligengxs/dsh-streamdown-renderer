import {useSyncExternalStore} from 'react'

import {versions,validName} from '../bundle/catalog.js'
export {validName}
export const recommended = [...versions.keys()]
const key = 'local-streamdown:enabled'
const listeners = new Set()
const subscribe = fn=>{listeners.add(fn); return ()=>listeners.delete(fn)}
let state = {rows:[],plugins:{},active:[],selected:[],failed:[],issues:[],pending:'initial',error:''}
const snapshot = ()=>state
export const useAddons = ()=>useSyncExternalStore(subscribe,snapshot,snapshot)
function publish(patch) {
  state = {...state,temporary,issues:[],...patch}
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

async function request(action,name) {
  const url = new URL('api/local-streamdown/addons',document.baseURI)
  const options = action ? {method:'POST',headers:{
    'X-Streamdown-Action':action,'X-Streamdown-Package':name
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
  return {rows:data,remote}
}

let revision = 0
let preferences = []
let temporary = false
function read() {
  if (temporary) return preferences
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (Array.isArray(saved)) return saved
    return []
  } catch {return preferences}
}

// Remember unresolved outcomes per tab. Only the host can report a running job.
const jobKey = 'local-streamdown:operation'
let remembered
function jobs() {
  if (remembered) return remembered
  try {
    const saved = JSON.parse(sessionStorage.getItem(jobKey) || '[]')
    remembered = [saved].flat().filter(job=>validName(job?.target) && ['install','uninstall'].includes(job.pending))
  } catch {remembered=[]}
  return remembered
}
function remember(...items) {
  remembered = items
  try {
    if (items.length) sessionStorage.setItem(jobKey,JSON.stringify(items))
    else sessionStorage.removeItem(jobKey)
  } catch {} // In-memory fallback when browser storage is disabled.
}

export async function change(action,name,source={request,load}) {
  // A page refresh must not supersede an in-flight local POST.
  if (state.pending && state.pending!=='initial' && (action || (!state.remote && state.pending!=='restoring'))) return false
  if (action==='refresh') {
    publish({pending:'refresh',issues:state.issues})
    remember(...jobs().filter(job=>!job.error))
    action = undefined
  }
  const current = ++revision
  const toggle = action==='toggle'
  const offline = toggle && state.error==='offline'
  const mutation = action==='install' || action==='uninstall'
  const prior = jobs().filter(job=>job.error && (!mutation || job.target!==name))
  if (mutation) remember({pending:action,target:name,confirmUntil:Date.now()+3000},...prior)
  if (action || (!state.ready && !state.remote && state.pending!=='refresh')) publish({pending:action||'initial',target:name,issues:prior,error:prior[0]?.error || ''})
  try {
    const {rows,remote:reported} = toggle ? {rows:state.rows} : await source.request(action,name)
    if (current!==revision) return
    const file = toggle && rows.find(row=>row.name===name)?.file
    if (toggle && !file) throw Error('offline')
    const disabling = toggle && state.selected.includes(file)
    function selection(saved) {
      const enabled = saved.filter(id=>id!==file && rows.some(row=>row.file===id))
      if (!toggle || disabling) return enabled
      // Existing active providers keep their slots. A new choice outranks unavailable ones.
      const active = id=>state.active.includes(id) || !state.selected.includes(id)
      return [...enabled.filter(active),file,...enabled.filter(id=>!active(id))]
    }
    const previousRows = state.rows
    let selected = read()
    let enabled = selection(selected)
    // A different tab may start another job between polls. Keep unacknowledged failures.
    const fulfilled = job=>rows.some(row=>row.name===job.target)===(job.pending==='install')
    // A reload GET can reach the host before the POST. Allow two poll intervals without resubmitting.
    const waiting = !toggle && jobs().find(job=>!job.error && job.confirmUntil>Date.now() && !fulfilled(job))
    // A new snapshot also re-arms the panel's one-shot poll timer.
    const operation = reported || waiting
    const remote = operation ? {...operation} : null
    const issues = offline ? [] : jobs().filter(job=>job.target!==remote?.target && !fulfilled(job))
      .map(job=>({...job,error:job.error || job.pending+'Unconfirmed'}))
    if (remote) remember(remote,...issues)
    else if (!toggle && jobs().length) remember(...issues)
    const progress = {remote,pending:remote?.pending||'',target:remote?.target,issues}
    const error = offline ? 'offline' : issues[0]?.error || ''
    if (!action && state.ready && !state.failed.length && JSON.stringify(rows)===JSON.stringify(state.rows) &&
        JSON.stringify(enabled)===JSON.stringify(state.active)) {
      if (remote || state.pending || state.error || error) publish({...progress,error,selected:enabled})
      return true
    }
    // The host has answered. Loading a renderer must not delay the list or its poll timer.
    if (!toggle) publish({...progress,rows,error,ready:true,pending:progress.pending || 'restoring'})
    let next
    for (;;) {
      next = await activate(rows,enabled,source.load)
      if (current!==revision) return
      // A different tab can save its switches while this module is loading.
      const latest = read()
      if (JSON.stringify(latest)===JSON.stringify(selected)) break
      selected = latest
      enabled = selection(selected)
    }
    // Keep prior choices on transient errors. A recovered, superseded provider stays off.
    const conflicts = new Set(next.failed.filter(f=>f.reason==='conflict').map(f=>f.file))
    const unavailable = next.failed.filter(f=>f.reason!=='conflict' && f.file!==file)
    const choices = [...next.active,...unavailable.map(f=>f.file)]
    if (action==='uninstall' || (toggle && (disabling || next.active.includes(file))) ||
        selected.some(id=>conflicts.has(id))) {
      // A newly installed file may be known only to the other tab.
      const unseen = selected.filter(id=>!rows.some(row=>row.file===id) && !previousRows.some(row=>row.file===id))
      preferences = [...choices,...unseen]
      try {localStorage.setItem(key,JSON.stringify(preferences))}
      catch {temporary=true}
    }
    publish({...next,rows,selected:choices,...progress,error,ready:true})
    return !mutation || (remote?.target!==name && fulfilled({pending:action,target:name}))
  } catch (err) {
    if (current!==revision) return false
    const error = /^(busy|signIn|noRoute|forbidden|invalid|notFound|unsupported|installFailed|uninstallFailed)$/.test(err?.message)?err.message:'offline'
    if (error==='offline' && (mutation || state.remote || !state.ready)) {
      const retries = (state.remote?.retries || 0)+1
      const job = state.remote || jobs().find(item=>!item.error)
      if (job && retries<=3) {
        publish({target:job.target,pending:job.pending,remote:{...job,retries},error:'reconnecting'})
        return false
      }
    }
    if (mutation && error!=='offline') {
      const failed = ['notFound','unsupported','installFailed','uninstallFailed'].includes(error)
      if (failed) {
        const issues = [{pending:action,target:name,error},...prior]
        remember(...issues)
        publish({pending:'',remote:null,target:name,error,issues})
        return false
      }
      remember(...prior)
    }
    publish({pending:'',remote:null,target:name || state.remote?.target,error})
    return false
  }
}

export function watchFeatures() {
  change()
  const refresh = event=>{
    if (event.type==='focus' || event.key===key || event.key===null) change()
  }
  window.addEventListener('focus',refresh)
  window.addEventListener('storage',refresh)
  return ()=>{
    revision++
    state = {...state,pending:'',remote:null,target:null}
    window.removeEventListener('focus',refresh)
    window.removeEventListener('storage',refresh)
  }
}
