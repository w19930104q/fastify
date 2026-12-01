'use strict'

const {
  kReply,
  kRequest,
  kState,
  kHasBeenDecorated,
  kPrivateDecorations
} = require('./symbols.js')

const {
  FST_ERR_DEC_ALREADY_PRESENT,
  FST_ERR_DEC_MISSING_DEPENDENCY,
  FST_ERR_DEC_AFTER_START,
  FST_ERR_DEC_REFERENCE_TYPE,
  FST_ERR_DEC_DEPENDENCY_INVALID_TYPE,
  FST_ERR_DEC_UNDECLARED
} = require('./errors')

function ensurePrivateStore (instance) {
  if (!instance[kPrivateDecorations]) {
    instance[kPrivateDecorations] = new Map()
  }
  return instance[kPrivateDecorations]
}

function clearPrivateDecorations (instance) {
  if (instance[kPrivateDecorations]) {
    instance[kPrivateDecorations].clear()
  }
}

function decorate (instance, name, fn, dependencies, isPrivate) {
  if (Object.hasOwn(instance, name)) {
    throw new FST_ERR_DEC_ALREADY_PRESENT(name)
  }

  if (isPrivate) {
    ensurePrivateStore(instance).set(name, fn)
    return
  }

  checkDependencies(instance, name, dependencies)

  if (fn && (typeof fn.getter === 'function' || typeof fn.setter === 'function')) {
    Object.defineProperty(instance, name, {
      get: fn.getter,
      set: fn.setter
    })
  } else {
    instance[name] = fn
  }
}

function getInstanceDecorator (name, opts) {
  if (!checkExistence(this, name)) {
    throw new FST_ERR_DEC_UNDECLARED(name, 'instance')
  }

  if (opts && opts.getPrivate && this[kPrivateDecorations] && this[kPrivateDecorations].has(name)) {
    const decorator = this[kPrivateDecorations].get(name)
    if (typeof decorator === 'function') {
      return decorator.bind(this)
    }
    return decorator
  }

  const decorator = this[name]
  if (typeof decorator === 'function') {
    return decorator.bind(this)
  }

  return decorator
}

function decorateConstructor (konstructor, name, fn, dependencies, isPrivate) {
  const instance = konstructor.prototype
  if (Object.hasOwn(instance, name) || hasKey(konstructor, name) || hasInstanceProperty(konstructor, name)) {
    throw new FST_ERR_DEC_ALREADY_PRESENT(name)
  }

  if (isPrivate) {
    ensurePrivateStore(konstructor).set(name, fn)
    return
  }

  konstructor[kHasBeenDecorated] = true
  checkDependencies(konstructor, name, dependencies)

  if (fn && (typeof fn.getter === 'function' || typeof fn.setter === 'function')) {
    Object.defineProperty(instance, name, {
      get: fn.getter,
      set: fn.setter
    })
  } else if (typeof fn === 'function') {
    instance[name] = fn
  } else {
    konstructor.props.push({ key: name, value: fn })
  }
}

function checkReferenceType (name, fn) {
  if (typeof fn === 'object' && fn && !(typeof fn.getter === 'function' || typeof fn.setter === 'function')) {
    throw new FST_ERR_DEC_REFERENCE_TYPE(name, typeof fn)
  }
}

function decorateFastify (name, fn, dependencies, opts) {
  assertNotStarted(this, name)
  const isPrivate = !!(opts && opts.private)
  decorate(this, name, fn, dependencies, isPrivate)
  return this
}

function checkExistence (instance, name) {
  if (name) {
    return name in instance ||
      (instance.prototype && name in instance.prototype) ||
      hasKey(instance, name) ||
      (instance[kPrivateDecorations] && instance[kPrivateDecorations].has(name))
  }

  return instance in this
}

function hasKey (fn, name) {
  return fn.props ? fn.props.some(p => p.key === name) : false
}

function hasInstanceProperty (konstructor, name) {
  let k = konstructor
  while (k) {
    if (k.instanceProperties && k.instanceProperties.has(name)) return true
    k = k.parent
  }
  return false
}

function checkRequestExistence (name) {
  if (name && hasKey(this[kRequest], name)) return true
  if (name && hasInstanceProperty(this[kRequest], name)) return true
  if (name && this[kRequest][kPrivateDecorations] && this[kRequest][kPrivateDecorations].has(name)) return true
  return checkExistence(this[kRequest].prototype, name)
}

function checkReplyExistence (name) {
  if (name && hasKey(this[kReply], name)) return true
  if (name && hasInstanceProperty(this[kReply], name)) return true
  if (name && this[kReply][kPrivateDecorations] && this[kReply][kPrivateDecorations].has(name)) return true
  return checkExistence(this[kReply].prototype, name)
}

function checkDependencies (instance, name, deps) {
  if (deps === undefined || deps === null) {
    return
  }

  if (!Array.isArray(deps)) {
    throw new FST_ERR_DEC_DEPENDENCY_INVALID_TYPE(name)
  }

  for (let i = 0; i !== deps.length; ++i) {
    if (!checkExistence(instance, deps[i]) && !hasInstanceProperty(instance, deps[i])) {
      throw new FST_ERR_DEC_MISSING_DEPENDENCY(deps[i])
    }
  }
}

function decorateReply (name, fn, dependencies, opts) {
  assertNotStarted(this, name)
  checkReferenceType(name, fn)
  const isPrivate = !!(opts && opts.private)
  decorateConstructor(this[kReply], name, fn, dependencies, isPrivate)
  return this
}

function decorateRequest (name, fn, dependencies, opts) {
  assertNotStarted(this, name)
  checkReferenceType(name, fn)
  const isPrivate = !!(opts && opts.private)
  decorateConstructor(this[kRequest], name, fn, dependencies, isPrivate)
  return this
}

function assertNotStarted (instance, name) {
  if (instance[kState].started) {
    throw new FST_ERR_DEC_AFTER_START(name)
  }
}

module.exports = {
  add: decorateFastify,
  exist: checkExistence,
  existRequest: checkRequestExistence,
  existReply: checkReplyExistence,
  dependencies: checkDependencies,
  decorateReply,
  decorateRequest,
  getInstanceDecorator,
  hasKey,
  clearPrivateDecorations
}
