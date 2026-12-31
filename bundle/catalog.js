export const versions = new Map([
  ['@streamdown/cjk','1.0.8'],
  ['@streamdown/math','1.1.0'],
  ['@streamdown/mermaid','2.0.0'],
  ['@streamdown/code','2.0.2']
])

export const validName = name=>typeof name==='string' && /^@streamdown\/[a-z0-9][a-z0-9_.-]{0,79}$/.test(name)

export const isPackageAction = action=>action==='install' || action==='uninstall'
export const selection = rows=>rows.filter(row=>row.enabled).map(row=>row.file)
export const downloadErrors = ['downloadTimeout','npmUnavailable','compileFailed','invalidRegistry','notFound']
