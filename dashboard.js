// FormFlow Dashboard Controller

const els = {
  formTitleDisplay: document.getElementById('formTitleDisplay'),
  connectionPill: document.getElementById('connectionPill'),
  connectionText: document.getElementById('connectionText'),
  scanBtn: document.getElementById('scanBtn'),
  refreshTabBtn: document.getElementById('refreshTabBtn'),

  statTotal: document.getElementById('statTotal'),
  statSubmitted: document.getElementById('statSubmitted'),
  statRemaining: document.getElementById('statRemaining'),
  statStatus: document.getElementById('statStatus'),

  progressLabel: document.getElementById('progressLabel'),
  progressPercent: document.getElementById('progressPercent'),
  progressBar: document.getElementById('progressBar'),

  delayInput: document.getElementById('delayInput'),
  autoPickToggle: document.getElementById('autoPickToggle'),
  screenshotToggle: document.getElementById('screenshotToggle'),
  autoSubmitToggle: document.getElementById('autoSubmitToggle'),
  startBtn: document.getElementById('startBtn'),
  pauseBtn: document.getElementById('pauseBtn'),
  stopBtn: document.getElementById('stopBtn'),
  testFillBtn: document.getElementById('testFillBtn'),

  screenshotCountBadge: document.getElementById('screenshotCountBadge'),
  downloadPdfBtn: document.getElementById('downloadPdfBtn'),
  clearScreenshotsBtn: document.getElementById('clearScreenshotsBtn'),

  fixedFieldsContainer: document.getElementById('fixedFieldsContainer'),
  addFixedFieldBtn: document.getElementById('addFixedFieldBtn'),
  addFixedRow: document.getElementById('addFixedRow'),
  newFixedFieldName: document.getElementById('newFixedFieldName'),
  confirmAddFixedBtn: document.getElementById('confirmAddFixedBtn'),
  cancelAddFixedBtn: document.getElementById('cancelAddFixedBtn'),
  ambassadorInput: document.getElementById('ambassadorInput'),
  gidInput: document.getElementById('gidInput'),
  ambassadorEmailInput: document.getElementById('ambassadorEmailInput'),

  jsonInput: document.getElementById('jsonInput'),
  jsonFileInput: document.getElementById('jsonFileInput'),
  jsonStatusText: document.getElementById('jsonStatusText'),
  detectedKeysBar: document.getElementById('detectedKeysBar'),
  loadSampleBtn: document.getElementById('loadSampleBtn'),
  clearJsonBtn: document.getElementById('clearJsonBtn'),

  mappingList: document.getElementById('mappingList'),
  autoMapBtn: document.getElementById('autoMapBtn'),

  logContainer: document.getElementById('logContainer'),
  clearLogBtn: document.getElementById('clearLogBtn')
};

let state = {
  records: [],
  jsonKeys: [],
  globalFields: { 'Ambassador Name': '', 'GID': '', 'Ambassador Email': '' },
  customFixedKeys: [],
  scannedFields: [],
  mappings: {},
  settings: { delaySec: 2.5, autoSubmit: true, autoPickUnmapped: true, saveScreenshots: true },
  runState: { status: 'idle', currentIndex: 0, submittedCount: 0, failedCount: 0 },
  screenshots: [],
  logs: []
};

const urlParams = new URLSearchParams(window.location.search);
let PANEL_TAB_ID = urlParams.get('tabId') ? Number(urlParams.get('tabId')) : null;

async function getPanelTab() {
  if (PANEL_TAB_ID) {
    try {
      const t = await chrome.tabs.get(PANEL_TAB_ID);
      if (t) return t;
    } catch (_) {}
  }
  const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (activeTabs[0]?.id) PANEL_TAB_ID = activeTabs[0].id;
  return activeTabs[0] || null;
}

function getTabStorageKey() {
  return PANEL_TAB_ID ? `tabState_${PANEL_TAB_ID}` : 'tabState_default';
}

async function loadTabState() {
  const key = getTabStorageKey();
  const data = await chrome.storage.local.get([key]);
  return data[key] || {};
}

async function saveTabState(patch) {
  const key = getTabStorageKey();
  const current = await loadTabState();
  await chrome.storage.local.set({ [key]: { ...current, ...patch } });
}

