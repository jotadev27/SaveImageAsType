// Shared settings. Stored ONLY in storage.local (never storage.sync,
// which would upload them to the browser vendor's servers).

// Firefox exposes the promise-based `browser` namespace; Chromium uses `chrome`.
export const api = globalThis.browser || globalThis.chrome;

export const FORMATS = [
  { id: 'jpg',  label: 'JPG'  },
  { id: 'jpeg', label: 'JPEG' },
  { id: 'png',  label: 'PNG'  },
  { id: 'webp', label: 'WebP' },
  { id: 'gif',  label: 'GIF'  },
  { id: 'bmp',  label: 'BMP'  },
  { id: 'ico',  label: 'ICO'  },
  { id: 'tiff', label: 'TIFF' },
  { id: 'svg',  label: 'SVG'  },
  { id: 'pdf',  label: 'PDF'  },
];

export const DEFAULTS = {
  formats: Object.fromEntries(FORMATS.map((f) => [f.id, true])),
  showOriginal: true,          // "Save original (no conversion)" menu item
  quality: 100,                // 100 = best: lossless WebP, JPG at 100 %
  jpgBackground: '#ffffff',    // fill for transparent areas in JPG
  gifDither: true,             // Floyd–Steinberg dithering when reducing to 256 colors
  keepOriginalWhenSame: true,  // already in the target format → save the original bytes
  saveAs: false,               // ask where to save each file
  subfolder: '',               // subfolder inside Downloads
};

export async function getSettings() {
  const { settings } = await api.storage.local.get('settings');
  return {
    ...DEFAULTS,
    ...(settings || {}),
    formats: { ...DEFAULTS.formats, ...((settings && settings.formats) || {}) },
  };
}

export async function saveSettings(s) {
  await api.storage.local.set({ settings: s });
}
