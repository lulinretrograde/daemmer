import { defineConfig } from 'wxt';

export default defineConfig({
  targetBrowsers: ['chrome'],
  manifestVersion: 3,
  outDir: 'dist',
  outDirTemplate: 'daemmer{{modeSuffix}}',
  zip: { artifactTemplate: 'daemmer-{{version}}.zip' },
  imports: false,
  manifest: {
    name: 'Dämmer',
    description: 'Shows you the colors of every website and lets you change each one.',
    minimum_chrome_version: '131',
    permissions: ['storage', 'scripting', 'activeTab'],
    optional_host_permissions: ['*://*/*'],
    commands: {
      'toggle-site': {
        suggested_key: { default: 'Alt+Shift+D' },
        description: 'Turn Dämmer on or off for this website',
      },
      'toggle-all': {
        suggested_key: { default: 'Alt+Shift+A' },
        description: 'Turn Dämmer on or off everywhere',
      },
    },
  },
  hooks: {
    'build:manifestGenerated': (wxt, manifest) => {
      // Playwright cannot answer Chrome's permission dialog, so only the test build gets access up front.
      if (wxt.config.mode === 'e2e') manifest.host_permissions = ['*://*/*'];
      else delete manifest.host_permissions;
    },
  },
});
