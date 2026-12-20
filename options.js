import { FORMATS, getSettings, saveSettings, api } from './settings.js';

const $ = (id) => document.getElementById(id);
const ALL_SITES = { origins: ['<all_urls>'] };
let settings;
let statusTimer;

function flash(msg) {
  const el = $('status');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => el.classList.remove('show'), 1200);
}

async function persist() {
  await saveSettings(settings);
  flash('Saved');
}

// Firefox may not grant host access on install; offer a button.
async function checkPermissions() {
  try {
    const ok = await api.permissions.contains(ALL_SITES);
    $('permBox').hidden = ok;
  } catch (_) { /* not supported: nothing to do */ }
}

async function init() {
  settings = await getSettings();

  const grid = $('formats');
  for (const f of FORMATS) {
    const label = document.createElement('label');
    label.className = 'chip';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!settings.formats[f.id];
    cb.addEventListener('change', () => { settings.formats[f.id] = cb.checked; persist(); });
    label.append(cb, document.createTextNode(f.label));
    grid.append(label);
  }

  for (const id of ['showOriginal', 'keepOriginalWhenSame', 'gifDither', 'saveAs']) {
    $(id).checked = !!settings[id];
    $(id).addEventListener('change', () => { settings[id] = $(id).checked; persist(); });
  }

  $('quality').value = settings.quality;
  $('qualityOut').textContent = settings.quality;
  $('quality').addEventListener('input', () => { $('qualityOut').textContent = $('quality').value; });
  $('quality').addEventListener('change', () => { settings.quality = Number($('quality').value); persist(); });

  $('jpgBackground').value = settings.jpgBackground;
  $('jpgBackground').addEventListener('change', () => { settings.jpgBackground = $('jpgBackground').value; persist(); });

  $('subfolder').value = settings.subfolder;
  $('subfolder').addEventListener('change', () => { settings.subfolder = $('subfolder').value.trim(); persist(); });

  $('grant').addEventListener('click', async () => {
    try { await api.permissions.request(ALL_SITES); } catch (_) {}
    checkPermissions();
  });
  checkPermissions();
}

init();