function normalize(str) {
  return (str || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/\*/g, '')
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSupportedFormUrl(url) {
  if (!url) return false;
  return (
    url.startsWith('https://docs.google.com/forms/') ||
    url.startsWith('https://forms.gle/') ||
    /^https:\/\/([a-z0-9-]+\.)*geministudentambassador\.com(\/|$)/i.test(url)
  );
}

async function ensureContentScript(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'PING' }, { frameId: 0 });
    if (ping && ping.ok && ping.version === 11) return true;
  } catch (_) {}

  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: ['content.js']
    });
    return true;
  } catch (err) {
    await addDashboardLog('error', `Script inject failed: ${err.message}`);
    return false;
  }
}

async function addDashboardLog(level, text) {
  const time = new Date().toLocaleTimeString([], { hour12: false });
  state.logs = [{ time, level, text }, ...(state.logs || [])].slice(0, 100);
  renderLogs();
  await saveTabState({ logs: state.logs });
}

async function scanActiveForm() {
  const tab = await getPanelTab();

  if (!tab || !tab.url || !isSupportedFormUrl(tab.url)) {
    els.connectionPill.className = 'status-pill disconnected';
    els.connectionText.textContent = 'No Form';
    els.formTitleDisplay.textContent = tab?.url
      ? `Unsupported site (${new URL(tab.url).hostname})`
      : 'Open a supported form tab & click Scan';
    state.scannedFields = [];
    renderMappings();
    await addDashboardLog('error', `Scan skipped: URL is ${tab?.url || 'unavailable'}`);
    return null;
  }

  const ready = await ensureContentScript(tab.id);
  if (!ready) {
    els.connectionPill.className = 'status-pill disconnected';
    els.connectionText.textContent = 'Inject Err';
    return null;
  }

  try {
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'SCAN_FORM' }, { frameId: 0 });
    if (resp && resp.ok && resp.data) {
      els.connectionPill.className = 'status-pill connected';
      els.connectionText.textContent = resp.data.isConfirmation ? 'Done Page' : 'Connected';
      els.formTitleDisplay.textContent = resp.data.title || 'Google Form';

      if (resp.data.isConfirmation) {
        await addDashboardLog('info', 'Form is currently on the Confirmation ("Submit another response") page.');
      } else if (Array.isArray(resp.data.fields)) {
        state.scannedFields = resp.data.fields;
        autoMatchMappings();
        await saveTabState({
          scannedFields: state.scannedFields,
          mappings: state.mappings
        });
        renderMappings();
        if (resp.data.fields.length === 0) {
          await addDashboardLog('error', 'Connected to page, but 0 form questions found.');
        } else {
          await addDashboardLog('info', `Scanned ${resp.data.fields.length} question(s) from form.`);
        }
      }
      return { tab, form: resp.data };
    } else {
      await addDashboardLog('error', 'No response from form page. Try clicking Refresh.');
    }
  } catch (err) {
    els.connectionPill.className = 'status-pill disconnected';
    els.connectionText.textContent = 'Reload Tab';
    await addDashboardLog('error', `Scan failed: ${err.message}`);
  }
  return null;
}

function parseJsonData(rawText, save = true) {
  const trimmed = rawText.trim();
  if (!trimmed) {
    state.records = [];
    state.jsonKeys = [];
    els.jsonStatusText.textContent = 'Paste JSON array or upload a .json file';
    els.jsonStatusText.style.color = '';
    renderKeysBar();
    renderStats();
    if (save) saveTabState({ rawJson: '', records: [] });
    return true;
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      throw new Error('JSON must be an array of user objects [ { ... }, { ... } ]');
    }
    const validRecords = parsed.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
    const keySet = new Set();
    validRecords.forEach((rec) => Object.keys(rec).forEach((k) => keySet.add(k)));

    state.records = validRecords;
    state.jsonKeys = Array.from(keySet);

    els.jsonStatusText.textContent = `✓ ${validRecords.length} valid user records loaded`;
    els.jsonStatusText.style.color = '#34d399';

    renderKeysBar();
    autoMatchMappings();
    renderMappings();
    renderStats();

    if (save) {
      saveTabState({
        rawJson: rawText,
        records: state.records,
        mappings: state.mappings
      });
    }
    return true;
  } catch (err) {
    els.jsonStatusText.textContent = `✗ Invalid JSON: ${err.message}`;
    els.jsonStatusText.style.color = '#fb7185';
    return false;
  }
}

