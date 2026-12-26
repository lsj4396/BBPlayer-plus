import { cpSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { build } from 'esbuild'

process.chdir(import.meta.dirname)

const stub = resolve('src/bridge.js')

const options = {
	absWorkingDir: import.meta.dirname,
	bundle: true,
	target: 'chrome140',
	legalComments: 'eof',
	alias: {
		'@/utils/log': stub,
		'@/utils/mmkv': stub,
		'@/hooks/stores/useAppStore': stub,
		'react-native-nitro-fetch': stub,
		'@': resolve('../mobile/src'),
	},
	plugins: [
		{
			name: 'desktop-client',
			setup(builder) {
				builder.onResolve({ filter: /^\.\/client$/ }, (args) =>
					args.resolveDir.endsWith('bilibili') ? { path: stub } : undefined,
				)
			},
		},
	],
}

cpSync('ui', 'dist', { recursive: true })

cpSync('src/preload.cjs', 'dist/preload.cjs')

cpSync('../../LICENSE', 'dist/LICENSE-BBPlayer')

cpSync('../mobile/assets/images/icon.png', 'dist/icon.png')

const { version } = JSON.parse(readFileSync('package.json'))

writeFileSync(
	'dist/package.json',
	JSON.stringify({
		name: 'BBPlayerDesktop',
		productName: 'BBPlayer Desktop',
		version,
		main: 'main.cjs',
	}),
)

await build({
	...options,
	entryPoints: ['src/main.js'],
	platform: 'node',
	external: ['electron'],
	outfile: 'dist/main.cjs',
})

await build({
	...options,
	entryPoints: ['src/app.js'],
	platform: 'browser',
	outfile: 'dist/app.js',
})
