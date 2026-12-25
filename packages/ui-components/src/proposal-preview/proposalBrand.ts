import type { ProposalDocument } from './proposalRender'

export let PRODUCT = '源和储'
// 104px derivative of public/brand/源和储_注册商标_用户提供原图.png for standalone files.
export let BRAND_LOGO = 'data:image/jpeg;base64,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'
/** A website uses the name and logo that its owner chose; the desktop application carries its own. */
export async function useSiteBrand(name: string, url: string): Promise<void> {
  PRODUCT = name
  try {
    const answer = await fetch(url)
    if (!answer.ok) return
    const file = await answer.blob()
    const logo = await new Promise<string>((done, failed) => {
      const reader = new FileReader()
      reader.onload = () => done(String(reader.result))
      reader.onerror = failed
      reader.readAsDataURL(file)
    })
    if (localPhoto(logo)) BRAND_LOGO = logo
  } catch { /* The logo built into the program stays. */ }
}
export function localPhoto(src: string): boolean {
  if (src.length > 32 * 1024 * 1024) return false
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src)
  const bytes = match?.[2]
  if (!bytes || bytes.length % 4 !== 0) return false
  return match[1] === 'png' ? bytes.startsWith('iVBORw0KGgo') : bytes.startsWith('/9j/')
}

export function proposalBrand(document: ProposalDocument) {
  const selected = document.branding
  if (!selected) return { name: `${PRODUCT} · 项目方案`, logo: BRAND_LOGO }
  return { name: selected.name, logo: selected.logo && localPhoto(selected.logo) ? selected.logo : '' }
}

/** Header dimensions for presentation geometry only; actual decoders still validate the image. */
export function localPhotoDimensions(src: string): { width: number; height: number } | null {
  if (!localPhoto(src)) return null
  try {
    const bytes = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), value => value.charCodeAt(0))
    const view = new DataView(bytes.buffer)
    let width = 0, height = 0
    if (src.startsWith('data:image/png;') && bytes.length >= 24) {
      width = view.getUint32(16); height = view.getUint32(20)
    } else if (src.startsWith('data:image/jpeg;')) {
      for (let offset = 2; offset + 9 < bytes.length;) {
        if (bytes[offset] !== 255) break
        const marker = bytes[offset + 1]!, length = view.getUint16(offset + 2)
        if (length < 2 || offset + length + 2 > bytes.length) break
        if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
          height = view.getUint16(offset + 5); width = view.getUint16(offset + 7); break
        }
        offset += length + 2
      }
    }
    return width > 0 && height > 0 ? { width, height } : null
  } catch { return null }
}
