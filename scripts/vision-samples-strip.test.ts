import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripMetadata } from './vision-samples-strip'

const DIR = join(import.meta.dir, '..', 'resources', 'trade_images', 'mpop')
const jpeg = new Uint8Array(readFileSync(join(DIR, 'IMG_2110.jpg')))
const png = new Uint8Array(readFileSync(join(DIR, 'IMG_2103.PNG')))

const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const bytes = (...n: number[]) => Uint8Array.from(n)
const text = (s: string) => new TextEncoder().encode(s)
const segment = (marker: number, body: Uint8Array) => cat(bytes(0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff), body)
/** An Exif APP1 with one IFD0 entry: the orientation tag (0x0112), little endian. */
const exif = (orientation: number) => segment(0xe1, cat(text('Exif\0\0'), bytes(0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0)))
/** The image with `extra` right after its start marker. */
const withJpeg = (base: Uint8Array, extra: Uint8Array) => cat(base.subarray(0, 2), extra, base.subarray(2))
const chunk = (type: string, data: Uint8Array) => cat(bytes(0, 0, 0, data.length), text(type), data, bytes(1, 2, 3, 4))
const withPng = (base: Uint8Array, extra: Uint8Array) => cat(base.subarray(0, 33), extra, base.subarray(33))

describe('stripMetadata', () => {
  const clean = stripMetadata(jpeg, 'image/jpeg').bytes
  const cleanPng = stripMetadata(png, 'image/png').bytes

  test('a JPEG loses its Exif, XMP, IPTC and comment segments byte for byte and keeps every other byte', () => {
    const dirty = withJpeg(clean, cat(exif(1), segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x/>')), segment(0xed, text('Photoshop 3.0')), segment(0xfe, text('hello'))))
    const out = stripMetadata(dirty, 'image/jpeg')
    expect(out.result).toBe('stripped')
    expect(Buffer.from(out.bytes).equals(Buffer.from(clean))).toBe(true)
  })

  test('a JPEG with nothing to strip is returned as it is', () => {
    expect(stripMetadata(clean, 'image/jpeg').result).toBe('none')
    expect(Buffer.from(stripMetadata(clean, 'image/jpeg').bytes).equals(Buffer.from(clean))).toBe(true)
  })

  test('a JPEG whose Exif turns the picture is left alone and reported kept: stripping would turn it', () => {
    const turned = withJpeg(clean, exif(6))
    const out = stripMetadata(turned, 'image/jpeg')
    expect(out.result).toBe('kept')
    expect(Buffer.from(out.bytes).equals(Buffer.from(turned))).toBe(true)
  })

  test('a JPEG that does not parse is reported kept and returned as it is', () => {
    const broken = cat(bytes(0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff), text('short'))
    const out = stripMetadata(broken, 'image/jpeg')
    expect(out.result).toBe('kept')
    expect(Buffer.from(out.bytes).equals(Buffer.from(broken))).toBe(true)
    expect(stripMetadata(text('not an image'), 'image/jpeg').result).toBe('kept')
  })

  test('a PNG loses its text, Exif and time chunks and keeps the rest', () => {
    const dirty = withPng(cleanPng, cat(chunk('tEXt', text('Author\0me')), chunk('iTXt', text('XML:com.adobe.xmp\0')), chunk('eXIf', bytes(1, 2)), chunk('tIME', bytes(0, 1, 2, 3, 4, 5, 6))))
    const out = stripMetadata(dirty, 'image/png')
    expect(out.result).toBe('stripped')
    expect(Buffer.from(out.bytes).equals(Buffer.from(cleanPng))).toBe(true)
    expect(stripMetadata(cleanPng, 'image/png').result).toBe('none')
  })

  test('a PNG that does not parse is kept; a type with no stripper is unchecked, returned as it is', () => {
    expect(stripMetadata(bytes(0x89, 0x50, 0x4e, 0x47), 'image/png').result).toBe('kept')
    const webp = text('RIFF....WEBPVP8 ')
    const out = stripMetadata(webp, 'image/webp')
    expect([out.result, Buffer.from(out.bytes).equals(Buffer.from(webp))]).toEqual(['unchecked', true])
  })
})