function renderKeysBar() {
  els.detectedKeysBar.innerHTML = '';
  state.jsonKeys.forEach((key) => {
    const chip = document.createElement('span');
    chip.className = 'key-chip';
    chip.textContent = key;
    els.detectedKeysBar.appendChild(chip);
  });
}

function autoMatchMappings() {
  const globalKeys = Object.keys(state.globalFields);
  const jsonKeys = state.jsonKeys;

  state.scannedFields.forEach((field) => {
    // Keep existing manual mapping if still valid
    const existing = state.mappings[field.title];
    if (existing && existing !== '') return;

    const normQ = normalize(field.title);

    // 1. Exact match in Global Fields first
    const exactGlobal = globalKeys.find((g) => normalize(g) === normQ);
    if (exactGlobal) {
      state.mappings[field.title] = `global:${exactGlobal}`;
      return;
    }

    // 2. Exact match in JSON keys
    const exactJson = jsonKeys.find((k) => normalize(k) === normQ);
    if (exactJson) {
      state.mappings[field.title] = `json:${exactJson}`;
      return;
    }

    const isTextLike = ['text', 'email', 'paragraph', 'url', 'tel'].includes(field.type);

    // 3. Partial match in Global Fields (only for text-like fields)
    if (isTextLike) {
      const partialGlobal = globalKeys.find((g) => {
        const ng = normalize(g);
        return ng && (normQ.includes(ng) || ng.includes(normQ));
      });
      if (partialGlobal) {
        state.mappings[field.title] = `global:${partialGlobal}`;
        return;
      }

      // 4. Partial match in JSON keys (only for text-like fields)
      const partialJson = jsonKeys.find((k) => {
        const nk = normalize(k);
        return nk && (normQ.includes(nk) || nk.includes(normQ));
      });
      if (partialJson) {
        state.mappings[field.title] = `json:${partialJson}`;
        return;
      }

      // 5. Synonym fallback: "Your Gmail ID" / "Gmail Address" -> JSON "email" (ONLY for text/email inputs, never radio/checkbox!)
      if (!normQ.includes('ambassador') && (normQ.includes('gmail') || normQ.includes('email') || normQ.includes('mail'))) {
        const mailKey = jsonKeys.find((k) => {
          const nk = normalize(k);
          return nk.includes('email') || nk.includes('mail') || nk.includes('gmail');
        });
        if (mailKey) {
          state.mappings[field.title] = `json:${mailKey}`;
        }
      }
    }
  });
}

function renderMappings() {
  if (!state.scannedFields.length) {
    els.mappingList.innerHTML = '<div class="empty-state">Click <strong>Scan</strong> while on a Google Form to detect questions.</div>';
    return;
  }

  els.mappingList.innerHTML = '';
  const globalKeys = Object.keys(state.globalFields);

  state.scannedFields.forEach((field) => {
    const row = document.createElement('div');
    row.className = 'mapping-row';

    const info = document.createElement('div');
    info.className = 'q-info';
    info.innerHTML = `
      <div class="q-title" title="${escapeHtml(field.title)}">${escapeHtml(field.title)}</div>
      <div class="q-meta">
        <span class="q-type">${escapeHtml(field.type)}</span>
        ${field.required ? '<span class="q-req">*Required</span>' : ''}
      </div>
    `;

    const select = document.createElement('select');
    const currentVal = state.mappings[field.title] || '';

    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = '-- Auto-Match --';
    select.appendChild(defaultOpt);

    const skipOpt = document.createElement('option');
    skipOpt.value = '__SKIP__';
    skipOpt.textContent = '⊘ Skip Field';
    select.appendChild(skipOpt);

    if (globalKeys.length) {
      const grp = document.createElement('optgroup');
      grp.label = 'Fixed Fields (Every Form)';
      globalKeys.forEach((gKey) => {
        const opt = document.createElement('option');
        opt.value = `global:${gKey}`;
        opt.textContent = `★ ${gKey}`;
        grp.appendChild(opt);
      });
      select.appendChild(grp);
    }

    if (state.jsonKeys.length) {
      const grp = document.createElement('optgroup');
      grp.label = 'JSON User Keys';
      state.jsonKeys.forEach((jKey) => {
        const opt = document.createElement('option');
        opt.value = `json:${jKey}`;
        opt.textContent = jKey;
        grp.appendChild(opt);
      });
      select.appendChild(grp);
    }

    select.value = currentVal;
    select.addEventListener('change', () => {
      state.mappings[field.title] = select.value;
      saveTabState({ mappings: state.mappings });
    });

    row.appendChild(info);
    row.appendChild(select);
    els.mappingList.appendChild(row);
  });
}

