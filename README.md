# Reddit Video Downloader

A Chrome extension (Manifest V3) with two jobs:

1. **Download Reddit videos with sound.** A ⬇ Download button appears on every Reddit video. Clicking the toolbar icon downloads the video nearest the middle of the screen.
2. **Hide page elements with uBlock Origin-style filter rules** on any website, for example YouTube recommendation shelves or closed listings.

## Install

1. Download or clone this repo.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `reddit-video-downloader` folder.

## Filter rules

Right-click the extension icon → **Options** to edit the rules. Write one rule per line:

```
example.com##.banner
www.youtube.com##ytd-shelf-renderer:has(span:has-text(/People also watched/i))
example.com#@#.banner        ! exception
! comment
```

Supported: plain CSS (including native `:has()`), `:has-text()` (text or `/regex/flags`), `:has()` and `:not()` with procedural selectors inside, `:upward()`, `:matches-css()` and `:remove()`. Rules for a domain also apply to its subdomains, and `~domain` excludes one. The options page lists any line it can't use.

Rules that use procedural operators run again whenever the page changes. If an element stops matching, it is shown again.

The default rules are in [`default-rules.js`](reddit-video-downloader/default-rules.js).

## Video downloads

- If Reddit has a ready-made MP4 with sound at full quality, the extension saves it directly.
- Otherwise it fetches the separate video and audio streams and merges them with ffmpeg.wasm, without re-encoding.
- If merging fails, it saves a lower-quality file or the video without sound.

> **Note:** the merge step needs ffmpeg.wasm in `reddit-video-downloader/vendor/` (`vendor/ffmpeg/index.js` from `@ffmpeg/ffmpeg`, and `vendor/core/ffmpeg-core.js` + `ffmpeg-core.wasm` from `@ffmpeg/core`). Those files aren't in this repo yet, so until they're added, downloads use the fallback.

## License

[MIT](LICENSE)
