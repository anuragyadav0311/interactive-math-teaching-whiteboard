/**
 * Minimal PDF writer for exported lesson boards.
 *
 * Why not a library: the only thing this feature needs is "one JPEG per page
 * plus a line of text", which PDF supports natively (`DCTDecode`), and adding a
 * PDF dependency for that would be a large bundle for a small job. Everything
 * here is written to the PDF 1.4 specification and verified by opening the
 * output in a real reader.
 *
 * The output is deterministic: the same pages produce the same bytes, which is
 * what makes the structure testable.
 */

export interface PdfTextLine {
  text: string
  /** PDF points from the left edge. */
  x: number
  /** PDF points from the bottom edge. */
  y: number
  size: number
  bold?: boolean
  /** 0–1 grey level; defaults to black. */
  grey?: number
}

export interface PdfPage {
  /** Baseline JPEG bytes (RGB). Embedded as-is with `/DCTDecode`. */
  jpeg: Uint8Array
  widthPt: number
  heightPt: number
  /**
   * Where the image sits on the page, in PDF points (origin bottom-left).
   *
   * `pixelWidth`/`pixelHeight` are the JPEG's real raster size and must be
   * declared separately: the XObject's `/Width` and `/Height` are pixels, while
   * the `cm` transform is points. Conflating them makes readers drop the image.
   */
  image: {
    x: number
    y: number
    width: number
    height: number
    pixelWidth: number
    pixelHeight: number
  }
  texts: PdfTextLine[]
}

/**
 * Characters that are not in WinAnsi but have a well-known byte. Anything else
 * outside Latin-1 becomes `?` rather than corrupting the string.
 */
const WIN_ANSI_EXTRAS: Record<string, number> = {
  '€': 0x80,
  '‚': 0x82,
  'ƒ': 0x83,
  '„': 0x84,
  '…': 0x85,
  '†': 0x86,
  '‡': 0x87,
  'ˆ': 0x88,
  '‰': 0x89,
  'Š': 0x8a,
  '‹': 0x8b,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '™': 0x99,
  'š': 0x9a,
  '›': 0x9b,
}

/** Escape a string for a PDF literal string object. */
export function encodePdfText(value: string): string {
  let out = ''
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0x3f
    let byte = codePoint
    if (codePoint > 0xff) {
      byte = WIN_ANSI_EXTRAS[character] ?? 0x3f
    }
    const ascii = String.fromCharCode(byte)
    if (ascii === '(' || ascii === ')' || ascii === '\\') {
      out += `\\${ascii}`
    } else if (byte < 0x20) {
      // Control characters would break the content stream.
      out += ' '
    } else {
      out += ascii
    }
  }
  return `(${out})`
}

function latin1(value: string): Uint8Array {
  const bytes = new Uint8Array(value.length)
  for (let index = 0; index < value.length; index += 1) {
    bytes[index] = value.charCodeAt(index) & 0xff
  }
  return bytes
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function number(value: number): string {
  // PDF has no concept of NaN/Infinity; a malformed geometry must not produce
  // an unopenable file.
  const safe = Number.isFinite(value) ? value : 0
  return Number.isInteger(safe) ? String(safe) : safe.toFixed(3).replace(/0+$/, '')
}

function contentStream(page: PdfPage): string {
  const commands: string[] = [
    // Opaque white page. The board image may have transparency at its edges.
    `1 1 1 rg 0 0 ${number(page.widthPt)} ${number(page.heightPt)} re f`,
  ]

  const { image } = page
  if (image.width > 0 && image.height > 0) {
    commands.push(
      'q',
      `${number(image.width)} 0 0 ${number(image.height)} ${number(image.x)} ${number(
        image.y,
      )} cm`,
      '/Im0 Do',
      'Q',
    )
  }

  for (const line of page.texts) {
    const font = line.bold ? '/F2' : '/F1'
    const grey = line.grey ?? 0
    commands.push(
      'BT',
      `${number(grey)} ${number(grey)} ${number(grey)} rg`,
      `${font} ${number(line.size)} Tf`,
      `${number(line.x)} ${number(line.y)} Td`,
      `${encodePdfText(line.text)} Tj`,
      'ET',
    )
  }

  return commands.join('\n')
}

/**
 * Build a complete PDF from raster pages.
 *
 * Object layout:
 *   1 catalog · 2 page tree · 3 Helvetica · 4 Helvetica-Bold
 *   5.. (3 per page) page, content stream, image
 */
export function buildPdf(pages: PdfPage[]): Uint8Array {
  if (pages.length === 0) throw new Error('A PDF needs at least one page.')

  const chunks: Uint8Array[] = []
  let offset = 0
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? latin1(data) : data
    chunks.push(bytes)
    offset += bytes.length
  }
  /** Byte offset of each object, indexed by object number. */
  const offsets: number[] = []

  const beginObject = (id: number) => {
    offsets[id] = offset
    push(`${id} 0 obj\n`)
  }
  const endObject = () => push('endobj\n')

  push('%PDF-1.4\n')
  // A binary comment marks the file as binary for tools that sniff the header.
  push('%\xe2\xe3\xcf\xd3\n')

  const pageIds = pages.map((_, index) => 5 + index * 3)

  beginObject(1)
  push('<< /Type /Catalog /Pages 2 0 R >>\n')
  endObject()

  beginObject(2)
  push(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${
      pages.length
    } >>\n`,
  )
  endObject()

  beginObject(3)
  push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n')
  endObject()

  beginObject(4)
  push(
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\n',
  )
  endObject()

  pages.forEach((page, index) => {
    const pageId = 5 + index * 3
    const contentId = pageId + 1
    const imageId = pageId + 2

    beginObject(pageId)
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${number(page.widthPt)} ${number(
        page.heightPt,
      )}] /Resources << /XObject << /Im0 ${imageId} 0 R >> /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\n`,
    )
    endObject()

    const stream = contentStream(page)
    beginObject(contentId)
    push(`<< /Length ${stream.length} >>\nstream\n`)
    push(stream)
    push('\nendstream\n')
    endObject()

    beginObject(imageId)
    push(
      `<< /Type /XObject /Subtype /Image /Width ${number(
        page.image.pixelWidth,
      )} /Height ${number(
        page.image.pixelHeight,
      )} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    )
    push(page.jpeg)
    push('\nendstream\n')
    endObject()
  })

  const xrefOffset = offset
  const objectCount = 5 + pages.length * 3
  push(`xref\n0 ${objectCount}\n`)
  push('0000000000 65535 f \n')
  for (let id = 1; id < objectCount; id += 1) {
    const objectOffset = offsets[id] ?? 0
    push(`${String(objectOffset).padStart(10, '0')} 00000 n \n`)
  }
  push(
    `trailer\n<< /Size ${objectCount} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  )

  return concat(chunks)
}
