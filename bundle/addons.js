import {execFile} from 'node:child_process'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join,delimiter} from 'node:path'
import {existsSync} from 'node:fs'
import {promisify,stripVTControlCharacters} from 'node:util'
import {downloadErrors,isPackageAction,selection,validName,versions} from './catalog.js'
import {artifact,describe,storage,wrapAddon} from './storage.js'
import spec from './package.json' with {type:'json'}

const execute = promisify(execFile)

// The main client and downloaded chunks run in the same DSH module loader.
export async function compileBrowser(entry,options) {
  const {build} = await import('esbuild')
  const result = await build({
    ...options, entryPoints:[entry], bundle:true, write:false, minify:true, format:'cjs',
    platform:'browser',target:'es2022',external:['react','react-dom'],
    legalComments:'inline',metafile:true,define:{'process.env.NODE_ENV':'"production"'}
  })
  const imports = Object.values(result.metafile.outputs).flatMap(output=>output.imports.map(item=>item.path))
  if (result.outputFiles.length!==1 || imports.some(id=>!['react','react/jsx-runtime','react-dom'].includes(id)))
    throw Error('unsupported')
  return {code:result.outputFiles[0].text,inputs:Object.keys(result.metafile.inputs),imports:[...new Set(imports)]}
}

// Only the compiled browser module survives installation. Never import npm code in the Host.
export async function compileAddon(name, directory) {
  const meta = JSON.parse(await readFile(join(directory,'node_modules',name,'package.json'),'utf8'))
  const file = 'client.addon-'+name.slice('@streamdown/'.length)+'_'+meta.version+'_'+randomUUID().replaceAll('-','')+'.js'
  if (meta.name!==name || !artifact.test(file)) throw Error('invalid')
  const {code} = await compileBrowser(name,{absWorkingDir:directory,logLevel:'silent'})
  return {file,source:wrapAddon(file,code)}
}

