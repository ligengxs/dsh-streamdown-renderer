export const versions = new Map([
  ['@streamdown/cjk','1.0.8'],
  ['@streamdown/math','1.1.0'],
  ['@streamdown/mermaid','2.0.0']
])

export const validName = name=>typeof name==='string' && /^@streamdown\/[a-z0-9][a-z0-9_.-]{0,79}$/.test(name)
