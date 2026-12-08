#!/usr/bin/env node
import fs from 'node:fs/promises'

const endpoint = process.env.CDP_ENDPOINT || 'http://127.0.0.1:9223'
const pageUrl = process.env.CDP_PAGE_URL || 'http://127.0.0.1:8799/'
const expression = process.argv[2] || 'document.title'
const screenshotPath = process.argv[3] || ''
const viewportWidth = Number(process.env.CDP_WIDTH || 0)
const viewportHeight = Number(process.env.CDP_HEIGHT || 0)

const targets = await fetch(`${endpoint}/json/list`).then((response) => response.json())
const target = targets.find((item) => item.type === 'page' && item.url.startsWith(pageUrl))
if (!target) throw new Error(`没有找到页面：${pageUrl}`)

const socket = new WebSocket(target.webSocketDebuggerUrl)
let nextId = 1
const pending = new Map()
const runtimeErrors = []
const logErrors = []

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  if (message.id) {
    const task = pending.get(message.id)
    if (!task) return
    pending.delete(message.id)
    if (message.error) task.reject(new Error(message.error.message))
    else task.resolve(message.result)
    return
  }
  if (message.method === 'Runtime.exceptionThrown') {
    runtimeErrors.push(message.params?.exceptionDetails?.text || 'Runtime exception')
  }
  if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
    logErrors.push(message.params.entry.text)
  }
})

await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true })
  socket.addEventListener('error', reject, { once: true })
})

await send('Runtime.enable')
await send('Log.enable')
if (viewportWidth && viewportHeight) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: viewportWidth,
    height: viewportHeight,
    deviceScaleFactor: 1,
    mobile: viewportWidth <= 620
  })
}
const evaluation = await send('Runtime.evaluate', {
  expression,
  awaitPromise: true,
  returnByValue: true,
  userGesture: true
})

if (screenshotPath) {
  const capture = await send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true
  })
  await fs.writeFile(screenshotPath, Buffer.from(capture.data, 'base64'))
}

console.log(JSON.stringify({
  value: evaluation.result?.value,
  description: evaluation.result?.description,
  exception: evaluation.exceptionDetails?.text || null,
  runtimeErrors,
  logErrors
}, null, 2))

socket.close()
