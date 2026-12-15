#!/usr/bin/env node
// fork(branding): renders Orcastra's icons from the SVG sources beside this file (macOS: iconutil).
// Rasterizes with headless Google Chrome (no window); set CHROME to another Chromium binary if needed.
// Run: node config/fork/branding/icon/generate-orcastra-icons.mjs
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const HERE = import.meta.dirname
const OUT = resolve(HERE, '../../../../resources/fork/branding')
const APP_SVG = join(HERE, 'orcastra-icon.svg')
const TRAY_SVG = join(HERE, 'orcastra-menu-barTemplate.svg')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

// Finder list views draw the smallest slots as-is, so those crop to the tile (as upstream trims them).
const TILE_CROP = '92 92 840 840'
const ICONSET = [
  ['icon_16x16.png', 16, TILE_CROP],
  ['icon_16x16@2x.png', 32, TILE_CROP],
  ['icon_32x32.png', 32, TILE_CROP],
  ['icon_32x32@2x.png', 64, TILE_CROP],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024]
]

const tmp = mkdtempSync(join(tmpdir(), 'orcastra-icon-'))

function render(svg, out, width, height = width, viewBox) {
  const page = join(tmp, 'page.html')
  const src = viewBox
    ? `data:image/svg+xml;base64,${Buffer.from(
        readFileSync(svg, 'utf8').replace(/viewBox="[^"]*"/, `viewBox="${viewBox}"`)
      ).toString('base64')}`
    : `file://${svg}`
  writeFileSync(
    page,
    `<html><body style="margin:0;background:transparent"><img src="${src}" style="display:block;width:${width}px;height:${height}px"></body></html>`
  )
  execFileSync(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      `--user-data-dir=${join(tmp, 'chrome')}`,
      '--default-background-color=00000000',
      '--force-device-scale-factor=1',
      `--window-size=${width},${height}`,
      `--screenshot=${out}`,
      `file://${page}`
    ],
    { stdio: 'ignore' }
  )
}

try {
  const iconset = join(tmp, 'icon.iconset')
  mkdirSync(iconset)
  for (const [name, size, viewBox] of ICONSET) {
    render(APP_SVG, join(iconset, name), size, size, viewBox)
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(OUT, 'orcastra.icns')])
  copyFileSync(join(iconset, 'icon_512x512@2x.png'), join(OUT, 'orcastra-1024.png'))
  copyFileSync(join(iconset, 'icon_256x256.png'), join(OUT, 'orcastra-256.png'))
  render(TRAY_SVG, join(OUT, 'orcastra-menu-barTemplate.png'), 22, 14)
  render(TRAY_SVG, join(OUT, 'orcastra-menu-barTemplate@2x.png'), 44, 28)
  console.log(`Orcastra icons written to ${OUT}`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
