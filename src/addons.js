import {useSyncExternalStore} from 'react'

import {versions,validName} from '../bundle/catalog.js'
export {validName}
export const recommended = [...versions.keys()]
const key = 'local-streamdown:enabled'
const listeners = new Set()
const subscribe = fn=>{listeners.add(fn); return ()=>listeners.delete(fn)}
let state = {rows:[],plugins:{},active:[],pending:'initial',error:''}
const snapshot = ()=>state
export const useAddons = ()=>useSyncExternalStore(subscribe,snapshot,snapshot)
function publish(patch) {
  state = {...state,...patch}
  for (const notify of listeners) notify()
}

// Streamdown accepts one provider per built-in slot and multiple language renderers.
export function adapt(module) {
  if (typeof module.createMathPlugin==='function') {
    const math = module.createMathPlugin({singleDollarTextMath:true})
    math.rehypePlugin[1].output = 'mathml'
    return ['math',math]
  }
  for (const plugin of Object.values(module)) {
    if (!plugin) continue
    if (plugin.type==='cjk' && Array.isArray(plugin.remarkPlugins)) return ['cjk',plugin]
    if (plugin.type==='math' && plugin.remarkPlugin && plugin.rehypePlugin) return ['math',plugin]
    if (plugin.type==='diagram' && typeof plugin.getMermaid==='function') return ['mermaid',plugin]
    if (plugin.type==='code-highlighter' && typeof plugin.highlight==='function' &&
        typeof plugin.getThemes==='function' && typeof plugin.supportsLanguage==='function') return ['code',plugin]
    if (plugin.language && typeof plugin.component==='function') return ['renderers',plugin]
  }
  throw Error('unsupported')
}

const load = row=>require.async('./'+row.file)
export async function activate(rows,enabled,loader=load) {
  const plugins = {}
  const failed = []
  const active = []
  for (const file of new Set(enabled)) {
    const row = rows.find(item=>item.file===file)
    if (!row) continue
    try {
      const [slot,plugin] = row.name==='@streamdown/mermaid'
        ? ['mermaid',{getMermaid:async opts=>adapt(await loader(row))[1].getMermaid(opts)}]
        : adapt(await loader(row))
      if (slot==='renderers') (plugins.renderers??=[]).push(plugin)
      else if (plugins[slot]) throw Error('conflict')
      else plugins[slot] = plugin
      active.push(row.file)
    } catch (error) {
      failed.push({name:row.name,reason:['unsupported','conflict'].includes(error?.message)?error.message:'loadFailed'})
    }
  }
  return {plugins,active,failed}
}

async function request(action,name) {
  const url = new URL('api/local-streamdown/addons',document.baseURI)
  const response = await fetch(url,action ? {method:'POST',headers:{
    'X-Streamdown-Action':action,'X-Streamdown-Package':name
  }} : {})
  return decodeList(response)
}

export async function decodeList(response) {
  if (response.status===403) throw Error('forbidden')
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
export async function change(action,name,source={request,load}) {
  // A page refresh must not supersede an in-flight local POST.
  if (state.pending && state.pending!=='initial' && (!state.remote || action)) return false
  const current = ++revision
  if (action || !state.ready) publish({pending:action||'initial',target:name,error:''})
  try {
    const toggle = action==='toggle'
    const {rows,remote} = toggle ? {rows:state.rows} : await source.request(action,name)
    if (current!==revision) return
    let enabled = read()
    if (toggle) {
      const {file} = rows.find(row=>row.name===name)
      enabled = state.active.includes(file) ? enabled.filter(id=>id!==file) : [...enabled,file]
    }
    const progress = {remote,pending:remote?.pending||'',target:remote?.target}
    let error = ''
    if (state.remote && !remote) {
      const installed = rows.some(row=>row.name===state.remote.target)
      if (installed!==(state.remote.pending==='install')) error = state.remote.pending+'Failed'
    }
    if (!action && state.ready && !state.failed.length && JSON.stringify(rows)===JSON.stringify(state.rows) &&
        JSON.stringify(enabled)===JSON.stringify(state.active)) {
      if (remote || state.pending || state.error) publish({...progress,error})
      return true
    }
    const next = await activate(rows,enabled,source.load)
    if (current!==revision) return
    if (action) {
      preferences = next.active
      try {localStorage.setItem(key,JSON.stringify(preferences))}
      catch {temporary=true;error='temporary'}
    }
    publish({...next,rows,...progress,error,ready:true})
    return true
  } catch (err) {
    if (current===revision) publish({pending:'',remote:null,target:null,error: /^(busy|forbidden|invalid|notFound|unsupported|installFailed|uninstallFailed)$/.test(err.message)?err.message:'offline'})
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
