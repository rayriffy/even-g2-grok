import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { WIDGET_DATA_ROUTE, WIDGET_GRANT_STORAGE } from '@rayriffy/g2-grokbot-protocol'

export function dashboardWidget(gatewayBase: string): Plugin {
  const assets = new Map<string, string>()
  if (gatewayBase) {
    const url = new URL(gatewayBase)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      const endpoint = gatewayBase + WIDGET_DATA_ROUTE
      const fields = ['title', 'source', 'preview', 'expanded']
      const manifest = {
        layout: 'layout.json',
        config: { grant: { type: 'string', source: { localStorage: WIDGET_GRANT_STORAGE }, required: true } },
        interval: { seconds: 60 },
        data: {
          interval: 60,
          endpoint,
          request: { method: 'POST', url: endpoint, body: { grant: { from: 'config.grant' } } },
          responseMap: Object.fromEntries(fields.map(field => [field, '$.' + field])),
        },
        defaultData: {
          config: { grant: 'preview' },
          response: {
            title: 'Latest reply', source: 'Grok Bot', preview: 'Enable previews in Accounts.',
            expanded: 'Enable previews in Grok Bot Accounts.',
          },
        },
        bindings: Object.fromEntries(fields.map(field => [field, { from: 'data.' + field }])),
      }
      assets.set('widget/manifest.json', JSON.stringify(manifest))
      assets.set('widget/layout.json', readFileSync(new URL('./layout.json', import.meta.url), 'utf8'))
    }
  }

  return {
    name: 'grokbot-dashboard-widget',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?')[0].slice(1) ?? ''
        const asset = assets.get(path)
        if (asset === undefined) return next()
        response.setHeader('Content-Type', 'application/json')
        response.end(asset)
      })
    },
    generateBundle() {
      for (const [fileName, source] of assets) this.emitFile({ type: 'asset', fileName, source })
    },
  }
}
