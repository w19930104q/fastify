'use strict'

const { test } = require('node:test')
const { Readable } = require('node:stream')
const { kTestInternals, kRouteContext } = require('../lib/symbols')
const Request = require('../lib/request')
const Reply = require('../lib/reply')

test('rawBody drains payload when content-length exceeds limit', (t, done) => {
  t.plan(1)

  const internals = require('../lib/content-type-parser')[kTestInternals]
  const parser = {
    asString: true,
    asBuffer: false,
    bodyLimit: 10,
    fn () {}
  }

  let pushCount = 0
  const rs = new Readable({
    read () {
      if (pushCount < 3) {
        this.push(Buffer.alloc(5))
        pushCount++
      } else {
        this.push(null)
      }
    }
  })
  rs.headers = { 'content-length': 20 }

  const context = {
    Reply, Request, preHandler: [], onSend: [],
    _parserOptions: { limit: null }
  }
  const request = new Request('id', 'params', rs, 'query', 'log', context)
  const res = { end: () => {}, writeHead: () => {}, log: { error: () => {}, info: () => {} } }
  const reply = new Reply(res, request)
  const options = reply[kRouteContext]._parserOptions

  internals.rawBody(request, reply, options, parser, (err) => {
    t.assert.strictEqual(err.code, 'FST_ERR_CTP_BODY_TOO_LARGE')
    done()
  })
})

test('rawBody handles body within limit', (t, done) => {
  t.plan(2)

  const internals = require('../lib/content-type-parser')[kTestInternals]
  const expectedBody = Buffer.from('hello')
  const parser = {
    asString: false,
    asBuffer: true,
    bodyLimit: 1024,
    fn (req, body, cb) {
      t.assert.deepStrictEqual(body, expectedBody)
      cb(null, body)
    }
  }

  const rs = new Readable({ read () {} })
  rs.headers = { 'content-length': expectedBody.length }

  const context = {
    Reply, Request, preHandler: [], onSend: [],
    _parserOptions: { limit: null }
  }
  const request = new Request('id', 'params', rs, 'query', 'log', context)
  const res = { end: () => {}, writeHead: () => {}, log: { error: () => {}, info: () => {} } }
  const reply = new Reply(res, request)
  const options = reply[kRouteContext]._parserOptions

  internals.rawBody(request, reply, options, parser, (err) => {
    t.assert.ifError(err)
    done()
  })

  rs.emit('data', expectedBody)
  rs.emit('end')
})

test('rawBody handles empty body', (t, done) => {
  t.plan(1)

  const internals = require('../lib/content-type-parser')[kTestInternals]
  const parser = {
    asString: true,
    asBuffer: false,
    bodyLimit: 1024,
    fn (req, body, cb) { cb(null, body) }
  }

  const rs = new Readable({ read () {} })
  rs.headers = { 'content-length': 0 }

  const context = {
    Reply, Request, preHandler: [], onSend: [],
    _parserOptions: { limit: null }
  }
  const request = new Request('id', 'params', rs, 'query', 'log', context)
  const res = { end: () => {}, writeHead: () => {}, log: { error: () => {}, info: () => {} } }
  const reply = new Reply(res, request)
  const options = reply[kRouteContext]._parserOptions

  internals.rawBody(request, reply, options, parser, (err) => {
    t.assert.ifError(err)
    done()
  })

  rs.emit('end')
})
