// Streamdown accepts one provider per built-in slot and multiple language renderers.
const wrappers = ['react.memo','react.forward_ref','react.lazy'].map(name=>Symbol.for(name))
function adapt(module,name) {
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

export function languagesFor(plugin) {
  return [plugin.language || 'mermaid'].flat().map(lang=>lang.toLowerCase())
}

export async function activate(rows,enabled,loader=load) {
  const byFile = new Map(rows.map(row=>[row.file,row]))
  const loadModule = row=>withTimeout(()=>loader(row))
  const plugins = {}
  const languages = new Set()
  const failed = []
  const active = []
  for (const file of new Set(enabled)) {
    const row = byFile.get(file)
    if (!row) continue
    try {
      if (row.unavailable) throw Error('loadFailed')
      const [slot,plugin] = row.name==='@streamdown/mermaid'
        ? ['mermaid',{language:'mermaid',getMermaid:async opts=>adapt(await loadModule(row))[1].getMermaid(opts)}]
        : adapt(await loadModule(row),row.name)
      if (slot!=='renderers' && plugins[slot]) throw Error('conflict')
      if (slot==='renderers' || slot==='mermaid') {
        const names = languagesFor(plugin)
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
