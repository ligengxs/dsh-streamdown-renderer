import {compileBrowser} from './bundle/addons.js'
import {readFile, writeFile, readdir} from 'node:fs/promises'
import {join} from 'node:path'
import spec from './bundle/package.json' with {type:'json'}

const root = import.meta.dirname
const {code,inputs,imports} = await compileBrowser('src/client.jsx',{
  absWorkingDir:root,jsx:'automatic',loader:{'.css':'text'}
})
const wrapper = `window.__ModuleLoader__.load({
    id:${JSON.stringify(spec.name)},
    factory(require){
      const module={exports:{}};
      (function(module,exports,require){\n${code}\n})(module,module.exports,require);
      return {apply:module.exports.apply,inject:module.exports.inject};
    }
  });\n`
await writeFile(join(root,'bundle/client.js'),wrapper)

const roots = new Set()
for (const input of inputs) {
  const pkg = input.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/u)?.[0]
  if (pkg) roots.add(pkg)
}

const notes = []
for (const path of [...roots].sort()) {
  const pkg = join(root,path)
  const meta = JSON.parse(await readFile(join(pkg,'package.json'),'utf8'))
  const license = (await readdir(pkg)).find(n=>/^licen[sc]e(\..*)?$/i.test(n))
  notes.push(meta.name+' '+meta.version+' ('+meta.license+')\n'+(license ? await readFile(join(pkg,license),'utf8') : 'https://www.npmjs.com/package/'+meta.name))
}
await writeFile(join(root,'bundle/NOTICE.txt'),notes.join('\n\n'))
console.error('client.js',Buffer.byteLength(wrapper),'bytes',imports)
