import type { ProposalDocument } from './proposalRender'

export const BRAND = '源和储 · 项目方案'
// 104px derivative of public/brand/源和储_注册商标_用户提供原图.png for standalone files.
export let BRAND_LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGgAAABoCAYAAAAdHLWhAAAArklEQVR42u3RMQEAAAQAQU1EFFwIYjDc8AX+IqtHfwsTAAkQIAESIEACBEiABAiQAAkQIAECJEACBEiAAAmQAAESIAECJECABEiAAAkQIAESIEACJECABAiQAAkQIAECJEACBEiABAiQAAESIAECJECABEiAAAmQAAESIEACJECABAiQEYAECJAACRAgAQIkQAIESIAAmQBIgAAJkAABEiBAAiRAgARIgAAJECDdtZhlVBmEl46aAAAAAElFTkSuQmCC'
/** A website shows the logo that lies on its own server; the desktop application carries its logo itself. */
export async function useSiteLogo(url: string): Promise<void> {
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
  if (!selected) return { name: BRAND, logo: BRAND_LOGO }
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
