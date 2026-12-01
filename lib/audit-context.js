'use strict'

const { AsyncLocalStorage } = require('node:async_hooks')

const storage = new AsyncLocalStorage()

const kAuditStore = Symbol('fastify.auditStore')
const kParentStore = Symbol('fastify.auditParent')

function defaultGenReqId () {
  const maxInt = 2147483647
  let nextReqId = 0
  return function () {
    nextReqId = (nextReqId + 1) & maxInt
    return `req-${nextReqId.toString(36)}`
  }
}

const genReqId = defaultGenReqId()

function createAuditStore (requestId, parentStore) {
  return {
    requestId: requestId || genReqId(),
    traceId: null,
    spanId: null,
    [kParentStore]: parentStore || null,
    get parent () {
      return this[kParentStore]
    }
  }
}

function getAuditStore () {
  return storage.getStore() || null
}

function enterAuditContext (requestId) {
  const parent = getAuditStore()
  const store = createAuditStore(requestId, parent)
  return { store, exit: () => storage.enterWith(parent) }
}

function enterAuditContextWith (store) {
  const prev = storage.getStore()
  storage.enterWith(store)
  return () => storage.enterWith(prev)
}

function runInAuditContext (store, fn, ...args) {
  return storage.run(store, fn, ...args)
}

function runNewAuditContext (requestId, fn, ...args) {
  const parent = getAuditStore()
  const store = createAuditStore(requestId, parent)
  return storage.run(store, fn, ...args)
}

function setAuditField (key, value) {
  const store = storage.getStore()
  if (store) {
    store[key] = value
  }
}

function getAuditField (key) {
  const store = storage.getStore()
  if (store) {
    return store[key]
  }
  return undefined
}

function initRequestAudit (requestId) {
  return createAuditStore(requestId, storage.getStore() || null)
}

function getAuditChain () {
  const chain = []
  let store = storage.getStore()
  while (store) {
    chain.push({
      requestId: store.requestId,
      traceId: store.traceId,
      spanId: store.spanId
    })
    store = store[kParentStore]
  }
  return chain
}

module.exports = {
  storage,
  getAuditStore,
  enterAuditContext,
  enterAuditContextWith,
  runInAuditContext,
  runNewAuditContext,
  setAuditField,
  getAuditField,
  initRequestAudit,
  getAuditChain,
  createAuditStore,
  genReqId,
  symbols: {
    kAuditStore,
    kParentStore
  }
}
