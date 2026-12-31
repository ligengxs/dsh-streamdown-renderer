import {createHash,randomUUID} from 'node:crypto'
import {lstat,mkdir,readFile,readdir,rename,rm,unlink,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {validName} from './catalog.js'
import spec from './package.json' with {type:'json'}

// SemVer cannot contain underscores. The old dot separator was ambiguous in package names.
export const artifact = /^client\.addon-([a-z0-9_.-]+)_(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)_[a-f0-9]{32}\.js$/
const legacyArtifact = /^client\.addon-([a-z0-9_.-]+?)\.(\d+\.\d+\.\d+(?:-[\w.-]+)?)\.([a-f0-9]{32})\.js$/
export function describe(file) {
  const match = artifact.exec(file) || legacyArtifact.exec(file)
  if (!match) return
  const name = '@streamdown/'+match[1]
  if (validName(name)) return {name,version:match[2],file}
}

const prefix = file=>'window.__ModuleLoader__.load({id:'+JSON.stringify(spec.name)+',chunk:'+JSON.stringify(file)+
  ',factory(require){const module={exports:{}}; (function(module,exports,require){\n'
const suffix = '\n})(module,module.exports,require);return module.exports}});\n'
export const wrapAddon = (file,body)=>prefix(file)+body+suffix
const digest = source=>createHash('sha256').update(source).digest('hex')

async function atomicWrite(path,data) {
  const stage = path+'.'+randomUUID()+'.tmp'
  try {
    await writeFile(stage,data,{flag:'wx',mode:0o600})
    await rename(stage,path)
  } finally {await rm(stage,{force:true})}
}

export function storage(directory,legacyDirectory,switches) {
  // A new Host fiber may overlap the previous one's last commit.
  const writes = globalThis[Symbol.for(spec.name+'/storage')] ??= new Map()
  const root = resolve(directory)
  const index = join(root,'addons-v1.json')
  async function read() {
    let data
    try {data = await readFile(index,'utf8')}
    catch (err) {if (err.code==='ENOENT') return {}; throw err}
    const files = JSON.parse(data)
    if (!files || typeof files!=='object' || Array.isArray(files) ||
        Object.entries(files).some(([file,hash])=>!describe(file) || (hash!==null && !/^[a-f0-9]{64}$/.test(hash))))
      throw Error('invalid')
    return files
  }

  async function update(change) {
    async function commit() {
      const files = await read()
      if (await change(files)) await atomicWrite(index,JSON.stringify(files))
    }
    // Each caller observes its own failure. The next writer rereads the index.
    const task = Promise.resolve(writes.get(root)).then(commit,commit)
    writes.set(root,task)
    try {await task}
    finally {if (writes.get(root)===task) writes.delete(root)}
  }

  async function put(files,file,source) {
    await mkdir(root,{recursive:true,mode:0o700})
    await atomicWrite(join(root,file),source)
    files[file] = digest(source)
  }

  // Avoid rehashing large, unchanged bundles on each panel poll. Script responses
  // always verify the bytes they serve, independently of the last list result.
  const verified = new Map()
  async function check(file,hash,listing=false) {
    const path = join(root,file)
    try {
      const stat = await lstat(path,{bigint:true})
      if (!stat.isFile()) return
      const stamp = [hash,stat.dev,stat.ino,stat.size,stat.ctimeNs,stat.mtimeNs].join(':')
      if (listing && verified.get(file)===stamp) return true
      const source = await readFile(path)
      if (digest(source)!==hash) return
      verified.set(file,stamp)
      return listing || source
    } catch (err) {
      if (!['ENOENT','EACCES','EPERM'].includes(err.code)) throw err
    }
  }

  async function repair(file,hash,path) {
    if (!hash || await check(file,hash,true)) return
    // A repair source can disappear or become inaccessible after the scan.
    // Only skip this candidate, without relaxing the initial import below.
    let copy
    try {copy = await readFile(path)}
    catch (err) {
      if (['ENOENT','EACCES','EPERM','EISDIR','ENOTDIR'].includes(err.code)) return
      throw err
    }
    if (digest(copy)!==hash) return
    const target = join(root,file)
    const stat = await lstat(target).catch(err=>{
      if (err.code!=='ENOENT') throw err
    })
    if (!stat || stat.isFile()) await atomicWrite(target,copy)
  }

  // Any recorded ID, including an uninstall tombstone, blocks automatic adoption
  // of another legacy version. Explicit installs still accept a fresh ID.
  async function migrate(files) {
    const enabled = new Set(switches?.read())
    const names = new Set(Object.keys(files).map(file=>describe(file).name))
    const entries = []
    for (const directory of [join(root,'legacy'),legacyDirectory]) {
      try {
        if ((await lstat(directory)).isDirectory()) entries.push(...await readdir(directory,{withFileTypes:true}))
      } catch (err) {if (err.code!=='ENOENT') throw err}
    }
    entries.sort((a,b)=>Number(enabled.has(b.name))-Number(enabled.has(a.name)))
    let changed = false
    for (const entry of entries) {
      const file = entry.name
      const row = describe(file)
      if (!row || !entry.isFile()) continue
      const path = join(entry.parentPath,file)
      if (names.has(row.name)) {
        await repair(file,files[file],path)
        continue
      }
      const source = await readFile(path,'utf8')
      if (!source.startsWith(prefix(file)) || !source.endsWith(suffix)) continue
      await put(files,file,source)
      names.add(row.name)
      changed = true
    }
    return changed
  }

  let migration
  async function inventory() {
    if (legacyDirectory) {
      migration ??= update(migrate).catch(err=>{
        migration = undefined
        throw err
      })
      await migration
    }
    return read()
  }

  return {
    root,
    async list() {
      const files = await inventory()
      const rows = []
      for (const file of Object.keys(files).sort()) {
        if (!files[file]) continue
        const row = describe(file)
        if (!await check(file,files[file],true)) row.unavailable = true
        rows.push(row)
      }
      return rows
    },
    async install(name,{file,source}) {
      if (describe(file)?.name!==name) throw Error('invalid')
      await update(async files=>{
        // Another Host may have migrated this package during the download.
        if (Object.keys(files).some(id=>files[id] && describe(id).name===name)) return false
        if (Object.hasOwn(files,file)) throw Error('invalid')
        await put(files,file,source)
        return true
      })
    },
    async remove(rows) {
      await update(files=>{
        for (const {file} of rows) files[file] = null
        return rows.length>0
      })
      for (const {file} of rows) {
        verified.delete(file)
        const path = join(root,file)
        try {
          if ((await lstat(path)).isFile()) await unlink(path)
        } catch (err) {
          if (err.code!=='ENOENT' && err.code!=='EISDIR') throw err
        }
      }
    },
    async module(file) {
      if (!describe(file)) return
      const hash = (await inventory())[file]
      if (!hash) return
      return check(file,hash)
    }
  }
}
