import { describe, expect, it } from 'vitest'
import { buildPdf, encodePdfText, type PdfPage } from './pdf.ts'

/**
 * A real 2×2 baseline JPEG (blue), produced by a browser canvas encoder. The
 * tests only assert structure, but using a genuine JPEG keeps the fixture
 * honest about what the writer receives.
 */
const TINY_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABwj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCXgKgEj//Z'

const jpeg = Uint8Array.from(Buffer.from(TINY_JPEG_BASE64, 'base64'))

function page(overrides: Partial<PdfPage> = {}): PdfPage {
  return {
    jpeg,
    widthPt: 595.276,
    heightPt: 841.89,
    image: {
      x: 0,
      y: 0,
      width: 595.276,
      height: 841.89,
      pixelWidth: 1240,
      pixelHeight: 1754,
    },
    texts: [
      { text: 'Quadratics', x: 19.2, y: 800, size: 14.4, bold: true },
      { text: 'Room MATH-1 · exported 2026-12-03 10:00 UTC', x: 19.2, y: 790, size: 8.64 },
      { text: 'Page 1 of 1', x: 19.2, y: 9.6, size: 7.68 },
    ],
    ...overrides,
  }
}

function asText(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) out += String.fromCharCode(byte)
  return out
}

describe('PDF structure', () => {
  it('starts with a PDF header and ends with EOF', () => {
    const text = asText(buildPdf([page()]))
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
  })

  it('declares a catalog, a page tree and one page object per page', () => {
    const text = asText(buildPdf([page(), page()]))
    expect(text).toContain('/Type /Catalog')
    expect(text).toContain('/Type /Pages')
    expect(text).toContain('/Count 2')
    expect(text.match(/\/Type \/Page\b/g)).toHaveLength(2)
  })

  it('writes an xref table whose offsets point at their objects', () => {
    const bytes = buildPdf([page(), page()])
    const text = asText(bytes)
    const startxref = Number(text.match(/startxref\n(\d+)\n/)?.[1])
    expect(Number.isFinite(startxref)).toBe(true)

    const xref = text.slice(startxref)
    expect(xref.startsWith('xref')).toBe(true)

    const entries = Array.from(xref.matchAll(/^(\d{10}) (\d{5}) ([nf]) $/gm))
    // One free entry plus one per object.
    const objectCount = Number(text.match(/\/Size (\d+)/)?.[1])
    expect(entries).toHaveLength(objectCount)

    for (let id = 1; id < objectCount; id += 1) {
      const offset = Number(entries[id][1])
      expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`)
    }
  })

  it('declares the JPEG pixel size, not the placement size', () => {
    // A mismatch here makes readers drop the image or garble its scanlines.
    const text = asText(
      buildPdf([
        page({
          image: {
            x: 10,
            y: 20,
            width: 100,
            height: 200,
            pixelWidth: 1240,
            pixelHeight: 1754,
          },
        }),
      ]),
    )
    expect(text).toContain('/Width 1240 /Height 1754')
    // The placement lives in the transform, in points.
    expect(text).toContain('100 0 0 200 10 20 cm')
  })

  it('embeds the JPEG bytes verbatim with DCTDecode', () => {
    const bytes = buildPdf([page()])
    const text = asText(bytes)
    expect(text).toContain('/Filter /DCTDecode')
    expect(text).toContain(`/Length ${jpeg.length}`)
    expect(text.indexOf('\xff\xd8\xff')).toBeGreaterThan(-1)
  })

  it('draws a white page background before the image', () => {
    const text = asText(buildPdf([page()]))
    expect(text).toContain('1 1 1 rg 0 0 595.276 841.89 re f')
  })

  it('refuses to build a document with no pages', () => {
    expect(() => buildPdf([])).toThrow(/at least one page/i)
  })

  it('is deterministic for the same input', () => {
    expect(Array.from(buildPdf([page()]))).toEqual(Array.from(buildPdf([page()])))
  })
})

describe('PDF text encoding', () => {
  it('escapes the characters that would end a string early', () => {
    expect(encodePdfText('a (b) c\\d')).toBe('(a \\(b\\) c\\\\d)')
  })

  it('maps typographic punctuation into WinAnsi', () => {
    const encoded = encodePdfText('A — B · C')
    expect(encoded).toContain('\x97')
    expect(encoded).not.toContain('—')
  })

  it('replaces characters outside WinAnsi instead of corrupting the stream', () => {
    expect(encodePdfText('∑ x')).toBe('(? x)')
  })

  it('replaces control characters with spaces', () => {
    expect(encodePdfText('a\nb')).toBe('(a b)')
  })
})