function renderFixedFields() {
  // Keep built-in Ambassador Name & GID, plus any custom fixed fields
  const existingCustom = els.fixedFieldsContainer.querySelectorAll('[data-custom-fixed="true"]');
  existingCustom.forEach((n) => n.remove());

  els.ambassadorInput.value = state.globalFields['Ambassador Name'] || '';
  els.gidInput.value = state.globalFields['GID'] || '';
  els.ambassadorEmailInput.value = state.globalFields['Ambassador Email'] || '';

  state.customFixedKeys.forEach((key) => {
    const group = document.createElement('div');
    group.className = 'field-group';
    group.setAttribute('data-custom-fixed', 'true');

    const label = document.createElement('label');
    label.innerHTML = `<span>${escapeHtml(key)}</span>`;
    const delBtn = document.createElement('button');
    delBtn.className = 'remove-field-btn';
    delBtn.textContent = '×';
    delBtn.title = 'Remove field';
    delBtn.addEventListener('click', () => {
      state.customFixedKeys = state.customFixedKeys.filter((k) => k !== key);
      delete state.globalFields[key];
      saveTabState({
        customFixedKeys: state.customFixedKeys,
        globalFields: state.globalFields
      });
      renderFixedFields();
      renderMappings();
    });
    label.appendChild(delBtn);

    const input = document.createElement('input');
    input.type = 'text';
    input.value = state.globalFields[key] || '';
    input.placeholder = `Enter ${key}`;
    input.addEventListener('input', () => {
      state.globalFields[key] = input.value;
      saveTabState({ globalFields: state.globalFields });
    });

    group.appendChild(label);
    group.appendChild(input);
    els.fixedFieldsContainer.appendChild(group);
  });
}

function renderStats() {
  const total = state.records.length;
  const submitted = state.runState.submittedCount || 0;
  const currentIdx = state.runState.currentIndex || 0;
  const remaining = Math.max(0, total - currentIdx);
  const status = state.runState.status || 'idle';

  els.statTotal.textContent = total;
  els.statSubmitted.textContent = submitted;
  els.statRemaining.textContent = remaining;

  const statusLabels = {
    idle: 'Idle',
    running: 'Running',
    paused: 'Paused',
    completed: 'Done ✓'
  };
  els.statStatus.textContent = statusLabels[status] || status;

  const pct = total > 0 ? Math.min(100, Math.round((currentIdx / total) * 100)) : 0;
  els.progressBar.style.width = `${pct}%`;
  els.progressPercent.textContent = `${pct}%`;

  if (status === 'running' && total > 0) {
    const rec = state.records[currentIdx];
    const name = rec?.Name || rec?.name || `User #${currentIdx + 1}`;
    els.progressLabel.textContent = `Processing #${currentIdx + 1}: ${name}`;
  } else if (status === 'completed') {
    els.progressLabel.textContent = `Completed ${submitted} submissions!`;
  } else if (status === 'paused') {
    els.progressLabel.textContent = `Paused at #${currentIdx + 1} of ${total}`;
  } else {
    els.progressLabel.textContent = total > 0 ? `Ready (${total} users queued)` : 'Load JSON data to start';
  }

  // Toggle Start / Pause buttons
  if (status === 'running') {
    els.startBtn.classList.add('hidden');
    els.pauseBtn.classList.remove('hidden');
  } else {
    els.startBtn.classList.remove('hidden');
    els.pauseBtn.classList.add('hidden');
    els.startBtn.innerHTML = status === 'paused'
      ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg> Resume'
      : '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg> Start Auto-Fill';
  }
}

