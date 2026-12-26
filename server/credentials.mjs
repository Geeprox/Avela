import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'

const execute = promisify(execFile)
const script = fileURLToPath(new URL('./keychain.js', import.meta.url))

async function invoke(action) {
  const {stdout} = await execute('/usr/bin/osascript', ['-l', 'JavaScript', script, action], {
    env: {PATH: '/usr/bin:/bin'}, timeout: 180_000, maxBuffer: 16_384
  })
  return JSON.parse(stdout)
}

export function createCredentials({env = process.env, platform = process.platform, run = invoke} = {}) {
  const configured = () => env.OPENAI_API_KEY?.trim()
  async function keychain(action) {
    try {
      return await run(action)
    } catch {
      throw new Error('无法访问 Avela 的钥匙串项目。')
    }
  }

  async function change(action) {
    if (configured() || platform !== 'darwin') return false
    return await keychain(action) === true
  }

  return {
    async status() {
      if (configured()) return 'env'
      if (platform !== 'darwin') return 'unavailable'
      const state = await keychain('status').catch(() => 'unavailable')
      return ['keychain','missing'].includes(state) ? state : 'unavailable'
    },
    async get() {
      const key = configured()
      if (key) return key
      if (platform !== 'darwin') return ''
      const value = await keychain('get')
      if (typeof value !== 'string' || /[\r\n]/.test(value)) throw new Error('密钥格式无效。')
      return value
    },
    configure: () => change('configure'),
    remove: () => change('remove')
  }
}

export const credentials = createCredentials()
