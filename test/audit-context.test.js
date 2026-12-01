'use strict'

const { test } = require('node:test')
const Fastify = require('..')
const {
  getAuditStore,
  getAuditChain,
  setAuditField,
  getAuditField,
  symbols
} = require('../lib/audit-context')

test('each request receives its own audit context with unique requestId', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/', (request, reply) => {
    const store = getAuditStore()
    t.assert.ok(store, 'audit store exists')
    t.assert.ok(store.requestId, 'requestId is set')
    t.assert.strictEqual(store.requestId, request.id)
    return { requestId: store.requestId }
  })

  const res1 = await app.inject({ method: 'GET', url: '/' })
  const res2 = await app.inject({ method: 'GET', url: '/' })

  t.assert.notStrictEqual(
    res1.json().requestId,
    res2.json().requestId,
    'concurrent requests have different requestIds'
  )
})

test('concurrent requests do not share audit context', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/', async (request, reply) => {
    const store = getAuditStore()
    setAuditField('customField', request.id)
    await new Promise(resolve => setTimeout(resolve, 10))
    const retrieved = getAuditField('customField')
    t.assert.strictEqual(retrieved, request.id)
    return { customField: retrieved }
  })

  const results = await Promise.all(
    ['a', 'b', 'c'].map(id =>
      app.inject({
        method: 'GET',
        url: '/',
        headers: { 'x-request-id': id }
      })
    )
  )

  const fields = results.map(r => r.json().customField)
  t.assert.strictEqual(new Set(fields).size, 3, 'three unique request ids')
})

test('nested inject calls preserve outer context after inner returns', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/inner', (request, reply) => {
    const store = getAuditStore()
    return { innerRequestId: store.requestId }
  })

  app.get('/outer', async (request, reply) => {
    const outerStore = getAuditStore()
    const outerId = outerStore.requestId

    const innerRes = await app.inject({ method: 'GET', url: '/inner' })
    const innerBody = innerRes.json()

    const restoredStore = getAuditStore()
    t.assert.strictEqual(restoredStore.requestId, outerId, 'outer context restored after nested inject')
    t.assert.notStrictEqual(innerBody.innerRequestId, outerId, 'inner has different requestId')

    return { outerRequestId: outerId, innerRequestId: innerBody.innerRequestId }
  })

  const res = await app.inject({ method: 'GET', url: '/outer' })
  const body = res.json()

  t.assert.ok(body.outerRequestId)
  t.assert.ok(body.innerRequestId)
  t.assert.notStrictEqual(body.outerRequestId, body.innerRequestId)
})

test('audit chain tracks nesting hierarchy', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/leaf', (request, reply) => {
    const chain = getAuditChain()
    return { chain: chain.map(c => c.requestId), depth: chain.length }
  })

  app.get('/mid', async (request, reply) => {
    const innerRes = await app.inject({ method: 'GET', url: '/leaf' })
    const innerBody = innerRes.json()
    const outerChain = getAuditChain()
    return {
      outerDepth: outerChain.length,
      innerDepth: innerBody.depth,
      innerChain: innerBody.chain
    }
  })

  app.get('/root', async (request, reply) => {
    const innerRes = await app.inject({ method: 'GET', url: '/mid' })
    const innerBody = innerRes.json()
    const rootChain = getAuditChain()
    return {
      rootDepth: rootChain.length,
      midOuterDepth: innerBody.outerDepth,
      leafInnerDepth: innerBody.innerDepth,
      rootChain: rootChain.map(c => c.requestId)
    }
  })

  const res = await app.inject({ method: 'GET', url: '/root' })
  const body = res.json()

  t.assert.strictEqual(body.rootDepth, 1, 'root sees only its own context')
  t.assert.strictEqual(body.midOuterDepth, 2, 'mid sees root + its own')
  t.assert.strictEqual(body.leafInnerDepth, 3, 'leaf sees root + mid + its own')
})

test('setAuditField and getAuditField work within context', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/', (request, reply) => {
    setAuditField('traceId', `trace-${request.id}`)
    setAuditField('spanId', `span-${request.id}`)
    const store = getAuditStore()
    return {
      traceId: store.traceId,
      spanId: store.spanId,
      requestId: store.requestId
    }
  })

  const res = await app.inject({ method: 'GET', url: '/' })
  const body = res.json()
  t.assert.ok(body.traceId.startsWith('trace-req-'))
  t.assert.ok(body.spanId.startsWith('span-req-'))
})

test('nested inject does not leak inner fields to outer context', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/inner', (request, reply) => {
    setAuditField('innerSecret', 'inner-value')
    setAuditField('traceId', 'inner-trace')
    return { ok: true }
  })

  app.get('/outer', async (request, reply) => {
    setAuditField('outerSecret', 'outer-value')
    setAuditField('traceId', 'outer-trace')

    await app.inject({ method: 'GET', url: '/inner' })

    const store = getAuditStore()
    t.assert.strictEqual(getAuditField('outerSecret'), 'outer-value')
    t.assert.strictEqual(getAuditField('traceId'), 'outer-trace')
    t.assert.strictEqual(getAuditField('innerSecret'), undefined, 'inner fields not leaked')

    return { outerSecret: store.outerSecret, traceId: store.traceId }
  })

  const res = await app.inject({ method: 'GET', url: '/outer' })
  const body = res.json()
  t.assert.strictEqual(body.outerSecret, 'outer-value')
  t.assert.strictEqual(body.traceId, 'outer-trace')
})

