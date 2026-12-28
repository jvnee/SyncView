import { defineConfig } from 'wxt'

export default defineConfig({
  srcDir: 'extension',
  publicDir: 'extension/public',
  zip: { excludeSources: ['dist/**', 'test-results/**', '*.log'] },
  manifest: ({ browser, mode }) => {
    const relay = mode === 'localdev' ? 'http://127.0.0.1:8787' : process.env.SYNCVIEW_RELAY
    if (!relay || (mode !== 'localdev' && !/^https:\/\/[a-z0-9.-]+$/.test(relay)))
      throw Error('Set SYNCVIEW_RELAY to the deployed HTTPS origin or run pnpm local.')
    return {
      name: 'SyncView: Watch Together & Watch Party',
      description:
        'Watch videos in sync with friends. Start a watch party, share one link, and play, pause and seek together.',
      permissions: [
        'activeTab',
        'scripting',
        'storage',
        ...(browser === 'firefox' ? [] : ['favicon' as const]),
      ],
      optional_host_permissions: ['https://*/*'],
      homepage_url: relay + '/',
      content_security_policy: {
        extension_pages:
          "script-src 'self'; object-src 'none'; connect-src " +
          relay.replace('http', 'ws') +
          "; base-uri 'none'",
      },
      commands: { resync: { suggested_key: { default: 'Alt+Shift+Y' }, description: 'Resync me' } },
      ...(browser === 'firefox'
        ? {
            browser_specific_settings: {
              gecko: {
                id: 'syncview@jvnee.github.io',
                strict_min_version: '142.0',
                data_collection_permissions: {
                  required: [
                    'browsingActivity',
                    'websiteActivity',
                    'websiteContent',
                    'personallyIdentifyingInfo',
                    'personalCommunications',
                    'authenticationInfo',
                  ],
                },
              },
            },
          }
        : { minimum_chrome_version: '116' }),
    }
  },
})
