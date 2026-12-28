import test from 'node:test'
import assert from 'node:assert/strict'
import { encode } from 'uqr'
import { isLocalLink, linkQrCode, maxQrBytes, quietZone, reliableQrBytes } from '../src/qrCode'

test('the path covers exactly the dark squares and keeps the quiet zone clear', () => {
  const link = 'https://stackatlas.me/#snapshot=1zH4sIAAAAAAAAA6tWKkktLlGyUlAqS8wpTtVRKi1OLYrPTFGyMjTQUcpLzE1VslJyzi_NK0ktUqoFAK5eY_0xAAAA'
  const code = linkQrCode(link)
  assert.ok(code)
  const drawn = Array.from({ length: code.size }, () => Array<boolean>(code.size).fill(false))
  for (const [, x, y, width] of code.path.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) {
    drawn[Number(y)].fill(true, Number(x), Number(x) + Number(width))
  }
  assert.deepEqual(drawn, encode(link, { ecc: 'L', border: quietZone }).data)
  const edge = [...drawn.slice(0, quietZone).flat(), ...drawn.slice(-quietZone).flat(), ...drawn.flatMap((row) => [...row.slice(0, quietZone), ...row.slice(-quietZone)])]
  assert.equal(edge.some(Boolean), false)
})

test('warns about dense codes and refuses links that do not fit', () => {
  assert.equal(linkQrCode('a'.repeat(reliableQrBytes))?.dense, false)
  assert.equal(linkQrCode('a'.repeat(reliableQrBytes))?.size, 25 * 4 + 17 + 2 * quietZone)
  assert.equal(linkQrCode('a'.repeat(reliableQrBytes + 1))?.dense, true)
  assert.ok(linkQrCode('a'.repeat(maxQrBytes)))
  assert.equal(linkQrCode('a'.repeat(maxQrBytes + 1)), null)
})

test('recognizes links that other devices cannot open', () => {
  for (const link of ['http://localhost:4173/#snapshot=1z', 'http://127.0.0.1:5173/', 'http://[::1]:8080/']) assert.equal(isLocalLink(link), true)
  for (const link of ['https://stackatlas.me/#snapshot=1z', 'http://192.168.1.20:4173/', 'https://127.example.com/']) assert.equal(isLocalLink(link), false)
})