test('deeply nested calls maintain correct audit chain', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/level3', (request, reply) => {
    const chain = getAuditChain()
    return { level: 3, depth: chain.length, id: chain[0].requestId }
  })

  app.get('/level2', async (request, reply) => {
    const chain2 = getAuditChain()
    const res = await app.inject({ method: 'GET', url: '/level3' })
    const body = res.json()
    return { level: 2, depth: chain2.length, innerDepth: body.depth }
  })

  app.get('/level1', async (request, reply) => {
    const chain1 = getAuditChain()
    const res = await app.inject({ method: 'GET', url: '/level2' })
    const body = res.json()

    const restoredChain = getAuditChain()
    t.assert.strictEqual(restoredChain.length, chain1.length)
    t.assert.strictEqual(restoredChain[0].requestId, chain1[0].requestId)

    return { level: 1, depth: chain1.length, innerDepth: body.depth, leafDepth: body.innerDepth }
  })

  const res = await app.inject({ method: 'GET', url: '/level1' })
  const body = res.json()
  t.assert.strictEqual(body.depth, 1)
  t.assert.strictEqual(body.innerDepth, 2)
  t.assert.strictEqual(body.leafDepth, 3)
})

test('parent reference tracks nesting', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/inner', (request, reply) => {
    const store = getAuditStore()
    return {
      hasParent: store.parent !== null,
      parentId: store.parent ? store.parent.requestId : null
    }
  })

  app.get('/outer', async (request, reply) => {
    const outerStore = getAuditStore()
    t.assert.strictEqual(outerStore.parent, null, 'root request has no parent')

    const res = await app.inject({ method: 'GET', url: '/inner' })
    const innerBody = res.json()

    t.assert.strictEqual(innerBody.hasParent, true, 'inner request has parent')
    t.assert.strictEqual(innerBody.parentId, outerStore.requestId, 'inner parent is outer')

    return { parentMatch: innerBody.parentId === outerStore.requestId }
  })

  const res = await app.inject({ method: 'GET', url: '/outer' })
  t.assert.strictEqual(res.json().parentMatch, true)
})

test('concurrent nested calls do not swap contexts', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.get('/slow-inner', async (request, reply) => {
    await new Promise(resolve => setTimeout(resolve, 30))
    const store = getAuditStore()
    return { id: store.requestId }
  })

  app.get('/fast-inner', async (request, reply) => {
    const store = getAuditStore()
    return { id: store.requestId }
  })

  app.get('/caller-a', async (request, reply) => {
    const outerId = getAuditStore().requestId
    const res = await app.inject({ method: 'GET', url: '/slow-inner' })
    const body = res.json()
    const restoredId = getAuditStore().requestId
    return { outerId, innerId: body.id, restoredId, consistent: outerId === restoredId }
  })

  app.get('/caller-b', async (request, reply) => {
    const outerId = getAuditStore().requestId
    const res = await app.inject({ method: 'GET', url: '/fast-inner' })
    const body = res.json()
    const restoredId = getAuditStore().requestId
    return { outerId, innerId: body.id, restoredId, consistent: outerId === restoredId }
  })

  const [resA, resB] = await Promise.all([
    app.inject({ method: 'GET', url: '/caller-a' }),
    app.inject({ method: 'GET', url: '/caller-b' })
  ])

  const bodyA = resA.json()
  const bodyB = resB.json()

  t.assert.strictEqual(bodyA.consistent, true, 'caller-a context consistent')
  t.assert.strictEqual(bodyB.consistent, true, 'caller-b context consistent')
  t.assert.notStrictEqual(bodyA.outerId, bodyB.outerId, 'two callers have different outer ids')
  t.assert.notStrictEqual(bodyA.innerId, bodyB.innerId, 'two inners have different ids')
  t.assert.notStrictEqual(bodyA.outerId, bodyA.innerId, 'caller-a outer != inner')
  t.assert.notStrictEqual(bodyB.outerId, bodyB.innerId, 'caller-b outer != inner')
  t.assert.notStrictEqual(bodyA.outerId, bodyB.innerId, 'no cross-contamination A.outer != B.inner')
  t.assert.notStrictEqual(bodyB.outerId, bodyA.innerId, 'no cross-contamination B.outer != A.inner')
})

test('audit context available in hooks', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.addHook('onRequest', async (request, reply) => {
    const store = getAuditStore()
    t.assert.ok(store, 'audit context available in onRequest hook')
    t.assert.strictEqual(store.requestId, request.id)
    setAuditField('hookTouched', true)
  })

  app.addHook('onResponse', (request, reply, done) => {
    const store = getAuditStore()
    t.assert.ok(store, 'audit context available in onResponse hook')
    t.assert.strictEqual(getAuditField('hookTouched'), true)
    done()
  })

  app.get('/', (request, reply) => {
    return { hookTouched: getAuditField('hookTouched') }
  })

  const res = await app.inject({ method: 'GET', url: '/' })
  t.assert.strictEqual(res.json().hookTouched, true)
})

test('audit context available in error handler', async (t) => {
  const app = Fastify()
  t.after(() => app.close())

  app.setErrorHandler((error, request, reply) => {
    const store = getAuditStore()
    t.assert.ok(store, 'audit context available in error handler')
    reply.code(500).send({ errorId: store.requestId })
  })

  app.get('/', (request, reply) => {
    throw new Error('boom')
  })

  const res = await app.inject({ method: 'GET', url: '/' })
  const body = res.json()
  t.assert.ok(body.errorId)
})
