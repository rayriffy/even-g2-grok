import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { WIDGET_DATA_ROUTE, WIDGET_GRANT_STORAGE, WIDGET_ROW_ICON, WIDGET_ROWS } from '@rayriffy/g2-grokbot-protocol'

// Sample data requires a decodable image for each slot, including unused rows.
const blankIcon = 'iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAYAAADgdz34AAAAGElEQVR42u3BAQ0AAADCoPdP7ewBFAAANwkYAAEY02pdAAAAAElFTkSuQmCC'

function sampleData(rows: readonly { name: string; reply: string }[]) {
  const response: Record<string, string> = {}
  for (const [index, row] of WIDGET_ROWS.entries()) {
    const { name = '', reply = '' } = rows[index] ?? {}
    response[row.source] = name
    response[row.expanded] = reply
    response[row.icon] = name ? WIDGET_ROW_ICON : blankIcon
    if ('preview' in row) response[row.preview] = reply
  }
  return { config: { grant: 'preview' }, response }
}

export function dashboardWidget(gatewayBase: string): Plugin {
  const assets = new Map<string, string>()
  if (gatewayBase) {
    const url = new URL(gatewayBase)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      const endpoint = gatewayBase + WIDGET_DATA_ROUTE
      const fields = WIDGET_ROWS.flatMap(row => Object.values(row))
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
        defaultData: sampleData([{ name: '', reply: 'Enable previews in Accounts.' }]),
        bindings: Object.fromEntries(fields.map(field => [field, { from: 'data.' + field }])),
      }
      assets.set('widget/manifest.json', JSON.stringify(manifest))
      assets.set('widget/layout.json', readFileSync(new URL('./layout.json', import.meta.url), 'utf8'))
      assets.set('widget/fixture.json', JSON.stringify(sampleData([
        { name: 'Scout', reply: 'Your revised agenda is ready.' },
        { name: 'Project group', reply: 'The review moved to Friday.' },
        { name: 'Studio', reply: 'I found two files to check.' },
        { name: 'Personal', reply: 'The delivery arrives tomorrow.' },
      ])))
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
