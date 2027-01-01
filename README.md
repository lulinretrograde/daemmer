# Dämmer

A Chrome extension that displays websites in dark colors, shows you the colors of the open page and lets you change each one.

## Install

Needs Node 22 and Chrome 131 or newer.

```sh
npm ci
npm run build
```

Open `chrome://extensions`, turn on developer mode, choose "Load unpacked" and select `.output/chrome-mv3`. Then open a website, click the moon and allow access.

## Work on it

`npm run dev` starts Chrome with the extension and reloads it after each change. `npm run check` runs the type check, all tests and the text check. `node tests/live.mjs` tries 20 real websites and saves screenshots to `tests/live-results`.

Dämmer is available under the MIT License, see `LICENSE`. The font M PLUS Rounded 1c is licensed under the SIL Open Font License, see `assets/fonts/LICENSE.txt`.
