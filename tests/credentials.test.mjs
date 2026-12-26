import test from 'node:test'
import assert from 'node:assert/strict'
import {createCredentials} from '../server/credentials.mjs'

const mac = run => createCredentials({env:{}, platform:'darwin', run})

test('the environment takes priority and makes settings read-only', async () => {
  const calls = []
  const vault = createCredentials({
    env: {OPENAI_API_KEY:' demo-value '}, platform:'darwin', run: action => calls.push(action)
  })
  assert.equal(await vault.status(), 'env')
  assert.equal(await vault.get(), 'demo-value')
  assert.equal(await vault.configure(), false)
  assert.equal(await vault.remove(), false)
  assert.deepEqual(calls, [])
})

test('checking state never requests key material or an interactive action', async () => {
  const calls = []
  const vault = mac(action => { calls.push(action); return 'missing' })
  assert.equal(await vault.status(), 'missing')
  assert.deepEqual(calls, ['status'])
})

test('missing, canceled and confirmed native operations have distinct effects', async () => {
  let value = '', confirmed = false
  const vault = mac(action => {
    if (action === 'status') return value ? 'keychain' : 'missing'
    if (action === 'get') return value
    if (!confirmed) return false
    value = action === 'configure' ? 'sample' : ''
    return true
  })
  assert.equal(await vault.get(), '')
  assert.equal(await vault.configure(), false)
  confirmed = true
  assert.equal(await vault.configure(), true)
  assert.equal(await vault.status(), 'keychain')
  assert.equal(await vault.get(), 'sample')
  confirmed = false
  assert.equal(await vault.remove(), false)
  assert.equal(await vault.get(), 'sample')
  confirmed = true
  assert.equal(await vault.remove(), true)
  assert.equal(await vault.status(), 'missing')
})

test('a locked keychain never becomes a missing key or leaks subprocess errors', async () => {
  const vault = mac(() => { throw Error('sensitive') })
  assert.equal(await vault.status(), 'unavailable')
  for (const action of ['get','configure','remove']) {
    await assert.rejects(vault[action](), error => !String(error).includes('sensitive'))
  }
  const unexpected = mac(() => 'sensitive')
  assert.equal(await unexpected.status(), 'unavailable')
  assert.equal(await unexpected.configure(), false)
})

test('other platforms can run without invoking any macOS programs', async () => {
  const vault = createCredentials({env:{}, platform:'linux', run: () => assert.fail()})
  assert.equal(await vault.status(), 'unavailable')
  assert.equal(await vault.get(), '')
  assert.equal(await vault.configure(), false)
})
