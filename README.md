# Dämmer

A Chrome extension that displays websites in dark colors, shows you the colors of the open page and lets you change each one.

## Install

Needs Chrome 131 or newer.

1. Download `daemmer-0.1.0.zip` from the [latest release](https://github.com/lulinretrograde/daemmer/releases/latest) and unzip it.
2. Open `chrome://extensions` and turn on developer mode.
3. Click "Load unpacked" and select the unzipped folder. Keep the folder, because Chrome loads Dämmer from there.
4. Open a website, click the Dämmer icon and allow access.

## Build it yourself

Needs Node 22 or newer. Run `npm ci` and `npm run build`, then load the folder `dist/daemmer` as described above.

## Work on it

`npm run dev` starts Chrome with the extension and reloads it after each change. `npm run check` runs the type check, all tests and the text check. `node tests/live.mjs` tries 20 real websites and saves screenshots to `tests/live-results`.

Dämmer is available under the MIT License, see `LICENSE`. The font M PLUS Rounded 1c is licensed under the SIL Open Font License, see `assets/fonts/LICENSE.txt`.
