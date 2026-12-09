import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const aliases = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === '@/utils/geo' ? new URL('../../utils/geo.ts', import.meta.url).href : specifier, context)
  },
})
const { classifyFix, shouldPublishFix, TRACKING } = await import('./tracking.ts')
aliases.deregister()

const now = 100_000
const fix = { lat: -18, lng: -63, accuracy: 600, timestamp: now - 1_000 }

test('recent approximations are valid for tracking from any location, with a separate arrival limit', () => {
  assert.equal(classifyFix(fix, undefined, now), 'valid')
  assert.equal(classifyFix({ ...fix, lat: 45, lng: -120 }, undefined, now), 'valid')
  assert.equal(classifyFix(fix, undefined, now, TRACKING.arrivalAccuracyMeters), 'imprecise')
  assert.equal(classifyFix({ ...fix, accuracy: 50 }, undefined, now, TRACKING.arrivalAccuracyMeters), 'valid')
})

test('invalid, stale, duplicate and implausibly jumping fixes are rejected', () => {
  assert.equal(classifyFix({ ...fix, accuracy: 5_001 }, undefined, now), 'imprecise')
  assert.equal(classifyFix({ ...fix, lat: Number.NaN }, undefined, now), 'imprecise')
  assert.equal(classifyFix({ ...fix, timestamp: now - TRACKING.freshMs }, undefined, now), 'old')
  assert.equal(classifyFix(fix, fix, now), 'old')
  assert.equal(classifyFix({ ...fix, lat: 0 }, { ...fix, timestamp: now - 2_000 }, now), 'jump')
})

test('a meaningful accuracy improvement publishes even when the device has not moved', () => {
  const previous = { point: { ...fix, timestamp: now - 10_000 }, at: now - TRACKING.movingPublishMs }
  assert.equal(shouldPublishFix({ ...fix, accuracy: 25 }, previous, now - 1), false)
  assert.equal(shouldPublishFix({ ...fix, accuracy: 25 }, previous, now), true)
  assert.equal(shouldPublishFix(fix, previous, now), false)
  assert.equal(shouldPublishFix({ ...fix, lat: fix.lat + 0.001 }, previous, now), true)
  assert.equal(shouldPublishFix(fix, { ...previous, at: now - TRACKING.stationaryPublishMs }, now), true)
  assert.equal(shouldPublishFix({ ...fix, timestamp: now - TRACKING.freshMs }, undefined, now), false)
})