export function registryArgs(registry='') {
  const value = registry.trim()
  if (!value) return [] // Let npm resolve both user settings and its built-in default.
  const url = URL.parse(value)
  if (!url || !/^https?:\/\/[^/]/i.test(value) || /[\s\\?#]/.test(value) ||
      url.username || url.password || value.split('/')[2].includes('@'))
    throw Error('invalidRegistry')
  const base = url.href.endsWith('/') ? url.href : url.href+'/'
  return ['--registry='+base,'--@streamdown:registry='+base]
}

// Spawn npm without a shell, including on Windows where npm.cmd needs cmd.exe.
export function npmCommand(args) {
  if (process.platform!=='win32') return ['npm',args]
  const cli = (process.env.PATH || '').split(delimiter)
    .filter(Boolean).map(dir=>join(dir,'node_modules/npm/bin/npm-cli.js')).find(path=>existsSync(path))
  if (!cli) throw Error('npmUnavailable')
  return [process.execPath,[cli,...args]]
}

// Never forward execFile's command, stderr or registry details to the client.
export function npmError(err) {
  if (['ENOENT','EACCES','EPERM','ENOEXEC'].includes(err.code)) return 'npmUnavailable'
  if (err.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'installFailed'
  const output = stripVTControlCharacters(err.stderr || '')
  const code = output.match(/^npm (?:error|ERR!) code (\S+)/im)?.[1] || err.code
  if (code==='E404' || code==='ETARGET') return 'notFound'
  if (err.killed || ['ETIMEDOUT','ESOCKETTIMEDOUT','ERR_SOCKET_TIMEOUT','FETCH_TIMEOUT'].includes(code) ||
      /(?:network|request|response|fetch) timeout|timed out/i.test(output)) return 'downloadTimeout'
  return 'installFailed'
}

export async function download(name,registry) {
  if (!validName(name)) throw Error('invalid')
  const flags = registryArgs(registry)
  const cwd = await mkdtemp(join(tmpdir(),'dsh-streamdown-'))
  try {
    const dependencies = {[name]:versions.get(name) ?? 'latest'}
    await writeFile(join(cwd,'package.json'), JSON.stringify({private:true,dependencies}))
    // Keep error codes available even with a silent or customized user config.
    const [command,args] = npmCommand(['install','--ignore-scripts','--no-audit','--no-fund','--no-package-lock',
      '--loglevel=error','--no-color','--heading=npm','--no-json','--logs-max=0',
      '--workspaces=false',...(versions.has(name)?['--prefer-offline']:[]),'--fetch-retries=1',...flags])
    try {
      await execute(command,args,{cwd,timeout:180000,windowsHide:true})
    } catch (err) {throw Error(npmError(err))}
    try {return await compileAddon(name,cwd)}
    catch {throw Error('compileFailed')}
  } finally {
    await rm(cwd,{recursive:true,force:true,maxRetries:3})
  }
}

// The browser previews a specific file and selection. A stale tab must not
// activate a replacement or overwrite a concurrent choice.
function planSelection(action,name,file,expected,rows,saved) {
  const target = rows.find(row=>row.name===name && row.file===file)
  if (action!=='uninstall' && !target) return {error:'stale'}
  // Also remove absent IDs so that rollback cannot revive an older version.
  const enabled = saved.filter(id=>describe(id)?.name!==name)
  if (action==='enable') {
    if (target.unavailable) return {error:'loadFailed'}
    if (target.enabled && enabled.length+1===saved.length) return {}
    if (!target.enabled && expected!==selection(rows).join(',')) return {error:'stale'}
    enabled.push(file)
  } else if (enabled.length===saved.length) return {}
  return {enabled}
}

export function manager(directory, install=download, switches, store=storage(directory)) {
  // The previous instance can still be downloading when the route is remounted.
  const operations = globalThis[Symbol.for(spec.name+'/operations')] ??= new Map()
  const {root} = store
  async function list() {
    const rows = await store.list()
    const enabled = new Set(switches?.read())
    return rows.map(row=>({...row,enabled:enabled.has(row.file)}))
  }
  return async function handle(req,res,peer) {
    const owner = peer?.principal?.kind==='owner'
    function send(status,data,current) {
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',
        'X-Streamdown-Access':owner?'write':'read',...current})
      res.end(JSON.stringify(data))
    }
    if (!peer?.principal || (!owner && req.method!=='GET')) return send(403,'forbidden')
    if (req.method==='GET') {
      const current = operations.get(root)
      try {return send(200,await list(),current)}
      catch {return send(500,'offline')}
    }
    const {'x-streamdown-action':action,'x-streamdown-package':name,
      'x-streamdown-file':file,'x-streamdown-selection':expected='','sec-fetch-site':site} = req.headers
    const switching = action==='enable' || action==='disable'
    if (req.method!=='POST' || !(switching || isPackageAction(action)) ||
        !validName(name) || (switching && !file)) return send(400,'invalid')
    if (site && site!=='same-origin') return send(403,'forbidden')
    if (operations.has(root)) return send(409,'busy')
    operations.set(root,{'X-Streamdown-Action':action,'X-Streamdown-Package':name})
    try {
      const rows = await list()
      const installed = rows.filter(row=>row.name===name)
      if (action==='install') {
        if (!installed.length) await store.install(name,await install(name))
      } else {
        const {enabled,error} = planSelection(action,name,file,expected,rows,switches?.read() ?? [])
        if (error) return send(409,error)
        if (enabled) {
          try {await switches.save(enabled)}
          catch {return send(500,'saveFailed')}
        }
        if (action==='uninstall') await store.remove(installed)
        else if (!enabled) return send(200,rows)
      }
      send(200,await list())
    } catch (err) {
      if (action==='install' && downloadErrors.includes(err?.message)) return send(500,err.message)
      send(500,switching?'saveFailed':action+'Failed')
    } finally {operations.delete(root)}
  }
}
