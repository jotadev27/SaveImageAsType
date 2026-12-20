<p align="center">
  <img src="docs/banner.png" alt="Save Image As Type" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Manifest-V3-6b46ff" alt="Manifest V3">
  <img src="https://img.shields.io/badge/telemetry-none-16a34a" alt="No telemetry">
  <img src="https://img.shields.io/badge/works-offline-16a34a" alt="Works offline">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license">
</p>

<p align="center">
  <b>Right-click any image and save it as JPG, PNG, WebP, GIF, BMP, ICO, TIFF, SVG or PDF.</b><br>
  Everything happens on your device. No servers, no tracking, no accounts.
</p>

<p align="center">
  <img src="docs/menu.png" alt="Context menu" width="760">
</p>

## ✨ Features

| | |
|---|---|
| 🖼️ **10 formats** | JPG, JPEG, PNG, WebP, GIF, BMP, ICO, TIFF, SVG, PDF + *Save original* |
| 💎 **Best quality** | Lossless WebP, JPG at 100%, original bytes kept when no conversion is needed |
| 🔒 **Private** | No telemetry, no analytics, no remote code. Settings never leave your browser |
| 🌐 **Works everywhere** | Google Images, `blob:` images, sites with hotlink protection, images behind a login |
| 📴 **Offline** | Needs no server: the GIF, BMP, ICO, TIFF, PDF and SVG encoders live in this repo, the rest use your browser's own |

## 🚀 Install

Tested on **Brave**. Chrome, Edge and other **Chromium 121+** browsers use the same engine. **Firefox 142+** is supported but still in beta.

**1. Get the code**

```bash
git clone https://github.com/jotadev27/SaveImageAsType.git
```

**2. Load it**

| Browser | Steps |
|---|---|
| Chrome / Brave / Edge | Open `chrome://extensions` (or `brave://` / `edge://`), turn on **Developer mode**, click **Load unpacked** and pick the folder |
| Firefox | Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on** and pick `manifest.json` |

> Firefox removes temporary add-ons when it closes. To keep it, use Firefox Developer Edition / Nightly with `xpinstall.signatures.required` set to `false`.

## 🖱️ Usage

1. Right-click an image.
2. Choose **Save image as... → Save as PNG** (or any format).
3. The file appears in your Downloads folder.

Animated GIF/WebP images are converted as their first frame (use *Save original* to keep the animation).

The toolbar icon shows the status: **…** working, **✓** saved, **!** failed (a notification explains why).

## ⚙️ Settings

Click the extension icon to choose the formats in the menu, quality, the JPG background color, a Downloads subfolder and more.

<p align="center">
  <img src="docs/settings.png" alt="Settings page" width="560">
</p>

## 🔒 Privacy

- The only network request is downloading the image you clicked, just like the browser does.
- No analytics, ads, trackers or remote servers. The code is all here: read it.
- Settings are stored in `storage.local` and never synced.
- Firefox manifest declares `data_collection_permissions: none`.
- Permission list and how to verify everything yourself: [SECURITY.md](SECURITY.md).

## 📄 License

[MIT](LICENSE)
