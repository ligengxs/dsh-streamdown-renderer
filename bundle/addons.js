import {execFile} from 'node:child_process'
import {mkdtemp,rename, readFile, readdir, rm, unlink, writeFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join,delimiter,resolve} from 'node:path'
import {existsSync} from 'node:fs'
import {promisify} from 'node:util'
import {versions,validName} from './catalog.js'
import spec from './package.json' with {type:'json'}

const execute = promisify(execFile)
// SemVer cannot contain underscores. The old dot separator was ambiguous in package names.
const artifact = /^client\.addon-([a-z0-9_.-]+)_(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)_[a-f0-9]{32}\.js$/
const legacyArtifact = /^client\.addon-([a-z0-9_.-]+?)\.(\d+\.\d+\.\d+(?:-[\w.-]+)?)\.([a-f0-9]{32})\.js$/
const registry = 'https://registry.npmjs.org/'

// Only the compiled browser module survives installation. Never import npm code in the Host.
export async function compileAddon(name, directory) {
  const {build} = await import('esbuild')
  const meta = JSON.parse(await readFile(join(directory,'node_modules',name,'package.json'),'utf8'))
  const file = 'client.addon-'+name.slice(12)+'_'+meta.version+'_'+randomUUID().replaceAll('-','')+'.js'
  if (meta.name!==name || !artifact.test(file)) throw Error('invalid')
  const result = await build({
    absWorkingDir:directory, entryPoints:[name], bundle:true, write:false, minify:true,
    format:'cjs', platform:'browser',target:'es2022',external:['react','react-dom'],
    legalComments:'inline',logLevel:'silent',metafile:true,
    define:{'process.env.NODE_ENV':'"production"'}
  })
  const imports = Object.values(result.metafile.outputs).flatMap(o=>o.imports)
  if (result.outputFiles.length!==1 || imports.some(i=>!['react','react/jsx-runtime','react-dom'].includes(i.path)))
    throw Error('unsupported')
  const source = 'window.__ModuleLoader__.load({id:'+JSON.stringify(spec.name)+',chunk:'+JSON.stringify(file)+
    ',factory(require){const module={exports:{}}; (function(module,exports,require){\n'+
    result.outputFiles[0].text+'\n})(module,module.exports,require);return module.exports}});\n'
  return {file,source}
}

export async function download(name) {
  if (!validName(name)) throw Error('invalid')
  const cwd = await mkdtemp(join(tmpdir(),'dsh-streamdown-'))
  try {
    const dependencies = {[name]:versions.get(name) ?? 'latest'}
    await writeFile(join(cwd,'package.json'), JSON.stringify({private:true,dependencies}))
    // Run npm directly so a timeout also terminates the install on Windows.
    const args = ['install','--ignore-scripts','--no-audit','--no-fund','--no-package-lock',
      '--workspaces=false',...(versions.has(name)?['--prefer-offline']:[]),'--fetch-retries=1','--registry='+registry,'--@streamdown:registry='+registry]
    const cli = process.platform==='win32' && process.env.PATH.split(delimiter)
      .map(dir=>join(dir,'node_modules/npm/bin/npm-cli.js')).find(path=>existsSync(path))
    if (process.platform==='win32' && !cli) throw Error('npm')
    await execute(cli?process.execPath:'npm',cli?[cli,...args]:args,{cwd,timeout:180000,windowsHide:true})
    return await compileAddon(name,cwd)
  } finally {
    await rm(cwd,{recursive:true,force:true,maxRetries:3})
  }
}

// A route can be registered again while the previous instance is still downloading.
const operations = globalThis[Symbol.for(spec.name+'/operations')] ??= new Map()
export function manager(directory, install=download, switches) {
  const root = resolve(directory)
  async function list() {
    const rows = []
    const enabled = new Set(switches?.read())
    for (const file of await readdir(directory)) {
      const match = artifact.exec(file) || legacyArtifact.exec(file)
      if (match) rows.push({name:'@streamdown/'+match[1],version:match[2],file,enabled:enabled.has(file)})
    }
    return rows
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
    const action = req.headers['x-streamdown-action']
    const name = req.headers['x-streamdown-package']
    const switching = action==='enable' || action==='disable'
    if (req.method!=='POST' || !(switching || action==='install' || action==='uninstall') ||
        !validName(name) || (switching && !req.headers['x-streamdown-file'])) return send(400,'invalid')
    if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin') return send(403,'forbidden')
    if (operations.has(root)) return send(409,'busy')
    operations.set(root,{'X-Streamdown-Action':action,'X-Streamdown-Package':name})
    try {
      const rows = await list()
      const installed = rows.filter(row=>row.name===name)
      if (switching || action==='uninstall') {
        // A reinstalled package gets a new file. Stale windows must not enable its replacement.
        const file = req.headers['x-streamdown-file']
        if (switching && !installed.some(row=>row.file===file)) return send(409,'stale')
        const selected = rows.filter(row=>row.enabled).map(row=>row.file)
        const enabled = selected.filter(id=>!installed.some(row=>row.file===id))
        if (action==='enable') {
          if (selected.includes(file)) return send(200,rows)
          if ((req.headers['x-streamdown-selection'] || '')!==selected.join(',')) return send(409,'stale')
          enabled.push(file)
        }
        if (action==='enable' || enabled.length!==selected.length) {
          try {await switches.save(enabled)}
          catch {return send(500,'saveFailed')}
        }
        if (action==='uninstall') for (const row of installed) await unlink(join(directory,row.file))
      } else if (!installed.length) {
        const {file,source} = await install(name)
        const path = join(directory,file)
        const stage = path+'.tmp'
        try {
          await writeFile(stage,source,{flag:'wx'})
          await rename(stage,path)
        } finally {await rm(stage,{force:true})}
      }
      send(200,await list())
    } catch (err) {
      const missing = err.stderr?.includes('E404')
      send(500,switching?'saveFailed':missing?'notFound':err.errors || err.message==='unsupported'?'unsupported':action+'Failed')
    } finally {operations.delete(root)}
  }
}