function renderLogs() {
  const logs = state.logs || [];
  if (!logs.length) {
    els.logContainer.innerHTML = '<div class="log-empty">No activity yet.</div>';
    return;
  }
  els.logContainer.innerHTML = '';
  logs.forEach((entry) => {
    const div = document.createElement('div');
    div.className = 'log-item';
    div.innerHTML = `
      <span class="log-time">[${escapeHtml(entry.time)}]</span>
      <span class="log-${escapeHtml(entry.level)}">${escapeHtml(entry.text)}</span>
    `;
    els.logContainer.appendChild(div);
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Event Listeners
els.scanBtn.addEventListener('click', scanActiveForm);

els.refreshTabBtn.addEventListener('click', async () => {
  const tab = await getPanelTab();
  if (!tab) return;
  await chrome.tabs.reload(tab.id);
  setTimeout(() => {
    scanActiveForm();
  }, 1500);
});

[els.ambassadorInput, els.gidInput, els.ambassadorEmailInput].forEach((input) => {
  input.addEventListener('input', () => {
    const key = input.getAttribute('data-fixed-key');
    state.globalFields[key] = input.value;
    saveTabState({ globalFields: state.globalFields });
  });
});

els.addFixedFieldBtn.addEventListener('click', () => {
  els.addFixedRow.classList.remove('hidden');
  els.newFixedFieldName.focus();
});

els.cancelAddFixedBtn.addEventListener('click', () => {
  els.newFixedFieldName.value = '';
  els.addFixedRow.classList.add('hidden');
});

els.confirmAddFixedBtn.addEventListener('click', () => {
  const name = els.newFixedFieldName.value;
  if (!name || !name.trim()) return;
  const clean = name.trim();
  if (state.globalFields[clean] !== undefined) return;
  state.customFixedKeys.push(clean);
  state.globalFields[clean] = '';
  saveTabState({
    customFixedKeys: state.customFixedKeys,
    globalFields: state.globalFields
  });
  els.newFixedFieldName.value = '';
  els.addFixedRow.classList.add('hidden');
  renderFixedFields();
  renderMappings();
});

els.jsonInput.addEventListener('input', () => {
  parseJsonData(els.jsonInput.value, true);
});

els.jsonFileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    els.jsonInput.value = ev.target.result;
    parseJsonData(ev.target.result, true);
  };
  reader.readAsText(file);
  e.target.value = '';
});

els.loadSampleBtn.addEventListener('click', () => {
  const sample = [
    {
      "Name": "Rahul Sharma",
      "Email": "rahul.sharma@example.com",
      "Phone": "9876543210",
      "Gender": "Male",
      "Interests": ["Web Dev", "AI/ML"]
    },
    {
      "Name": "Priya Verma",
      "Email": "priya.verma@example.com",
      "Phone": "9876501234",
      "Gender": "Female",
      "Interests": ["Design", "AI/ML"]
    }
  ];
  const text = JSON.stringify(sample, null, 2);
  els.jsonInput.value = text;
  parseJsonData(text, true);
});

els.clearJsonBtn.addEventListener('click', () => {
  els.jsonInput.value = '';
  parseJsonData('', true);
});

els.autoMapBtn.addEventListener('click', () => {
  state.mappings = {};
  autoMatchMappings();
  saveTabState({ mappings: state.mappings });
  renderMappings();
});

els.delayInput.addEventListener('change', () => {
  state.settings.delaySec = Math.max(1, Number(els.delayInput.value) || 2.5);
  saveTabState({ settings: state.settings });
});

function renderScreenshotsCount() {
  const count = (state.screenshots || []).length;
  els.screenshotCountBadge.textContent = `${count} saved`;
  els.downloadPdfBtn.disabled = count === 0;
}

async function stampHeaderOnScreenshot(shot) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const headerH = 44;
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height + headerH;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#091224';
      ctx.fillRect(0, 0, canvas.width, headerH);
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 18px Segoe UI, Arial, sans-serif';
      ctx.fillText(`#${shot.index}  ${shot.label || 'Submission'}  (${shot.time || ''})`, 16, 28);
      ctx.drawImage(img, 0, headerH);
      const stampedUrl = canvas.toDataURL('image/jpeg', 0.8);
      const b64 = stampedUrl.split(',')[1];
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      resolve({ width: canvas.width, height: canvas.height, bytes });
    };
    img.src = shot.dataUrl;
  });
}

