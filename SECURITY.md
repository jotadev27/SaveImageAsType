# Security & Privacy

## Promise

- **No telemetry, analytics, ads, accounts or remote servers.**
- **No remote code.** Everything runs from files in this repo (CSP: `script-src 'self'`).
- **Minimal data access.** Keystrokes, history, cookies, form fields and page contents are never read. Only the URL and title of the tab you right-click are used (for the `Referer` and the file name), plus the one image you clicked.
- **Local only.** Settings live in `storage.local` (never `storage.sync`).
- **No third-party code.** Plain, readable JavaScript written for this project: no dependencies, no binaries, no WebAssembly.

The only network requests the extension makes are `GET <the image you right-clicked>` (sent with the cookies your browser already holds for that site) and, only if that fails, the same request made from inside the page you are on.

## Why each permission exists

| Permission | Used for |
|---|---|
| `contextMenus` | The *Save image as...* right-click menu |
| `downloads` | Saving the converted file |
| `storage` | Your settings (local only) |
| `host_permissions: <all_urls>` | Downloading an image from whatever site you right-click (any site can host images) |
| `scripting` + `activeTab` | Fallback for `blob:` and login-protected images: reads **only the image you clicked** from that tab |
| `declarativeNetRequestWithHostAccess` | Adds a `Referer` (page **origin only**) so hotlink-protected images load. Applies only to the extension's own requests and is removed right after. It overrides a page's `Referrer-Policy: no-referrer` for that single request, so the image host learns the page's origin |
| `notifications` | Tells you when a save failed |
| `offscreen` | Hidden page used to decode/encode images (service workers have no canvas) |

There are **no declared content scripts**. Only when a direct download fails, one small function is injected into the tab you right-clicked to read that one image. There are also no `web_accessible_resources` and no `externally_connectable`, and the extension ignores messages from anything but itself.

## Hardening

- Strict CSP: no `eval`, no inline scripts, no frames, forms or plugins. `connect-src` has to allow `http(s)` because any site can host an image, so it only blocks WebSocket and other schemes. It is **not** what keeps your data private: the code is, and you can read all of it.
- Only `http(s)`, `data:`, `blob:` and `file:` image URLs are handled.
- 256 MB size cap, enforced while the image streams in, plus a 100-megapixel limit checked from the file header before anything is decoded.
- Downloads go through the browser's `downloads` API, so file names cannot escape your Downloads folder.
- No `innerHTML`/`document.write`; the options page builds the DOM with `textContent`.

## Verify it yourself

1. Start the browser with `--log-net-log=net.json`, save a few images, and look at requests whose initiator is `chrome-extension://…`: only the image URLs appear.
2. Search the code: `grep -rnE "XMLHttpRequest|WebSocket|sendBeacon|eval\(" --include=*.js . ` (it should print nothing).
3. The extension needs no server of its own: it was tested with DNS blocked for every host except the one serving the test images.

## Reporting a vulnerability

Please open a private security advisory on the GitHub repository (Security → Report a vulnerability) instead of a public issue.
