import {build} from 'esbuild'
import {readFile, writeFile, readdir} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import spec from './bundle/package.json' with {type:'json'}

const roots = new Set()
await compile('src/client.jsx','client.js')

async function compile(entry,file) {
  const result = await build({
    entryPoints:[entry], bundle:true, write:false, minify:true, format:'cjs',
    platform:'browser',target:'es2022', jsx:'automatic', external:['react','react-dom'],
    loader:{'.css':'text'}, legalComments:'inline',metafile:true,
    define:{'process.env.NODE_ENV':'"production"'}
  })
  const out = result.outputFiles[0].text
  const imports = Object.values(result.metafile.outputs).flatMap(o=>o.imports.map(i=>i.path))
  assert(imports.every(i=>['react','react/jsx-runtime','react-dom'].includes(i)),imports.join(','))
  const wrapper = `window.__ModuleLoader__.load({
    id:${JSON.stringify(spec.name)},
    factory(require){
      const module={exports:{}};
      (function(module,exports,require){\n${out}\n})(module,module.exports,require);
      return {apply:module.exports.apply,inject:module.exports.inject};
    }
  });\n`
  for (const input of Object.keys(result.metafile.inputs)) {
    const pkg = input.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/u)?.[0]
    if (pkg) roots.add(pkg)
  }
  await writeFile(join('bundle',file),wrapper)
  console.log(file,Buffer.byteLength(wrapper),'bytes', [...new Set(imports)])
}

const notes = []
for (const pkg of [...roots].sort()) {
  const meta = JSON.parse(await readFile(join(pkg,'package.json'),'utf8'))
  const license = (await readdir(pkg)).find(n=>/^licen[sc]e(\..*)?$/i.test(n))
  notes.push(meta.name+' '+meta.version+' ('+meta.license+')\n'+(license ? await readFile(join(pkg,license),'utf8') : 'https://www.npmjs.com/package/'+meta.name))
}
await writeFile('bundle/NOTICE.txt',notes.join('\n\n'))