async function generatePdfBlob(screenshots) {
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let totalLen = 0;

  const pushBytes = (u8) => {
    chunks.push(u8);
    totalLen += u8.length;
  };
  const pushStr = (str) => pushBytes(encoder.encode(str));

  pushStr('%PDF-1.4\n');

  const pageIds = [];
  const prepared = [];
  for (const s of screenshots) {
    prepared.push(await stampHeaderOnScreenshot(s));
  }

  // Reserve object 1 (Catalog) and 2 (Pages) -> start pages at object 3
  let nextObjId = 3;
  const bodyObjects = [];

  for (const page of prepared) {
    const pageObjId = nextObjId++;
    const contentObjId = nextObjId++;
    const imgObjId = nextObjId++;
    pageIds.push(pageObjId);

    // Scale to fit A4-like width (595pt) preserving aspect ratio
    const pdfW = 595;
    const pdfH = Math.round((page.height / page.width) * pdfW);
    const streamStr = `q ${pdfW} 0 0 ${pdfH} 0 0 cm /Im0 Do Q\n`;

    bodyObjects.push({
      id: pageObjId,
      parts: [
        `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfW} ${pdfH}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
      ]
    });

    bodyObjects.push({
      id: contentObjId,
      parts: [
        `${contentObjId} 0 obj\n<< /Length ${streamStr.length} >>\nstream\n${streamStr}endstream\nendobj\n`
      ]
    });

    bodyObjects.push({
      id: imgObjId,
      parts: [
        `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.bytes.length} >>\nstream\n`,
        page.bytes,
        `\nendstream\nendobj\n`
      ]
    });
  }

  const allObjects = [
    { id: 1, parts: ['1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'] },
    { id: 2, parts: [`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`] },
    ...bodyObjects
  ];

  for (const obj of allObjects) {
    offsets[obj.id] = totalLen;
    for (const part of obj.parts) {
      if (typeof part === 'string') pushStr(part);
      else pushBytes(part);
    }
  }

  const xrefPos = totalLen;
  pushStr(`xref\n0 ${allObjects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= allObjects.length; id++) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${allObjects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);

  return new Blob(chunks, { type: 'application/pdf' });
}

els.autoPickToggle.addEventListener('change', () => {
  state.settings.autoPickUnmapped = els.autoPickToggle.checked;
  saveTabState({ settings: state.settings });
});

els.screenshotToggle.addEventListener('change', () => {
  state.settings.saveScreenshots = els.screenshotToggle.checked;
  saveTabState({ settings: state.settings });
});

els.downloadPdfBtn.addEventListener('click', async () => {
  if (!state.screenshots || !state.screenshots.length) return;
  els.downloadPdfBtn.disabled = true;
  els.downloadPdfBtn.textContent = 'Building...';
  try {
    const blob = await generatePdfBlob(state.screenshots);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FormFiller-Submissions-${Date.now()}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    await addDashboardLog('success', `Exported ${state.screenshots.length} screenshot(s) to PDF.`);
  } catch (err) {
    await addDashboardLog('error', `PDF export failed: ${err.message}`);
  } finally {
    els.downloadPdfBtn.textContent = 'Download PDF';
    renderScreenshotsCount();
  }
});

els.clearScreenshotsBtn.addEventListener('click', async () => {
  state.screenshots = [];
  await saveTabState({ screenshots: [] });
  renderScreenshotsCount();
});

els.autoSubmitToggle.addEventListener('change', () => {
  state.settings.autoSubmit = els.autoSubmitToggle.checked;
  saveTabState({ settings: state.settings });
});

els.startBtn.addEventListener('click', async () => {
  if (!state.records.length) {
    await addDashboardLog('error', 'Please load valid JSON user data first.');
    return;
  }

  const scan = await scanActiveForm();
  if (!scan) {
    await addDashboardLog('error', 'Open a Google Form tab first!');
    return;
  }

  const isResume = state.runState.status === 'paused';
  const nextRunState = {
    status: 'running',
    tabId: scan.tab.id,
    formUrl: scan.form.isConfirmation ? state.runState.formUrl : scan.tab.url,
    currentIndex: isResume ? (state.runState.currentIndex || 0) : 0,
    submittedCount: isResume ? (state.runState.submittedCount || 0) : 0,
    failedCount: isResume ? (state.runState.failedCount || 0) : 0,
    lastConfirmedIndex: isResume ? (state.runState.lastConfirmedIndex ?? -1) : -1
  };

  if (nextRunState.currentIndex >= state.records.length) {
    nextRunState.currentIndex = 0;
    nextRunState.submittedCount = 0;
  }

  state.runState = nextRunState;
  await saveTabState({
    runState: nextRunState,
    globalFields: state.globalFields,
    records: state.records,
    mappings: state.mappings,
    settings: state.settings
  });
  renderStats();

  chrome.tabs.sendMessage(scan.tab.id, { type: 'START_RUN', tabId: scan.tab.id }, { frameId: 0 });
});

els.pauseBtn.addEventListener('click', async () => {
  state.runState = { ...state.runState, status: 'paused' };
  await saveTabState({ runState: state.runState });
  renderStats();
});

els.stopBtn.addEventListener('click', async () => {
  state.runState = { status: 'idle', currentIndex: 0, submittedCount: 0, failedCount: 0, lastConfirmedIndex: -1 };
  await saveTabState({ runState: state.runState });
  renderStats();
});

els.testFillBtn.addEventListener('click', async () => {
  if (!state.records.length) {
    await addDashboardLog('error', 'Test 1 failed: Load JSON user data first.');
    return;
  }
  const scan = await scanActiveForm();
  if (!scan) {
    await addDashboardLog('error', 'Test 1 failed: No Google Form tab found.');
    return;
  }
  const idx = state.runState.currentIndex || 0;
  const record = state.records[idx] || state.records[0];
  try {
    const resp = await chrome.tabs.sendMessage(scan.tab.id, {
      type: 'TEST_FILL_ONE',
      record,
      records: state.records,
      globalFields: state.globalFields,
      mappings: state.mappings,
      settings: state.settings
    }, { frameId: 0 });
    const msg = resp?.isBulk
      ? `Test Bulk: Filled ${resp.filledCount} participant(s) on this page.`
      : `Test 1: Filled ${resp?.filledCount ?? 0} field(s) on form.`;
    await addDashboardLog('success', msg);
  } catch (err) {
    await addDashboardLog('error', `Test 1 error: ${err.message}`);
  }
});

els.clearLogBtn.addEventListener('click', async () => {
  state.logs = [];
  await saveTabState({ logs: [] });
  renderLogs();
});

// Auto-refresh when THIS panel's own tab finishes reloading
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status !== 'complete' || tabId !== PANEL_TAB_ID) return;
  scanActiveForm();
});

