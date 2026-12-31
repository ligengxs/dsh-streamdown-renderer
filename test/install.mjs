import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFile, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {isAbsolute, join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import spec from '../bundle/package.json' with {type:'json'}
import {setTimeout as delay} from 'node:timers/promises'
import {start} from './install-host.mjs'
import {wrapAddon} from '../bundle/storage.js'

const [, ,tgz,parent,mode='protected'] = process.argv
assert(tgz && isAbsolute(tgz) && parent && isAbsolute(parent) && process.env.DSH_INSTALL_DIR,
  'Usage: DSH_INSTALL_DIR=... node --expose-internals test/install.mjs <absolute.tgz> <absolute-temp-dir> [--native]')
const installAnchor = resolve(process.env.DSH_INSTALL_DIR,'package.json')
const fromDsh = createRequire(installAnchor)
const {name,version} = spec
const sha256 = createHash('sha256').update(await readFile(tgz)).digest('hex')
const work = await mkdtemp(join(parent,'install-'))
const home = join(work,'dsh')
const dir = join(home,'profiles','smoke')
process.chdir(work)
delete process.env.DSH_PROFILE_DIR
delete process.env.NODE_PATH
delete process.env.NODE_OPTIONS
delete process.env.npm_config_store_dir
delete process.env.pnpm_config_store_dir
Object.assign(process.env,{
  HOME:work, TMPDIR:work, DSH_HOME:home, DSH_PROFILE:'smoke', DSH_TELEMETRY_DISABLED:'1',
  PNPM_HOME:process.env.STREAMDOWN_TEST_PNPM_HOME || join(work,'pnpm'), XDG_CONFIG_HOME:join(work,'config'), XDG_DATA_HOME:join(work,'data'),
  XDG_CACHE_HOME:join(work,'cache'), XDG_STATE_HOME:join(work,'state'),
  npm_config_cache:join(work,'npm'), npm_config_userconfig:join(work,'npmrc'),
  npm_config_globalconfig:join(work,'globalrc'), npm_config_registry:'https://registry.npmjs.org/'
})

const app = await import(pathToFileURL(fromDsh.resolve('@deepseek-ai/dsh-app-boot')))
assert(['protected','--native'].includes(mode))
app.initProfile(dir,[])
const installed = join(dir,'node_modules',name)
const json = async path => JSON.parse(await readFile(path,'utf8'))
const snapshot = () => Promise.all(['package.json','pnpm-lock.yaml'].map(file=>readFile(join(dir,file),'utf8')))
const data = join(home,'data','streamdown-renderer','smoke')
const file = 'client.addon-smoke.1.0.0.0123456789abcdef0123456789abcdef.js'
const source = wrapAddon(file,'module.exports = {type:"cjk",remarkPlugins:[]}')
const sentinel = join(data,file)
await mkdir(join(data,'legacy'),{recursive:true})
await writeFile(join(data,'legacy',file),source,{flag:'wx'})
const expected = {states:['active'],routes:1,auth:'required',status:200,body:[
  {name:'@streamdown/smoke',version:'1.0.0',file,enabled:false}
]}
function checkDependencies() {
  // A separate Node process has neither DSH's resolver nor the previous Host's module cache.
  execFileSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict'
    import {createRequire} from 'node:module'
    import {resolve,sep} from 'node:path'
    import spec from './package.json' with {type:'json'}
    const require = createRequire(import.meta.url)
    for (const dep of Object.keys(spec.dependencies)) {
      assert(require.resolve(dep).startsWith(resolve('../..')+sep),dep+' resolved outside profile')
    }
    assert.equal(typeof (await import(spec.name)).apply,'function')
    await (await import('esbuild')).transform('const x = 1')
  `],{cwd:installed,stdio:'inherit'})
}

async function checkInstalled(host) {
  const manifest = await json(join(dir,'package.json'))
  assert.deepEqual(manifest.dsh.profile.bundles,[name])
  assert.deepEqual(await host.observe(),expected)
  assert.equal(await readFile(sentinel,'utf8'),source)
  assert.deepEqual(await json(join(installed,'package.json')),spec)
  checkDependencies()
}

// Use a different tarball of the same name to exercise post-install compatibility rollback.
const fixture = join(work,'incompatible')
await mkdir(fixture)
await writeFile(join(fixture,'package.json'),JSON.stringify({
  name, version:'999.0.0', engines:{dsh:'<0.0.1'}, dsh:{bundle:spec.dsh.bundle}
}))
await writeFile(join(fixture,spec.dsh.bundle.patch),'[]\n')
const [bad] = JSON.parse(execFileSync('npm',['pack','--ignore-scripts','--json'],{cwd:fixture,encoding:'utf8'}))
const incompatible = join(fixture,bad.filename)
const incompatibleHash = createHash('sha256').update(await readFile(incompatible)).digest('hex')
const installer = join(work,'scripts/install.mjs')
function run(file,hash,reason,profile='smoke') {
  const child = spawnSync(process.execPath,[installer,'--home',home,'--profile',profile,
    '--tgz',file,'--sha256',hash],{encoding:'utf8'})
  assert.equal(child.status,reason ? 1 : 0,child.stderr)
  if (reason) assert.match(child.stderr,reason)
  else assert.deepEqual(JSON.parse(child.stdout),{name,version,sha256,profile,selected:true})
}

async function guarded() {
  // Verify the prebuilt archive from a matching source tree without build outputs or dev dependencies.
  for (const dir of ['scripts','bundle','package']) await mkdir(join(work,dir))
  for (const file of ['scripts/install.mjs','scripts/bundle-files.mjs','bundle/package.json'])
    await copyFile(new URL('../'+file,import.meta.url),join(work,file))
  const tar = fromDsh('tar')
  const altered = join(work,'altered.tgz')
  const reject = async reason=>run(altered,createHash('sha256').update(await readFile(altered)).digest('hex'),reason,'unknown')
  for (const file of ['client.js','NOTICE.txt']) {
    await tar.create({file:altered,gzip:true,filter:path=>path!=='package/'+file},['@'+tgz])
    await reject(new RegExp('Missing package member: '+file))
  }
  await writeFile(join(work,'package/extra.js'),'extra')
  await tar.create({file:altered,gzip:true},['@'+tgz,'package/extra.js'])
  await reject(/Unexpected files/)
  const duplicate = join(work,'duplicate.tgz')
  await tar.create({cwd:fixture,prefix:'package',file:duplicate,gzip:true},
    ['package.json','package.json'])
  run(duplicate,createHash('sha256').update(await readFile(duplicate)).digest('hex'),/duplicate package member/)
  run(tgz,sha256,/Unknown profile/,'unknown')
  run(tgz,sha256)
  const host = await start(work)
  try {
    await checkInstalled(host)
    const initial = await host.observe()
    assert.deepEqual(initial.states,['active'])
    assert.equal(initial.routes,1)
    assert.equal(initial.status,200)
    const before = await snapshot()
    const copy = join(work,'different-path.tgz')
    await copyFile(tgz,copy)
    for (const [file,hash,reason] of [
      [tgz,sha256,/already-installed/],[copy,sha256,/already-installed/],
      [incompatible,incompatibleHash,/incompatible-version/],[tgz,'0'.repeat(64),/SHA256 mismatch/]
    ]) {
      run(file,hash,reason)
      assert.deepEqual(await snapshot(),before)
      assert.deepEqual(await host.observe(),initial)
      assert.equal(await readFile(sentinel,'utf8'),source)
    }
    checkDependencies()
    const disabled = await host.ctx.pluginManager.setBundleEnabled(name,false)
    assert.equal(disabled.application,'applied')
    const off = await snapshot()
    run(tgz,sha256,/already-installed/)
    assert.deepEqual(await snapshot(),off)
    const inactive = await host.observe()
    assert.deepEqual(inactive.states,[])
    assert.equal(inactive.routes,0)
    assert.equal(await readFile(sentinel,'utf8'),source)
  } finally {await host.close()}

  const linked = join(home,'profiles','linked')
  app.initProfile(linked,[])
  const path = join(linked,'package.json')
  const manifest = await json(path)
  manifest.dependencies[name]='link:'+installed
  await writeFile(path,JSON.stringify(manifest))
  run(tgz,sha256,/already-installed/,'linked')
  assert.deepEqual(await json(path),manifest)
  assert.equal(await readFile(sentinel,'utf8'),source)
  manifest.dependencies = {alias:'npm:'+name+'@'+version}
  await writeFile(path,JSON.stringify(manifest))
  run(tgz,sha256,/already-installed/,'linked')
  manifest.dependencies = {}
  await writeFile(path,JSON.stringify(manifest))
  await writeFile(join(linked,app.PROFILE_PATCH_FILENAME),'- id: local-streamdown-renderer\n  disabled: true\n')
  run(tgz,sha256,/Existing Streamdown patch/,'linked')
  console.log(JSON.stringify({name,version,sha256,mode,selected:true,activeHosts:1,get:200,
    refused:['missing-client','missing-notice','extra-file','duplicate-manifest','unknown-profile','repeat','different-path','incompatible',
      'bad-digest','disabled','link','alias','override'],sentinel:true}))
}

async function native() {
  const host = await start(work)
  let before,rejected,immediate,stable,disk,restored,diagnostic
  try {
    const manager = host.ctx.pluginManager
    assert(host.ctx.get('hmr') && manager)
    const first = await manager.installBundle(tgz)
    assert.equal(first.application,'applied',JSON.stringify(first))
    assert.equal(first.version,version)
    await checkInstalled(host)
    before = await snapshot()
    const repeat = await manager.installBundle(tgz)
    assert.equal(repeat.error?.code,'already-installed')
    assert.equal(repeat.application,'failed')
    assert.equal(repeat.changed,false)
    assert.deepEqual(await snapshot(),before)
    await checkInstalled(host)

    rejected = await manager.installBundle(incompatible)
    immediate = await host.observe()
    const output = rejected.packageResult?.output ?? ''
    diagnostic = {code:rejected.error?.code,changed:rejected.changed,
      repairReported:output.includes('restored package.json, pnpm-lock.yaml, and node_modules'),
      repairFailed:output.includes('node_modules could not be reinstalled')}
    restored = await snapshot().catch(()=>null)
    disk = {version:await json(join(installed,'package.json')).then(x=>x.version,()=>null),dependencies:false}
    try {checkDependencies(); disk.dependencies=true} catch {}
    // Observe only. Do not recompose or re-enable the plugin after a failure.
    await delay(1500)
    await host.ctx.hmr.runExclusive(async ()=>{})
    stable = await host.observe()
  } finally {await host.close()}

  const child = spawnSync(process.execPath,['--expose-internals','--input-type=module','-e',`
    import {start} from ${JSON.stringify(new URL('./install-host.mjs',import.meta.url).href)}
    const host = await start(process.cwd())
    try {console.log(JSON.stringify(await host.observe()))} finally {await host.close()}
  `],{encoding:'utf8'})
  const cold = child.status===0 ? JSON.parse(child.stdout.trim().split('\n').at(-1)) : {exitCode:child.status}
  console.log(JSON.stringify({name,version,sha256,mode,diagnostic,disk,
    profileRestored:JSON.stringify(restored)===JSON.stringify(before),immediate,stable,cold}))
  assert.equal(rejected.error?.code,'incompatible-version')
  assert.equal(rejected.application,'failed')
  assert.equal(rejected.changed,false)
  assert.deepEqual(restored,before)
  assert.deepEqual(await json(join(installed,'package.json')),spec)
  assert.deepEqual(disk,{version,dependencies:true})
  for (const observation of [immediate,stable,cold]) assert.deepEqual(observation,expected)
}

if (mode==='--native') await native()
else await guarded()
