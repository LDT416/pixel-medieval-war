import { defineConfig } from 'vite'

/** Rewrite absolute /art/ and /models/ references inside CSS so base './' works offline. */
function normalizeRelativeAssetUrls(css: string): string {
  return css
    .replace(/url\(\s*(['"]?)\/(art|models|fonts|campaign)\//g, 'url($1./$2/')
}

export default defineConfig({
  base: './',
  server: { host: '127.0.0.1' },
  build: {
    modulePreload: false,
    cssCodeSplit: false,
  },
  plugins: [{
    name: 'offline-game',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const page = bundle['index.html']
        if (page?.type !== 'asset') return
        let html = String(page.source)
        const inlinedFiles: string[] = []
        for (const [file, asset] of Object.entries(bundle)) {
          const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          if (asset.type === 'chunk' && asset.isEntry) {
            const tag = new RegExp('<script[^>]+src="(?:\\./)?' + escaped + '"[^>]*></script>')
            if (tag.test(html)) {
              html = html.replace(tag, () => '<script type="module">' + asset.code.replace(/<\/script/gi, '<\\/script') + '</script>')
              inlinedFiles.push(file)
            }
          } else if (asset.type === 'asset' && file.endsWith('.css')) {
            const tag = new RegExp('<link[^>]+href="(?:\\./)?' + escaped + '"[^>]*>')
            if (tag.test(html)) {
              const css = normalizeRelativeAssetUrls(String(asset.source))
              html = html.replace(tag, () => '<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style>')
              inlinedFiles.push(file)
            }
          }
        }
        // Remove standalone entry JS/CSS files that were already inlined into index.html
        for (const file of inlinedFiles) {
          delete bundle[file]
        }
        page.source = html
      },
    },
  }],
})
