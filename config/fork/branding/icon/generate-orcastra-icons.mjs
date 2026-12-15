#!/usr/bin/env node
// fork(branding): derives Orcastra's icons from upstream's compiled Orca icon (macOS only: iconutil).
// Recolors the black tile to Orcastra's violet and adds an amber badge, so the mark stays Orca's.
// Run: node config/fork/branding/icon/generate-orcastra-icons.mjs
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PNG } from 'pngjs'

const ROOT = resolve(import.meta.dirname, '../../../..')
const UPSTREAM_ICNS = join(ROOT, 'resources/build/icon.icns')
const UPSTREAM_TRAY = join(ROOT, 'resources/tray')
const OUT = join(ROOT, 'resources/fork/branding')

const TILE_TOP = [124, 77, 255]
const TILE_BOTTOM = [52, 24, 150]
const BADGE = [255, 176, 32]

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const mix = (a, b, t) => a + (b - a) * t

function opaqueBounds(png, threshold) {
  let minX = png.width
  let minY = png.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (png.data[(y * png.width + x) * 4 + 3] > threshold) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minY = Math.min(minY, y)
        maxY = Math.max(maxY, y)
      }
    }
  }
  return { minX, minY, maxX, maxY }
}

function recolorAppIcon(png) {
  const tile = opaqueBounds(png, 200)
  const side = tile.maxX - tile.minX + 1
  const badge = { x: tile.minX + side * 0.19, y: tile.minY + side * 0.19, r: side * 0.075 }
  const ring = Math.max(1, side * 0.014)
  for (let y = 0; y < png.height; y++) {
    const gy = clamp01((y - tile.minY) / Math.max(1, tile.maxY - tile.minY))
    const tint = TILE_TOP.map((c, i) => mix(c, TILE_BOTTOM[i], gy))
    for (let x = 0; x < png.width; x++) {
      const o = (y * png.width + x) * 4
      const [r, g, b, a] = png.data.subarray(o, o + 4)
      const weight = clamp01((a - 64) / 191)
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
      const colored = tint.map((c) => c + (255 - c) * lum ** 0.6)
      let rgb = [r, g, b].map((c, i) => mix(c, colored[i], weight))
      // Antialiased amber dot with a white ring, in the empty top-left of the tile.
      const d = Math.hypot(x + 0.5 - badge.x, y + 0.5 - badge.y)
      const ringCover = clamp01(badge.r + ring + 0.5 - d)
      const dotCover = clamp01(badge.r + 0.5 - d)
      if (ringCover > 0 && a > 0) {
        rgb = rgb.map((c) => mix(c, 255, ringCover))
        rgb = rgb.map((c, i) => mix(c, BADGE[i], dotCover))
      }
      png.data[o] = Math.round(rgb[0])
      png.data[o + 1] = Math.round(rgb[1])
      png.data[o + 2] = Math.round(rgb[2])
    }
  }
  return png
}

// Template images are alpha-only; a cut-out dot at the top right tells the two menu bar icons apart.
function badgeTrayTemplate(png) {
  const scale = png.width / 22
  const out = new PNG({ width: png.width + Math.round(4 * scale), height: png.height })
  for (let y = 0; y < png.height; y++) {
    png.data.copy(out.data, y * out.width * 4, y * png.width * 4, (y + 1) * png.width * 4)
  }
  const cx = out.width - 2.5 * scale
  const cy = 2.5 * scale
  const r = 2 * scale
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const o = (y * out.width + x) * 4
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
      const gap = clamp01(r + scale + 0.5 - d)
      out.data[o + 3] = Math.round(out.data[o + 3] * (1 - gap))
      const dot = clamp01(r + 0.5 - d)
      if (dot > 0) {
        out.data[o] = out.data[o + 1] = out.data[o + 2] = 0
        out.data[o + 3] = Math.max(out.data[o + 3], Math.round(255 * dot))
      }
    }
  }
  return out
}

const tmp = mkdtempSync(join(tmpdir(), 'orcastra-icon-'))
try {
  const iconset = join(tmp, 'icon.iconset')
  execFileSync('iconutil', ['-c', 'iconset', UPSTREAM_ICNS, '-o', iconset])
  for (const name of readdirSync(iconset).filter((f) => f.endsWith('.png'))) {
    const file = join(iconset, name)
    writeFileSync(file, PNG.sync.write(recolorAppIcon(PNG.sync.read(readFileSync(file)))))
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(OUT, 'orcastra.icns')])
  copyFileSync(join(iconset, 'icon_512x512@2x.png'), join(OUT, 'orcastra-1024.png'))
  copyFileSync(join(iconset, 'icon_256x256.png'), join(OUT, 'orcastra-256.png'))
  for (const name of ['orca-menu-barTemplate.png', 'orca-menu-barTemplate@2x.png']) {
    const tray = badgeTrayTemplate(PNG.sync.read(readFileSync(join(UPSTREAM_TRAY, name))))
    writeFileSync(join(OUT, name.replace('orca-', 'orcastra-')), PNG.sync.write(tray))
  }
  console.log(`Orcastra icons written to ${OUT}`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