// Sync live updates from content script for THIS tab only
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const key = getTabStorageKey();
  if (!changes[key]) return;
  const nextVal = changes[key].newValue || {};
  if (nextVal.runState) {
    state.runState = nextVal.runState;
    renderStats();
  }
  if (nextVal.logs) {
    state.logs = nextVal.logs;
    renderLogs();
  }
  if (nextVal.screenshots) {
    state.screenshots = nextVal.screenshots;
    renderScreenshotsCount();
  }
});

// Initialize on load
(async function init() {
  await getPanelTab();
  const data = await loadTabState();

  if (data.globalFields) {
    state.globalFields = {
      'Ambassador Name': '',
      'GID': '',
      'Ambassador Email': '',
      ...data.globalFields
    };
  }
  if (data.customFixedKeys) state.customFixedKeys = data.customFixedKeys;
  if (data.scannedFields) state.scannedFields = data.scannedFields;
  if (data.mappings) state.mappings = data.mappings;
  if (data.settings) state.settings = data.settings;
  if (data.runState) state.runState = data.runState;
  if (data.screenshots) state.screenshots = data.screenshots;
  if (data.logs) state.logs = data.logs;

  els.delayInput.value = state.settings.delaySec ?? 2.5;
  els.autoPickToggle.checked = state.settings.autoPickUnmapped !== false;
  els.screenshotToggle.checked = state.settings.saveScreenshots !== false;
  els.autoSubmitToggle.checked = state.settings.autoSubmit !== false;

  renderScreenshotsCount();

  renderFixedFields();
  if (data.rawJson) {
    els.jsonInput.value = data.rawJson;
    parseJsonData(data.rawJson, false);
  } else {
    renderStats();
  }
  renderMappings();
  renderLogs();
  await scanActiveForm();
})();
