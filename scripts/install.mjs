import {createHash} from 'node:crypto'
import {lstat, mkdir, readFile, readdir, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {isAbsolute, join, resolve} from 'node:path'
import {isDeepStrictEqual, parseArgs} from 'node:util'
import {gunzipSync} from 'node:zlib'
import spec from '../bundle/package.json' with {type:'json'}

const {name,version} = spec
const entryId = 'local-streamdown-renderer'
const usage = 'Set DSH_INSTALL_DIR and pass --home /absolute/dsh-home --profile web --tgz /absolute/bundle.tgz --sha256 <trusted digest>'
const digest = data => createHash('sha256').update(data).digest('hex')
function check(ok,message) {
  if (!ok) throw Error(message)
}
async function stat(path) {
  try {return await lstat(path)} catch (error) {
    if (error.code!=='ENOENT') throw error
  }
}

// Read only regular npm pack members, without extracting paths or importing the supplied code.
async function verify(bytes,fromDsh,app) {
  const entries = new Map()
  const {Parser} = fromDsh('tar')
  const parser = new Parser({strict:true,onReadEntry(entry) {
    const key = entry.path.replace(/^package\//,'')
    check(entry.type==='File' && entry.path==='package/'+key &&
      /^(?:locale\/)?[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(key) &&
      !entries.has(key) && entry.size>0,'Invalid or duplicate package member: '+entry.path)
    const chunks = []
    entries.set(key,chunks)
    entry.on('data',chunk=>chunks.push(chunk))
  }})
  parser.end(gunzipSync(bytes,{maxOutputLength:32*1024*1024}))
  function text(key) {
    check(entries.has(key),'Missing package member: '+key)
    return Buffer.concat(entries.get(key)).toString('utf8')
  }
  const {parse} = fromDsh('yaml')
  const manifest = JSON.parse(text('package.json'))
  check(manifest.name===name,'Wrong plugin name')
  const issue = app.evaluatePluginCompatibility(manifest)
  check(!issue,'incompatible-version: choose a build for DSH '+app.getDshRuntimeVersion())
  check(isDeepStrictEqual(manifest,spec),'Manifest mismatch: use the installer from the matching release')
  const patch = parse(text(spec.dsh.bundle.patch.slice(2)))
  check(isDeepStrictEqual(patch,[{insert:[{id:entryId,name}]}]),'Wrong plugin patch')
  const sources = await readdir(new URL('../bundle/',import.meta.url))
  const required = ['package.json','locale/en.json','locale/zh.json',
    ...spec.files.filter(file=>sources.includes(file))]
  for (const file of required) check(entries.has(file),'Missing package member: '+file)
  check(entries.size===required.length,'Unexpected files: verify the matching release')
}

function mentionsPlugin(row) {
  return row.id===entryId || row.name===name || row.insert?.some(mentionsPlugin) ||
    (Array.isArray(row.config) && row.config.some(mentionsPlugin))
}

async function install() {
  const {values} = parseArgs({options:{
    home:{type:'string'}, profile:{type:'string'}, tgz:{type:'string'}, sha256:{type:'string'}
  }})
  const {home,profile,tgz,sha256} = values
  const cli = process.env.DSH_INSTALL_DIR
  check([home,tgz,cli].every(path=>path && isAbsolute(path)) && /^[a-f0-9]{64}$/.test(sha256 ?? ''),usage)
  check(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(profile ?? '') && profile.toLowerCase()!=='desktop',usage)
  const bytes = await readFile(tgz)
  check(digest(bytes)===sha256,'SHA256 mismatch: verify the release and its trusted digest')
  process.env.DSH_HOME = resolve(home)
  const installAnchor = join(cli,'package.json')
  const fromDsh = createRequire(installAnchor)
  check(fromDsh(installAnchor).name==='@deepseek-ai/dsh','Invalid DSH_INSTALL_DIR')
  const app = fromDsh('@deepseek-ai/dsh-app-boot')
  await verify(bytes,fromDsh,app)
  const {withFileLock} = fromDsh('@deepseek-ai/dsh-atomic-write')
  const {runProfilePnpm} = fromDsh('@deepseek-ai/dsh-plugin-manager/operations')
  const {PROFILE_TEMPLATES} = fromDsh('@deepseek-ai/dsh-official-bundles')
  const dir = app.resolveProfileDir(profile,resolve(home))
  const manifestPath = join(dir,'package.json')
  const modules = join(dir,'node_modules')
  const archiveDir = join(dir,'.plugin-manager')
  const occupied = 'already-installed: inspect the existing bundle in Plugin Manager. No replacement or unlink was attempted.'
  check(profile==='web' || await stat(manifestPath),'Unknown profile: choose an existing profile or web')
  for (const path of [resolve(home),join(resolve(home),'profiles'),dir,manifestPath,modules,join(modules,'@local'),archiveDir]) {
    check(!(await stat(path))?.isSymbolicLink(),'Ambiguous target: check profile symlinks')
  }
  await mkdir(dir,{recursive:true})
  // Share DSH's writer lock across the last occupancy check and the official install operation.
  await withFileLock(manifestPath,async ()=>{
    if (!await stat(manifestPath)) {
      check(profile==='web' && (await readdir(dir)).every(file=>file==='package.json.lock'),
        'Incomplete profile: initialize it in DSH first')
      app.initProfile(dir,PROFILE_TEMPLATES.web.bundles)
    }
    const current = app.readProfileManifest('dsh',dir)
    const selected = current.dsh?.profile?.bundles
    check(Array.isArray(selected) && selected.every(id=>typeof id==='string'),
      'Invalid DSH profile: check the profile name and home')
    check(!selected.includes(name) && !await stat(join(modules,name)),occupied)
    for (const field of ['dependencies','optionalDependencies','devDependencies','peerDependencies']) {
      const deps = current[field] ?? {}
      check(typeof deps==='object' && !Array.isArray(deps),'Invalid dependency map: '+field)
      check(!Object.hasOwn(deps,name),occupied)
      for (const [id,value] of Object.entries(deps)) {
        check(/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(id) && typeof value==='string','Check profile dependency: '+id)
        check(value!=='npm:'+name && !value.startsWith('npm:'+name+'@'),occupied)
        const local = join(modules,id)
        check(await stat(join(local,'package.json')),'Unresolved dependency: repair '+id+' before installing')
        check(app.readProfileManifest('dsh',local).name!==name,occupied)
      }
    }
    for (const base of [dir,resolve(home)]) {
      const patches = app.loadOptionalPatches('dsh',join(base,app.PROFILE_PATCH_FILENAME))
      check(!patches?.some(mentionsPlugin),'Existing Streamdown patch: inspect profile overrides first')
    }
    // pnpm records a file: spec. Preserve exactly the verified bytes for future lockfile repairs.
    await mkdir(archiveDir,{recursive:true,mode:0o700})
    const archive = join(archiveDir,'streamdown-'+sha256+'.tgz')
    if (!await stat(archive)) await writeFile(archive,bytes,{flag:'wx',mode:0o600})
    check((await lstat(archive)).isFile() && digest(await readFile(archive))===sha256,'Check cached archive integrity')
    const result = await runProfilePnpm({profile,dir,installAnchor,cwd:process.cwd()},
      ['add',archive],{execution:'service',outputBytes:16384,expected:{name,version}})
    check(result.exitCode===0 && !result.timedOut,'DSH install failed: inspect '+result.logPath)
    const after = app.readProfileManifest('dsh',dir)
    check(after.dsh.profile.bundles.filter(id=>id===name).length===1,
      'No unique selection: inspect the profile in Plugin Manager')
    console.log(JSON.stringify({name,version,sha256,profile,selected:true}))
  })
}

try {
  await install()
} catch (error) {
  console.error('Streamdown installation stopped: '+error.message)
  process.exitCode = 1
}
