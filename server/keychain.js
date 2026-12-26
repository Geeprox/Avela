ObjC.import('Security')

function query() {
  const cf = ObjC.castRefToObject
  const item = $.NSMutableDictionary.alloc.init
  item.setObjectForKey(cf($.kSecClassGenericPassword), cf($.kSecClass))
  item.setObjectForKey($('project'), cf($.kSecAttrAccount))
  item.setObjectForKey($('Avela.OpenAI'), cf($.kSecAttrService))
  return item
}

function check(code) {
  if (code !== 0) throw Error('Keychain operation failed')
}

function change(item, removing) {
  const app = Application.currentApplication()
  app.includeStandardAdditions = true
  app.activate()
  const button = removing ? '移除' : '保存'
  const options = {
    withTitle: 'Avela · OpenAI',
    buttons: ['取消', button],
    defaultButton: removing ? '取消' : button,
    cancelButton: '取消'
  }
  if (!removing) {
    options.defaultAnswer = ''
    options.hiddenAnswer = true
  }
  let answer
  try {
    answer = app.displayDialog(removing
      ? '移除 Avela 在这台 Mac 钥匙串中保存的密钥？OpenAI 上的密钥仍然有效。'
      : '输入 OpenAI 项目密钥。保存到这台 Mac 的钥匙串后，将替换 Avela 原有的密钥。', options)
  } catch (error) {
    if (error.errorNumber === -128) return false
    throw error
  }
  if (answer.buttonReturned !== button) return false
  if (removing) {
    const code = $.SecItemDelete(item)
    if (code !== Number($.errSecItemNotFound)) check(code)
    return true
  }
  const key = answer.textReturned.trim()
  if (!key) return false
  if (!/^[!-~]+$/.test(key)) throw Error('Invalid key')
  const data = $(key).dataUsingEncoding($.NSUTF8StringEncoding)
  const value = $.NSMutableDictionary.alloc.init
  value.setObjectForKey(data, ObjC.castRefToObject($.kSecValueData))
  const update = $.SecItemUpdate(item, value)
  if (update === Number($.errSecItemNotFound)) {
    item.addEntriesFromDictionary(value)
    check($.SecItemAdd(item, null))
  } else check(update)
  return true
}

function run(argv) {
  const action = argv[0]
  const item = query()
  if (action === 'configure' || action === 'remove') return JSON.stringify(change(item, action === 'remove'))
  if (action === 'status') {
    check($.SecKeychainSetUserInteractionAllowed(false))
    const result = $.SecItemCopyMatching(item, null)
    if (result === Number($.errSecItemNotFound)) return JSON.stringify('missing')
    check(result)
    return JSON.stringify('keychain')
  }
  if (action !== 'get') throw Error('Unknown command')
  item.setObjectForKey($.NSNumber.numberWithBool(true), ObjC.castRefToObject($.kSecReturnData))
  const ref = Ref()
  const result = $.SecItemCopyMatching(item, ref)
  if (result === Number($.errSecItemNotFound)) return JSON.stringify('')
  check(result)
  const data = ObjC.castRefToObject(ref[0])
  return JSON.stringify(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)))
}
