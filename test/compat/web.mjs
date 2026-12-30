import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {join} from 'node:path'

// First-run overlays mark the application root inert. Never click an unknown prompt.
async function ready(page) {
  const dialog = page.getByRole('dialog')
  const plugins = page.getByRole('button',{name:/^(Plugins|插件)$/}).first()
  await dialog.or(plugins).first().waitFor({timeout:30000})
  const prompts = [
    [/^(Preview Notice|预览版说明)$/, /^(Continue|继续)$/, 'preview'],
    [/^(Add an API key to get started|添加一个 API Key 开始使用)$/, /^(Configure later|稍后配置)$/, 'defer key']
  ]
  for (const [title,action,label] of prompts) {
    const modal = dialog.filter({has:page.getByRole('heading',{name:title})})
    try { await modal.waitFor({timeout:5000}) }
    catch (error) { if (error.name==='TimeoutError') continue; throw error }
    assert.equal(await dialog.count(),1)
    assert(await page.locator('#root[inert]').count(),'Expected blocking first-run notice')
    const button = modal.getByRole('button',{name:action})
    await button.waitFor()
    console.log('First-run dialog, inert root, allowlisted action:',label)
    await button.click()
    await modal.waitFor({state:'hidden'})
  }
  assert.equal(await dialog.count(),0,'Unexpected modal')
  await page.locator('#root:not([inert])').waitFor()
  await plugins.waitFor()
}

async function extensions(page) {
  await page.getByRole('button',{name:/^(Plugins|插件)$/}).first().click()
  console.log('PASS Plugins navigation')
  const installed = page.getByRole('tab',{name:/^(Installed|已安装)$/})
  if (await installed.isVisible()) await installed.click()
  await page.getByRole('button',{name:/^(View |查看 ?).*Streamdown/i}).first().click()
  await page.locator('[data-plugin-name]').filter({hasText:'@local/dsh-streamdown-renderer'}).first().waitFor()
  const panel = page.locator('[data-plugin-config] .sdr-extensions')
  await panel.waitFor()
  await panel.locator('[data-action="install"]:enabled').first().waitFor()
  assert(await panel.getByRole('switch').count()>0)
  await panel.locator('.sdr-add').click()
  const field = panel.getByRole('textbox')
  await field.fill('invalid/name')
  assert(await panel.locator('form button').isDisabled())
  await field.fill('@streamdown/cjk')
  assert(await panel.locator('form button').isEnabled())
  await panel.locator('.sdr-add').click()
  await field.waitFor({state:'hidden'})
  console.log('PASS plugin detail, extensions list and form validation')
}

async function chat(page,source) {
  const input = page.locator('[data-composer-input][contenteditable=true]').first()
  const create = page.getByRole('button',{name:/^(New session|新建会话)$/i}).first()
  await input.or(create).first().waitFor()
  if (!await input.isVisible()) await create.click()
  await input.click()
  const round = source.arm()
  await page.keyboard.insertText(round.prompt)
  await input.press('Enter')
  console.log('Submitted synthetic prompt')
  const headline = new RegExp('^Streamdown probe '+round.marker+'$')
  const running = page.locator('.sdr-message[data-streaming=true] .sdr-prose strong')
    .filter({hasText:headline})
  await running.waitFor()
  console.log('PASS active Streamdown message')
  round.finish()
  const done = page.locator('.sdr-message:not([data-streaming]) .sdr-prose[data-text-interaction-source]')
    .filter({has:page.locator('strong').filter({hasText:headline})})
  await done.locator('.sdr-table td').filter({hasText:new RegExp('^Finished '+round.marker+'$')}).waitFor()
  await running.waitFor({state:'hidden'})
  console.log('PASS synthetic Messages stream and settled Markdown table')
}

export async function check(url,source,tools,env) {
  const require = createRequire(join(tools,'package.json'))
  // The browser distribution unpacks under os.tmpdir() before launch.
  process.env.TMPDIR = env.TMPDIR
  process.env.HOME = env.HOME
  const engine = require('@sparticuz/chromium')
  const executablePath = await (engine.default ?? engine).executablePath()
  const {chromium} = require('playwright-core')
  const browser = await chromium.launch({executablePath,env,headless:true,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
  try {
    const context = await browser.newContext({locale:'en-US',serviceWorkers:'block'})
    await context.route('**/*',route=>new URL(route.request().url()).origin===url.origin
      ? route.continue() : route.abort())
    await context.routeWebSocket('**/*',socket=>{
      if (new URL(socket.url()).origin===url.origin.replace('http:','ws:')) socket.connectToServer()
      else socket.close()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    let crashes = 0
    page.on('pageerror',()=>crashes++)
    let errors = 0
    page.on('console',msg=>{if (msg.type()==='error') errors++})
    await page.goto(url.href,{waitUntil:'domcontentloaded'})
    console.log('Chromium',browser.version())
    const failures = []
    for (const probe of [extensions,chat]) {
      if (probe===chat) await page.goto(url.origin,{waitUntil:'domcontentloaded'})
      await ready(page)
      try { await probe(page,source) }
      catch (error) {
        failures.push(probe.name)
        console.log(JSON.stringify({failed:probe.name,reason:error.name,
          buttons:await page.getByRole('button').count(),dialogs:await page.getByRole('dialog').count(),
          composer:await page.locator('[data-composer-input]').count(),
          renderer:await page.locator('.sdr-message').count(),
          settings:await page.locator('.sdr-extensions').count()}))
        if (await page.getByRole('dialog').count()) break
      }
    }
    console.log(JSON.stringify({pageErrors:crashes,consoleErrors:errors,syntheticRequests:source.count}))
    assert.equal(failures.length,0,'Failed checks: '+failures.join(', '))
    assert.equal(crashes,0,'Uncaught browser exceptions')
  } finally { await browser.close() }
}
