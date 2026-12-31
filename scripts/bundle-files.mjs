import spec from '../bundle/package.json' with {type:'json'}

// Expand the trusted manifest without consulting a possibly unbuilt checkout.
export const languages = ['en','zh']
export const bundleFiles = ['package.json',...spec.files.flatMap(file=>
  file==='locale/*.json' ? languages.map(lang=>'locale/'+lang+'.json') : file
)].sort()
