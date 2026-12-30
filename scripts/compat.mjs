import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {isAbsolute, join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'

const {positionals, values} = parseArgs({
  allowPositionals:true,
  options:{
    dsh:{type:'string',default:process.env.DSH_INSTALL_DIR},
    tmp:{type:'string'}, browser:{type:'string'}, sha256:{type:'string'},
    'gate-only':{type:'boolean'}, 'host-only':{type:'boolean'}
  }
})
const [archive] = positionals
assert(positionals.length===1 && isAbsolute(archive) && archive.endsWith('.tgz'),
  'Usage: node scripts/compat.mjs /absolute/bundle.tgz --sha256 HEX --dsh /absolute/dsh [--gate-only | --tmp /absolute/tmp (--host-only | --browser /absolute/tools)]')
assert(values.dsh && isAbsolute(values.dsh),'Specify an absolute DSH installation directory')
assert(!(values['gate-only'] && values['host-only']),'Choose one check mode')

const cliManifest = join(values.dsh,'package.json')
const cli = JSON.parse(readFileSync(cliManifest,'utf8'))
assert.equal(cli.name,'@deepseek-ai/dsh')
const bootPath = createRequire(cliManifest).resolve('@deepseek-ai/dsh-app-boot')
const {evaluatePluginCompatibility, getDshRuntimeVersion} = await import(pathToFileURL(bootPath))
const runtime = getDshRuntimeVersion()
assert.equal(runtime,cli.version,'CLI and app-boot must agree')

const bytes = readFileSync(archive)
const sha256 = createHash('sha256').update(bytes).digest('hex')
assert.match(values.sha256 ?? '',/^[0-9a-f]{64}$/,'Supply --sha256 from the trusted pack result')
assert.equal(sha256,values.sha256,'Unexpected archive SHA-256')
const manifest = JSON.parse(execFileSync('tar',['-xzOf','-','package/package.json'],{
  input:bytes,encoding:'utf8',timeout:10000,maxBuffer:1024*1024
}))
assert.equal(manifest.name,'@local/dsh-streamdown-renderer')
console.log(JSON.stringify({runtime,plugin:manifest.version,sha256,range:manifest.engines?.dsh}))

// Exercise the shipped loader with synthetic versions. No exemptions.
const baseline = '0.3.0-rc.4'
const rejected = ['0.3.0-rc.3','0.3.0-rc.5','0.3.0','0.3.1-alpha.1','0.4.0-rc.1']
assert.equal(manifest.engines?.dsh,baseline)
assert.equal(evaluatePluginCompatibility(manifest,{},baseline),undefined)
for (const version of rejected) {
  const issue = evaluatePluginCompatibility(manifest,{},version)
  assert.equal(issue?.runtimeVersion,version)
  assert.equal(issue.exempted,false)
  assert.deepEqual(issue.requirements,{'engines.dsh':baseline})
}
console.log(JSON.stringify({synthetic:{accepted:[baseline],rejected}}))
const mismatch = evaluatePluginCompatibility(manifest,{})
if (mismatch) {
  console.log(JSON.stringify({rejectedRuntime:mismatch.runtimeVersion,requirements:mismatch.requirements}))
  process.exitCode = 1
} else if (values['gate-only']) {
  console.log('PASS runtime gate only. Installation, Host and browser skipped.')
} else {
  assert(values.tmp && isAbsolute(values.tmp),'Specify a private absolute --tmp directory')
  if (!values['host-only']) assert(values.browser && isAbsolute(values.browser),'Specify --browser tools directory')
  const {run} = await import('../test/compat/isolated.mjs')
  await run({values,bin:join(values.dsh,cli.bin.dsh),manifest,bytes})
}
