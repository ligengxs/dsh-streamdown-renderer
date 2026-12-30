import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {loopback} from './registry-guard.mjs'
import {download,manager,npmCommand,npmError,registryArgs} from '../bundle/addons.js'
import {Config,apply} from '../bundle/index.js'
import {storage} from '../bundle/storage.js'

const name = '@streamdown/sample'
const mode = process.argv[2]
const worker = mode==='preflight' || mode==='scenario'

async function call(handler,action) {
  const req = {method:action?'POST':'GET',headers:{'x-streamdown-action':action,'x-streamdown-package':name}}
  let status,data
  await handler(req,{writeHead:s=>{status=s},end:s=>{data=JSON.parse(s)}},{principal:{kind:'owner'}})
  return {status,data}
}

if (!worker) test('registry defaults and validation never expose configuration to the route',async t=>{
  assert.deepEqual(registryArgs(Config({}).registry),[])
  assert.deepEqual(registryArgs('   '),[])
  assert.deepEqual(registryArgs(' https://example.org/npm '),[
    '--registry=https://example.org/npm/','--@streamdown:registry=https://example.org/npm/'
  ])
  for (const url of ['ftp://example.org','file:///mirror','//mirror','https:///host','https://a:b@host',
    'https://token@host','https://host/?token=secret','http://host/#secret','https://host\\bad','not a url'])
    assert.throws(()=>registryArgs(url),{message:'invalidRegistry'})
  const home = await mkdtemp(join(tmpdir(),'registry-invalid-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  let handler
  apply({inject(keys,fn){fn({
    effect:effect=>effect(),profileContext:{name:'test'},dshPath:(...parts)=>join(home,...parts),
    webServer:{register(route){
      if (route.kind==='exact' && route.path==='/api/local-streamdown/addons') handler=route.handler
    }}
  })}},Config({registry:'https://user:secret@localhost'}))
  assert.deepEqual(await call(handler),{status:200,data:[]})
  assert.deepEqual(await call(handler,'install'),{status:500,data:'invalidRegistry'})
})

if (!worker) test('npm output limits are distinct from timeouts and diagnostics stay private',()=>{
  const stderr = '\x1b[31mnpm error\x1b[0m code E404\nhttps://user:secret@registry.invalid'
  assert.equal(npmError({stderr}),'notFound')
  assert.equal(npmError({killed:true}),'downloadTimeout')
  assert.equal(npmError({killed:true,code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',stderr}),'installFailed')
  assert.equal(npmError({stderr:'npm error code E401\nsecret'}),'installFailed')
})

async function checkPreload(root,action) {
  const marker = join(root,'loaded')
  assert.equal(await readFile(marker,'utf8'),action)
  await rm(marker)
  assert.ok(!existsSync(join(root,'blocked')))
}

async function fixture(root,pkg,source,dependencies={}) {
  const meta = {name:pkg,version:'1.0.0',dependencies,scripts:{postinstall:'exit 1'}}
  await writeFile(join(root,'package/package.json'),JSON.stringify(meta))
  await writeFile(join(root,'package/index.js'),source)
  const archive = execFileSync('tar',['-czf','-','package'],{cwd:root})
  return {meta,archive}
}

async function isolated(mode) {
  const root = await mkdtemp(join(tmpdir(),'registry-'))
  try {
    const temp = join(root,'temp')
    for (const dir of [temp,join(root,'profile'),join(root,'package')]) await mkdir(dir)
    const env = {
      PATH:process.env.PATH,HOME:root,TMPDIR:temp,TEMP:temp,TMP:temp,NO_PROXY:'127.0.0.1',
      NODE_DISABLE_COMPILE_CACHE:'1',
      npm_config_cache:join(root,'cache'),npm_config_userconfig:join(root,'.npmrc'),
      npm_config_globalconfig:join(root,'globalrc'),npm_config_update_notifier:'false',
      npm_config_fetch_timeout:'1000',npm_config_fetch_retry_mintimeout:'10'
    }
    if (process.platform==='win32') Object.assign(env,{SystemRoot:process.env.SystemRoot,USERPROFILE:root})
    execFileSync(process.execPath,[fileURLToPath(import.meta.url),mode,root],{env,stdio:'inherit'})
  } finally {
    await rm(root,{recursive:true,force:true})
  }
}

async function preflight(root,port) {
  let downstream = 0, denied = 0
  const connect = loopback(options=>{downstream++; return options},port,()=>denied++)
  for (const host of ['outside.invalid','127.0.0.2'])
    assert.throws(()=>connect({host,port}),/Unexpected connection/)
  assert.throws(()=>connect([{host:'127.0.0.1',port:port+1}]),/Unexpected connection/)
  assert.equal(denied,3)
  assert.equal(downstream,0)
  const approved = [{host:'127.0.0.1',port}]
  assert.equal(connect(approved),approved)
  assert.equal(downstream,1)

  assert.equal(tmpdir(),join(root,'temp'))
  assert.equal(process.env.npm_config_cache,join(root,'cache'))
  assert.equal(process.env.npm_config_userconfig,join(root,'.npmrc'))
  const base = 'http://127.0.0.1:'+port+'/'
  const preload = new URL('./registry-guard.mjs',import.meta.url)
  preload.searchParams.set('port',port)
  process.env.NODE_OPTIONS = '--import='+preload.href
  const cwd = await mkdtemp(join(tmpdir(),'dsh-streamdown-'))
  try {
    await writeFile(join(cwd,'package.json'),JSON.stringify({private:true,dependencies:{[name]:'latest'}}))
    const [command,args] = npmCommand(['config','get','registry','@streamdown:registry',
      '--offline','--ignore-scripts','--logs-max=0'])
    const get = ()=>execFileSync(command,args,{cwd,encoding:'utf8',windowsHide:true})
    const defaults = get()
    assert.ok(defaults.includes('https://registry.npmjs.org/') && defaults.includes('undefined'))
    await checkPreload(root,'config')
    await writeFile(join(root,'.npmrc'),'registry='+base+'user/\n@streamdown:registry='+base+'scope/\n')
    const user = get()
    assert.ok(user.includes(base+'user/') && user.includes(base+'scope/'))
    await checkPreload(root,'config')
  } finally {
    await rm(cwd,{recursive:true,force:true})
  }
  assert.deepEqual(await readdir(tmpdir()),[])
  return base
}

if (!worker) {
  test('preflight checks npm defaults, inherited config and the loopback guard',()=>isolated('preflight'))
  test('real npm uses selected registries, skips scripts and recovers after failure',()=>isolated('scenario'))
} else if (mode==='preflight') {
  await preflight(process.argv[3],49211)
} else {
  const root = process.argv[3]
  const temp = join(root,'temp')
  const profile = join(root,'profile')
  const good = await fixture(root,name,'module.exports = require("sample-dep")',{'sample-dep':'1.0.0'})
  const bad = await fixture(root,name,'export const =')
  const dep = await fixture(root,'sample-dep','module.exports = "compiled-dependency"')
  const requests = []
  let base
  const server = createServer((req,res)=>{
    const path = new URL(req.url,base).pathname
    const [,route,pkg] = decodeURIComponent(path).match(/^\/([^/]+)\/(.+)$/) || []
    requests.push([route,pkg])
    if (route==='slow') return
    if (route==='missing' || ![name,'sample-dep','sample.tgz','dep.tgz'].includes(pkg)) {
      res.writeHead(404)
      return res.end('{"error":"secret registry diagnostic"}')
    }
    const item = pkg==='sample-dep' || pkg==='dep.tgz' ? dep : route==='broken' ? bad : good
    if (pkg.endsWith('.tgz')) return res.end(item.archive)
    const tarball = base+route+(item===dep?'/dep.tgz':'/sample.tgz')
    const version = {...item.meta,dist:{tarball}}
    res.setHeader('content-type','application/json')
    res.end(JSON.stringify({name:pkg,'dist-tags':{latest:'1.0.0'},versions:{'1.0.0':version},
      time:{'1.0.0':'2020-01-01T00:00:00.000Z'}}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try {
    base = await preflight(root,server.address().port)
    const inherited = await download(name,'  ')
    await checkPreload(root,'install')
    assert.match(inherited.source,/compiled-dependency/)
    assert.ok(requests.some(([route,pkg])=>route==='scope' && pkg===name))
    assert.ok(requests.some(([route,pkg])=>route==='user' && pkg==='sample-dep'))

    const file = 'client.addon-old_1.0.0_'+'a'.repeat(32)+'.js'
    await storage(profile).install('@streamdown/old',{file,source:'existing extension'})
    const index = join(profile,'addons-v1.json')
    const original = await readFile(index,'utf8')
    let registry
    const handler = manager(profile,pkg=>download(pkg,registry),{read:()=>[file]})
    const before = await call(handler)
    assert.equal(before.data[0].enabled,true)
    Object.assign(process.env,{
      npm_config_loglevel:'silent',npm_config_heading:'custom',npm_config_color:'always',FORCE_COLOR:'1'
    })
    for (const [route,code] of [['missing','notFound'],['broken','compileFailed'],['slow','downloadTimeout'],['unavailable','npmUnavailable']]) {
      registry = base+route
      const path = process.env.PATH
      if (route==='unavailable') process.env.PATH = temp
      let result
      try {result = await call(handler,'install')}
      finally {process.env.PATH = path}
      if (route==='unavailable') assert.ok(!existsSync(join(root,'loaded')))
      else await checkPreload(root,'install')
      assert.deepEqual(result,{status:500,data:code})
      assert.deepEqual(await call(handler),before)
      assert.deepEqual((await readdir(profile)).sort(),['addons-v1.json',file])
      assert.equal(await readFile(index,'utf8'),original)
      assert.deepEqual(await readdir(temp),[])
    }
    registry = base+'explicit'
    requests.length = 0
    const retry = await call(handler,'install')
    await checkPreload(root,'install')
    assert.equal(retry.status,200)
    assert.deepEqual(retry.data.find(row=>row.file===file),before.data[0])
    assert.equal(await readFile(join(profile,file),'utf8'),'existing extension')
    const added = retry.data.find(row=>row.name===name)
    assert.match(await readFile(join(profile,added.file),'utf8'),/compiled-dependency/)
    assert.deepEqual(await readdir(temp),[])
    assert.deepEqual((await readdir(profile)).sort(),['addons-v1.json',file,added.file].sort())
    assert.ok(requests.every(([route])=>route==='explicit'))
    for (const pkg of [name,'sample-dep']) assert.ok(requests.some(([,target])=>target===pkg))
  } finally {
    server.closeAllConnections()
    server.close()
    assert.ok(!existsSync(join(root,'blocked')),'npm attempted a connection outside the fixture')
  }
}
