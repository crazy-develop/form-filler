// FormFlow Content Script for Google Forms
(() => {
  if (window.__formFlowMessageHandler) {
    try {
      chrome.runtime.onMessage.removeListener(window.__formFlowMessageHandler);
    } catch (_) {}
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function normalizeText(str) {
    return (str || '')
      .toLowerCase()
      .replace(/['’]s\b/g, '')
      .replace(/\*/g, '')
      .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isGoogleForm() {
    return window.location.hostname === 'docs.google.com';
  }

  function cleanTitle(raw) {
    return (raw || '')
      .replace(/\s*\*\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Robust click for Google Forms Closure jsaction buttons & controls
  function clickElementRobust(el) {
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const opts = { bubbles: true, cancelable: true, view: window };
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', opts));
      el.dispatchEvent(new MouseEvent('mousedown', opts));
      el.dispatchEvent(new PointerEvent('pointerup', opts));
      el.dispatchEvent(new MouseEvent('mouseup', opts));
    } catch (_) {}
    el.click();
  }

  // Set value on React/Closure-controlled input or textarea
  function setNativeValue(element, value) {
    const strVal = value === undefined || value === null ? '' : String(value);
    const proto = element.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(element, strVal);
    } else {
      element.value = strVal;
    }
    element.focus();
    try {
      element.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: strVal
      }));
    } catch (_) {
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  // Detect if current page is the confirmation ("Your response has been recorded") page
  function isConfirmationPage() {
    if (!isGoogleForm()) {
      return isCustomConfirmationPage();
    }
    if (window.location.pathname.includes('/formResponse')) return true;
    if (window.location.pathname.includes('/viewform')) return false;
    if (getQuestionBlocks().length > 0) return false;
    const anotherLink = findSubmitAnotherLink();
    if (anotherLink) return true;
    const bodyText = normalizeText(document.body?.innerText || '');
    return bodyText.includes('your response has been recorded');
  }

  function isCustomConfirmationPage() {
    const form = document.querySelector('form');
    const visibleInputs = Array.from(document.querySelectorAll('form input, form textarea, form select'))
      .filter((el) => el.type !== 'hidden' && el.getBoundingClientRect().width > 0);
    if (form && visibleInputs.length > 0) return false;
    const bodyText = (document.body?.innerText || '').toLowerCase();
    return (
      bodyText.includes('thanks for completing') ||
      bodyText.includes('thanks for submitting') ||
      bodyText.includes('thank you') ||
      bodyText.includes('response has been recorded') ||
      bodyText.includes('successfully submitted') ||
      bodyText.includes('survey submitted') ||
      bodyText.includes('form submitted') ||
      bodyText.includes('submit another')
    );
  }

  function findSubmitAnotherLink() {
    const links = Array.from(document.querySelectorAll('a'));
    return links.find((a) => {
      const text = normalizeText(a.textContent);
      return text.includes('submit another response') || text.includes('दूसरा जवाब');
    }) || null;
  }

  // Extract question blocks on the current visible form page
  function getQuestionBlocks() {
    let items = Array.from(document.querySelectorAll('div[role="listitem"]'));
    if (items.length === 0) {
      items = Array.from(document.querySelectorAll('.Qr7Oae, .geS5n'));
    }
    const withControl = items.filter((item) => {
      const rect = item.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      const hasHeading = item.querySelector('[role="heading"], .M7eMe, .HoXoMd');
      const hasControl = item.querySelector(
        'input:not([type="hidden"]), textarea, div[role="radio"], div[role="checkbox"], div[role="listbox"], select'
      );
      return Boolean(hasHeading && hasControl);
    });
    if (withControl.length > 0) return withControl;

    return items.filter((item) => {
      const rect = item.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return false;
      return Boolean(item.querySelector('[role="heading"], .M7eMe, .HoXoMd'));
    });
  }

  function detectQuestionInfo(block, index) {
    const headingEl = block.querySelector('[role="heading"], .M7eMe');
    const rawTitle = headingEl ? headingEl.innerText : `Question ${index + 1}`;
    const title = cleanTitle(rawTitle);
    const required = Boolean(
      block.querySelector('[aria-label*="Required"], .vnumgf') ||
      (rawTitle && rawTitle.trim().endsWith('*'))
    );

    const radioGroup = block.querySelector('div[role="radiogroup"]');
    const checkboxes = block.querySelectorAll('div[role="checkbox"]');
    const listbox = block.querySelector('div[role="listbox"]');
    const dateInput = block.querySelector('input[type="date"]');
    const timeInput = block.querySelector('input[type="time"]');
    const textInput = block.querySelector(
      'input:not([type="hidden"]):not([type="date"]):not([type="time"]), textarea'
    );

    let type = 'text';
    let options = [];

    if (radioGroup) {
      type = 'radio';
      options = Array.from(radioGroup.querySelectorAll('div[role="radio"]'))
        .map((r) => cleanTitle(r.getAttribute('data-value') || r.getAttribute('aria-label') || r.innerText))
        .filter((v) => v && v !== '__other_option__');
    } else if (checkboxes.length > 0) {
      type = 'checkbox';
      options = Array.from(checkboxes)
        .map((c) => cleanTitle(c.getAttribute('data-answer-value') || c.getAttribute('aria-label') || c.innerText))
        .filter((v) => v && v !== '__other_option__');
    } else if (listbox) {
      type = 'dropdown';
      options = Array.from(listbox.querySelectorAll('div[role="option"]'))
        .map((o) => cleanTitle(o.getAttribute('data-value') || o.innerText))
        .filter((v) => v && normalizeText(v) !== 'choose');
    } else if (dateInput) {
      type = 'date';
    } else if (timeInput) {
      type = 'time';
    } else if (textInput) {
      type = textInput.tagName === 'TEXTAREA' ? 'paragraph' : 'text';
    }

    return {
      index,
      title,
      type,
      required,
      options
    };
  }

  // ==================== CUSTOM HTML / REACT FORM SUPPORT ====================
  function getCustomInputLabel(el) {
    if (el.labels && el.labels.length > 0) {
      const txt = cleanTitle(el.labels[0].innerText);
      if (txt) return txt;
    }
    if (el.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl && lbl.innerText.trim()) return cleanTitle(lbl.innerText);
    }
    const wrapLabel = el.closest('label');
    if (wrapLabel && wrapLabel.innerText.trim()) return cleanTitle(wrapLabel.innerText);

    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return cleanTitle(aria);

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const refEl = document.getElementById(labelledBy);
      if (refEl && refEl.innerText.trim()) return cleanTitle(refEl.innerText);
    }

    // Check previous sibling or parent's previous sibling
    for (const sib of [el.previousElementSibling, el.parentElement?.previousElementSibling]) {
      if (sib && sib.innerText?.trim()) {
        const txt = cleanTitle(sib.innerText);
        if (txt && txt.length < 150) return txt;
      }
    }

    // Walk up ONLY while the container holds ONLY this single input (never jump to form/page wrapper!)
    let container = el.parentElement;
    let bestWrapper = null;
    while (container && container !== document.body && container.tagName !== 'FORM') {
      const inputsInside = container.querySelectorAll('input:not([type="hidden"]), textarea, select');
      if (inputsInside.length > 1) break;
      bestWrapper = container;
      container = container.parentElement;
    }

    if (bestWrapper) {
      const candidates = Array.from(bestWrapper.querySelectorAll('label, legend, h2, h3, h4, p, span, div'));
      for (const cand of candidates) {
        if (cand.contains(el) || el.contains(cand)) continue;
        const txt = cleanTitle(cand.innerText);
        if (txt && txt.length < 150 && !txt.toLowerCase().startsWith('please enter')) {
          return txt;
        }
      }
    }

    return cleanTitle(el.getAttribute('placeholder') || el.getAttribute('name') || 'Field');
  }

  function getCustomRadioOptionLabel(radio) {
    if (radio.id) {
      const lbl = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
      if (lbl && lbl.innerText.trim()) return cleanTitle(lbl.innerText);
    }
    const wrap = radio.closest('label');
    if (wrap && wrap.innerText.trim()) return cleanTitle(wrap.innerText);
    if (radio.nextElementSibling && radio.nextElementSibling.innerText.trim()) {
      return cleanTitle(radio.nextElementSibling.innerText);
    }
    return cleanTitle(radio.getAttribute('aria-label') || radio.value || '');
  }

  function getCustomGroupTitle(inputs) {
    const first = inputs[0];
    if (!first) return 'Question';

    // Matrix table row check
    const tr = first.closest('tr');
    if (tr) {
      const firstCell = tr.querySelector('th, td');
      if (firstCell && firstCell.innerText.trim()) {
        return cleanTitle(firstCell.innerText);
      }
    }

    const fieldset = first.closest('fieldset');
    if (fieldset) {
      const legend = fieldset.querySelector('legend');
      if (legend && legend.innerText.trim()) return cleanTitle(legend.innerText);
    }

    // Find common ancestor of all inputs in group
    let common = first.parentElement;
    while (common && common !== document.body) {
      if (inputs.every((inp) => common.contains(inp))) break;
      common = common.parentElement;
    }
    if (common) {
      const candidates = Array.from(common.querySelectorAll('label, legend, p, h3, h4, span'))
        .filter((el) => {
          const txt = el.innerText?.trim();
          if (!txt || txt.length > 220) return false;
          // Exclude elements that wrap any radio input or match an option label
          if (inputs.some((inp) => el.contains(inp))) return false;
          if (el.closest('label')) return false;
          return true;
        });
      if (candidates.length > 0) {
        return cleanTitle(candidates[0].innerText);
      }
    }
    return cleanTitle(first.name || 'Option Group');
  }

  function collectCustomFormControls() {
    const root = document.querySelector('form') || document.body;
    const controls = [];
    const seenRadioNames = new Set();
    const seenCheckboxNames = new Set();

    const allInputs = Array.from(
      root.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), textarea, select')
    ).filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    });

    for (const el of allInputs) {
      if (el.type === 'radio') {
        const groupName = el.name || `radio_${controls.length}`;
        if (seenRadioNames.has(groupName)) continue;
        seenRadioNames.add(groupName);
        const groupRadios = allInputs.filter((r) => r.type === 'radio' && r.name === el.name);
        const title = getCustomGroupTitle(groupRadios);
        const options = groupRadios.map((r) => getCustomRadioOptionLabel(r)).filter(Boolean);
        controls.push({
          kind: 'radio',
          title,
          required: groupRadios.some((r) => r.required || r.getAttribute('aria-required') === 'true'),
          options,
          elements: groupRadios
        });
      } else if (el.type === 'checkbox') {
        const groupName = el.name || `chk_${controls.length}`;
        if (seenCheckboxNames.has(groupName)) continue;
        seenCheckboxNames.add(groupName);
        const groupChks = allInputs.filter((c) => c.type === 'checkbox' && c.name === el.name);
        const title = groupChks.length > 1 ? getCustomGroupTitle(groupChks) : getCustomInputLabel(el);
        const options = groupChks.map((c) => getCustomRadioOptionLabel(c)).filter(Boolean);
        controls.push({
          kind: 'checkbox',
          title,
          required: groupChks.some((c) => c.required),
          options,
          elements: groupChks
        });
      } else if (el.tagName === 'SELECT') {
        const title = getCustomInputLabel(el);
        const options = Array.from(el.options).map((o) => cleanTitle(o.text)).filter(Boolean);
        controls.push({
          kind: 'select',
          title,
          required: el.required,
          options,
          element: el
        });
      } else if (el.getAttribute('role') === 'combobox') {
        const title = getCustomInputLabel(el);
        controls.push({
          kind: 'combobox',
          title,
          required: el.required || el.getAttribute('aria-required') === 'true',
          options: [],
          element: el
        });
      } else {
        const title = getCustomInputLabel(el);
        controls.push({
          kind: el.tagName === 'TEXTAREA' ? 'paragraph' : (el.type || 'text'),
          title,
          required: el.required || el.getAttribute('aria-required') === 'true',
          options: [],
          element: el
        });
      }
    }
    return controls;
  }

  function scanCustomForm() {
    if (isCustomConfirmationPage()) {
      return {
        isConfirmation: true,
        url: window.location.href,
        title: document.title,
        fields: []
      };
    }

    const controls = collectCustomFormControls();
    const fields = controls.map((c, idx) => ({
      index: idx,
      title: c.title,
      type: c.kind,
      required: c.required,
      options: c.options
    }));

    const headingEl = document.querySelector('h1, h2');
    const formTitle = headingEl ? cleanTitle(headingEl.innerText) : document.title;

    return {
      isConfirmation: false,
      url: window.location.href,
      title: formTitle,
      fields
    };
  }

  function scanForm() {
    if (!isGoogleForm()) {
      return scanCustomForm();
    }
    if (isConfirmationPage()) {
      return {
        isConfirmation: true,
        url: window.location.href,
        title: document.title,
        fields: []
      };
    }

    const blocks = getQuestionBlocks();
    const fields = blocks.map((block, idx) => detectQuestionInfo(block, idx));
    const formTitleEl = document.querySelector('.F9yp7e, [role="heading"][aria-level="1"]');
    const formTitle = formTitleEl ? cleanTitle(formTitleEl.innerText) : document.title;

    return {
      isConfirmation: false,
      url: window.location.href,
      title: formTitle,
      fields
    };
  }

  function findBestMatch(targetStr, candidates, getLabel) {
    const normTarget = normalizeText(targetStr);
    if (!normTarget) return null;

    // 1. Exact normalized match
    let found = candidates.find((c) => normalizeText(getLabel(c)) === normTarget);
    if (found) return found;

    // 2. Partial match (contains)
    found = candidates.find((c) => {
      const lbl = normalizeText(getLabel(c));
      return lbl && (lbl.includes(normTarget) || normTarget.includes(lbl));
    });
    return found || null;
  }

  async function fillQuestionBlock(block, value) {
    if (value === undefined || value === null || value === '') return false;

    const radioGroup = block.querySelector('div[role="radiogroup"]');
    const checkboxes = Array.from(block.querySelectorAll('div[role="checkbox"]'));
    const listbox = block.querySelector('div[role="listbox"]');
    const dateInput = block.querySelector('input[type="date"]');
    const timeInput = block.querySelector('input[type="time"]');

    // 1. Radio buttons
    if (radioGroup) {
      const radios = Array.from(radioGroup.querySelectorAll('div[role="radio"]'));
      const match = findBestMatch(String(value), radios, (r) =>
        r.getAttribute('data-value') || r.getAttribute('aria-label') || r.innerText
      );
      if (match) {
        if (match.getAttribute('aria-checked') !== 'true') {
          clickElementRobust(match);
          await sleep(100);
        }
        return true;
      }
      // Fallback: "Other" radio option
      const otherRadio = radios.find((r) => r.getAttribute('data-value') === '__other_option__');
      if (otherRadio) {
        clickElementRobust(otherRadio);
        await sleep(120);
        const otherInput = block.querySelector('input[type="text"]');
        if (otherInput) setNativeValue(otherInput, String(value));
        return true;
      }
      return false;
    }

    // 2. Checkboxes
    if (checkboxes.length > 0) {
      const desiredValues = Array.isArray(value)
        ? value.map((v) => String(v).trim()).filter(Boolean)
        : String(value).split(',').map((v) => v.trim()).filter(Boolean);

      let anyMatched = false;
      for (const desired of desiredValues) {
        const match = findBestMatch(desired, checkboxes, (c) =>
          c.getAttribute('data-answer-value') || c.getAttribute('aria-label') || c.innerText
        );
        if (match) {
          if (match.getAttribute('aria-checked') !== 'true') {
            clickElementRobust(match);
            await sleep(80);
          }
          anyMatched = true;
        }
      }
      return anyMatched;
    }

    // 3. Dropdown (listbox)
    if (listbox) {
      clickElementRobust(listbox);
      await sleep(280);

      const options = Array.from(document.querySelectorAll('div[role="option"]')).filter((opt) => {
        const rect = opt.getBoundingClientRect();
        const val = opt.getAttribute('data-value');
        return rect.width > 0 && rect.height > 0 && val !== '';
      });

      const match = findBestMatch(String(value), options, (o) =>
        o.getAttribute('data-value') || o.innerText
      );

      if (match) {
        clickElementRobust(match);
        await sleep(180);
        return true;
      } else {
        // Close dropdown if no match
        document.body.click();
        await sleep(100);
        return false;
      }
    }

    // 4. Date input
    if (dateInput) {
      dateInput.scrollIntoView({ block: 'center', behavior: 'instant' });
      setNativeValue(dateInput, String(value));
      await sleep(80);
      return true;
    }

    // 5. Time input
    if (timeInput) {
      timeInput.scrollIntoView({ block: 'center', behavior: 'instant' });
      setNativeValue(timeInput, String(value));
      await sleep(80);
      return true;
    }

    // 6. Text / Paragraph / Email / Number
    const textInput = block.querySelector(
      'input:not([type="hidden"]):not([type="date"]):not([type="time"]), textarea'
    );
    if (textInput) {
      textInput.scrollIntoView({ block: 'center', behavior: 'instant' });
      setNativeValue(textInput, String(value));
      await sleep(60);
      return true;
    }

    return false;
  }

  // Resolve value for a question title using mappings + globalFields + JSON record
  function resolveValueForQuestion(questionTitle, record, globalFields, mappings, fieldType = 'text') {
    // 1. Explicit mapping
    const mappedKey = mappings && mappings[questionTitle];
    if (mappedKey) {
      if (mappedKey === '__SKIP__') return undefined;
      if (mappedKey.startsWith('global:')) {
        const gKey = mappedKey.slice('global:'.length);
        return globalFields[gKey];
      }
      if (mappedKey.startsWith('json:')) {
        const jKey = mappedKey.slice('json:'.length);
        return record[jKey];
      }
    }

    // 2. Exact match in globalFields or JSON record keys first
    const normQ = normalizeText(questionTitle);

    for (const [gKey, gVal] of Object.entries(globalFields || {})) {
      if (gVal && normalizeText(gKey) === normQ) return gVal;
    }

    for (const [rKey, rVal] of Object.entries(record || {})) {
      if (normalizeText(rKey) === normQ) return rVal;
    }

    // Only run partial / email-synonym matching on text-like inputs (never on radio/checkbox/select!)
    const isTextLike = ['text', 'email', 'paragraph', 'url', 'tel'].includes(fieldType);
    if (!isTextLike) {
      return undefined;
    }

    // 3. Partial match fallback
    for (const [gKey, gVal] of Object.entries(globalFields || {})) {
      if (!gVal) continue;
      const normG = normalizeText(gKey);
      if (normG && (normQ.includes(normG) || normG.includes(normQ))) {
        return gVal;
      }
    }

    for (const [rKey, rVal] of Object.entries(record || {})) {
      const normR = normalizeText(rKey);
      if (normR && (normQ.includes(normR) || normR.includes(normQ))) {
        return rVal;
      }
    }

    // 4. Synonym fallback: "Your Gmail ID" / "Gmail Address" -> JSON "email" (when not ambassador)
    if (!normQ.includes('ambassador') && (normQ.includes('gmail') || normQ.includes('email') || normQ.includes('mail'))) {
      for (const [rKey, rVal] of Object.entries(record || {})) {
        const normR = normalizeText(rKey);
        if (normR.includes('email') || normR.includes('mail') || normR.includes('gmail')) {
          return rVal;
        }
      }
    }

    return undefined;
  }

  function findActionButton(type) {
    const buttons = Array.from(document.querySelectorAll('div[role="button"], button, input[type="submit"]'));
    const visibleButtons = buttons.filter((btn) => {
      const rect = btn.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && !btn.disabled;
    });

    if (type === 'next') {
      return visibleButtons.find((btn) => {
        const txt = normalizeText(btn.innerText || btn.value);
        return txt === 'next' || txt.startsWith('next ') || txt === 'आगे बढ़ें' || btn.getAttribute('jsname') === 'OCpkoe';
      }) || null;
    }

    if (type === 'submit') {
      const byJsName = document.querySelector('div[role="button"][jsname="M2UYVd"]');
      if (byJsName && byJsName.getBoundingClientRect().width > 0) return byJsName;

      return visibleButtons.find((btn) => {
        const txt = normalizeText(btn.innerText || btn.value);
        if (txt === 'next' || txt.startsWith('next ')) return false;
        return (
          txt === 'submit' ||
          txt.startsWith('submit') ||
          txt === 'send' ||
          txt === 'सबमिट करें' ||
          txt === 'सबमिट' ||
          btn.type === 'submit'
        );
      }) || null;
    }

    return null;
  }

  function pickSmartOption(options, mode = 'smart') {
    if (!options || !options.length) return -1;
    const filteredIdx = options
      .map((opt, idx) => ({ opt: normalizeText(opt), idx }))
      .filter((x) => x.opt && x.opt !== 'other' && !x.opt.includes('prefer not'));
    const pool = filteredIdx.length ? filteredIdx : options.map((opt, idx) => ({ opt: normalizeText(opt), idx }));

    if (mode === 'first') return pool[0].idx;
    if (mode === 'random') return pool[Math.floor(Math.random() * pool.length)].idx;

    // 'smart': prefer positive/useful/4-5 options for surveys, else random
    const positive = pool.filter((x) =>
      x.opt.includes('positive') ||
      x.opt.includes('very useful') ||
      x.opt === 'useful' ||
      x.opt === 'definitely' ||
      x.opt === 'yes' ||
      x.opt === '4' ||
      x.opt === '5'
    );
    if (positive.length) {
      return positive[Math.floor(Math.random() * positive.length)].idx;
    }
    return pool[Math.floor(Math.random() * pool.length)].idx;
  }

  function isParticipantRepeaterPage() {
    const bodyText = document.body?.innerText || '';
    const hasHeading = bodyText.includes('Participant Details') && bodyText.includes('How many entries did you bring');
    const combo = document.querySelector('input[role="combobox"]');
    const fullNameInputs = document.querySelectorAll('input[placeholder="Full name"], input[placeholder*="drive.google.com"]');
    return Boolean((hasHeading && combo) || fullNameInputs.length >= 2);
  }

  function pickRecordValue(rec, keys) {
    if (!rec) return '';
    for (const k of keys) {
      if (rec[k] !== undefined && rec[k] !== null && rec[k] !== '') return rec[k];
    }
    const lowerMap = {};
    for (const [k, v] of Object.entries(rec)) {
      lowerMap[normalizeText(k)] = v;
    }
    for (const k of keys) {
      const val = lowerMap[normalizeText(k)];
      if (val !== undefined && val !== null && val !== '') return val;
    }
    return '';
  }

  async function fillParticipantRepeaterPage(records, globalFields) {
    const count = Math.min(50, Math.max(10, records.length));
    const combo = document.querySelector('input[role="combobox"]');

    if (combo) {
      combo.scrollIntoView({ block: 'center', behavior: 'smooth' });
      clickElementRobust(combo);
      await sleep(250);

      let opt = Array.from(document.querySelectorAll('[role="option"]'))
        .find((o) => o.innerText.trim() === String(count));

      if (!opt) {
        setNativeValue(combo, String(count));
        await sleep(300);
        opt = Array.from(document.querySelectorAll('[role="option"]'))
          .find((o) => o.innerText.trim() === String(count));
      }

      if (opt) {
        clickElementRobust(opt);
        await sleep(600);
      }
    }

    const root = document.querySelector('form') || document.body;
    const allInputs = Array.from(
      root.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"])')
    ).filter((el) => {
      if (el === combo || el.getAttribute('role') === 'combobox') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    });

    const defaultDriveLink =
      globalFields['Interview Drive Link'] ||
      globalFields['Drive Link'] ||
      globalFields['driveLink'] ||
      '';

    let filledUsers = 0;
    const maxUsers = Math.min(records.length, Math.floor(allInputs.length / 3));

    for (let i = 0; i < maxUsers; i++) {
      const rec = records[i];
      const nameInput = allInputs[i * 3];
      const emailInput = allInputs[i * 3 + 1];
      const linkInput = allInputs[i * 3 + 2];

      const nameVal = pickRecordValue(rec, ['name', 'fullName', 'Full Name', 'Participant Name']);
      const emailVal = pickRecordValue(rec, ['email', 'Email', 'gmail', 'Gmail']);
      const linkVal = pickRecordValue(rec, ['driveLink', 'link', 'Interview Drive Link', 'Drive Link']) || defaultDriveLink;

      if (nameInput && nameVal) {
        setNativeValue(nameInput, String(nameVal));
      }
      if (emailInput && emailVal) {
        setNativeValue(emailInput, String(emailVal));
      }
      if (linkInput && linkVal) {
        setNativeValue(linkInput, String(linkVal));
      }
      filledUsers++;
      if (i % 5 === 0) await sleep(40);
    }

    return filledUsers;
  }

  async function fillCustomForm(record, globalFields, mappings, settings = {}) {
    const controls = collectCustomFormControls();
    let filledCount = 0;
    const autoPick = settings.autoPickUnmapped !== false;
    const autoPickMode = settings.autoPickMode || 'smart';

    for (const ctrl of controls) {
      if (mappings && mappings[ctrl.title] === '__SKIP__') {
        continue;
      }
      const value = resolveValueForQuestion(ctrl.title, record, globalFields, mappings, ctrl.kind);

      if (ctrl.kind === 'radio') {
        let targetRadio = null;
        if (value !== undefined && value !== null && value !== '') {
          targetRadio = findBestMatch(String(value), ctrl.elements, (r) => getCustomRadioOptionLabel(r));
        } else if (autoPick) {
          const pickIdx = pickSmartOption(ctrl.options, autoPickMode);
          if (pickIdx >= 0) targetRadio = ctrl.elements[pickIdx];
        }
        if (targetRadio) {
          targetRadio.scrollIntoView({ block: 'center', behavior: 'smooth' });
          if (!targetRadio.checked) {
            clickElementRobust(targetRadio);
            targetRadio.checked = true;
            targetRadio.dispatchEvent(new Event('change', { bubbles: true }));
          }
          filledCount++;
          await sleep(140);
        }
      } else if (ctrl.kind === 'checkbox') {
        if (value !== undefined && value !== null && value !== '') {
          const desired = Array.isArray(value)
            ? value.map(String)
            : String(value).split(',').map((s) => s.trim()).filter(Boolean);
          for (const d of desired) {
            const match = findBestMatch(d, ctrl.elements, (c) => getCustomRadioOptionLabel(c));
            if (match && !match.checked) {
              clickElementRobust(match);
              match.checked = true;
              match.dispatchEvent(new Event('change', { bubbles: true }));
              filledCount++;
              await sleep(100);
            }
          }
        }
      } else if (ctrl.kind === 'select') {
        let targetIdx = -1;
        const opts = Array.from(ctrl.element.options);
        if (value !== undefined && value !== null && value !== '') {
          const match = findBestMatch(String(value), opts, (o) => o.text);
          if (match) targetIdx = opts.indexOf(match);
        } else if (autoPick) {
          const validOpts = opts.filter((o, i) => i > 0 || (o.value && !normalizeText(o.text).includes('select')));
          if (validOpts.length) {
            const picked = validOpts[Math.floor(Math.random() * validOpts.length)];
            targetIdx = opts.indexOf(picked);
          }
        }
        if (targetIdx >= 0) {
          ctrl.element.selectedIndex = targetIdx;
          ctrl.element.dispatchEvent(new Event('change', { bubbles: true }));
          filledCount++;
          await sleep(120);
        }
      } else if (ctrl.kind === 'combobox') {
        if (value !== undefined && value !== null && value !== '') {
          setNativeValue(ctrl.element, String(value));
          filledCount++;
          await sleep(220);
          const opt = Array.from(document.querySelectorAll('[role="option"], [role="listbox"] li, [role="listbox"] button'))
            .find((o) => o.getBoundingClientRect().width > 0 && normalizeText(o.innerText).includes(normalizeText(String(value))));
          if (opt) clickElementRobust(opt);
        } else if (autoPick) {
          clickElementRobust(ctrl.element);
          await sleep(250);
          const opts = Array.from(document.querySelectorAll('[role="option"], [role="listbox"] li, [role="listbox"] button, ul[role="listbox"] > *'))
            .filter((o) => o.getBoundingClientRect().width > 0);
          if (opts.length) {
            const pick = opts[Math.floor(Math.random() * opts.length)];
            clickElementRobust(pick);
            filledCount++;
            await sleep(150);
          }
        }
      } else {
        // Text, Email, Number, Textarea
        if (value !== undefined && value !== null && value !== '') {
          const prevOutline = ctrl.element.style.outline;
          ctrl.element.style.outline = '2px solid #0ea5e9';
          ctrl.element.scrollIntoView({ block: 'center', behavior: 'smooth' });
          setNativeValue(ctrl.element, String(value));
          filledCount++;
          await sleep(180);
          ctrl.element.style.outline = prevOutline;
        }
      }
    }
    return filledCount;
  }

  async function fillCurrentPage(record, globalFields, mappings, settings = {}) {
    if (!isGoogleForm()) {
      return await fillCustomForm(record, globalFields, mappings, settings);
    }
    const blocks = getQuestionBlocks();
    let filledCount = 0;

    for (const block of blocks) {
      const headingEl = block.querySelector('[role="heading"], .M7eMe, .HoXoMd');
      const title = cleanTitle(headingEl ? headingEl.innerText : '');
      if (!title) continue;

      const value = resolveValueForQuestion(title, record, globalFields, mappings);
      if (value !== undefined && value !== null && value !== '') {
        // Highlight current question so user can visually see it being filled
        const prevOutline = block.style.outline;
        const prevRadius = block.style.borderRadius;
        block.style.outline = '2px solid #6366f1';
        block.style.borderRadius = '8px';

        const ok = await fillQuestionBlock(block, value);
        if (ok) filledCount++;
        await sleep(220);

        block.style.outline = prevOutline;
        block.style.borderRadius = prevRadius;
      }
    }
    return filledCount;
  }

  let cachedTabId = null;

  async function getTabId(explicitTabId) {
    if (explicitTabId) {
      cachedTabId = explicitTabId;
      return explicitTabId;
    }
    if (cachedTabId) return cachedTabId;
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'GET_MY_TAB_ID' }, (resp) => {
        cachedTabId = resp?.tabId ?? null;
        resolve(cachedTabId);
      });
    });
  }

  async function getTabState(tabId) {
    if (!tabId) return {};
    const key = `tabState_${tabId}`;
    const data = await chrome.storage.local.get([key]);
    return data[key] || {};
  }

  async function patchTabState(tabId, patch) {
    if (!tabId) return;
    const key = `tabState_${tabId}`;
    const current = await getTabState(tabId);
    await chrome.storage.local.set({ [key]: { ...current, ...patch } });
  }

  async function appendLog(tabId, level, text) {
    const tabState = await getTabState(tabId);
    const logs = Array.isArray(tabState.logs) ? tabState.logs : [];
    const time = new Date().toLocaleTimeString([], { hour12: false });
    logs.unshift({ time, level, text });
    if (logs.length > 100) logs.length = 100;
    await patchTabState(tabId, { logs });
  }

  let isProcessing = false;

  async function handleConfirmationPage(tabId, runState, records, settings) {
    const currentIdx = runState.currentIndex || 0;
    if (runState.lastConfirmedIndex === currentIdx) {
      return;
    }

    const completedRecord = records[currentIdx];
    const label = completedRecord?.Name || completedRecord?.name || `Record #${currentIdx + 1}`;
    const nextIndex = currentIdx + 1;
    const submittedCount = (runState.submittedCount || 0) + 1;

    await appendLog(tabId, 'success', `Submitted #${currentIdx + 1}: ${label}`);

    if (nextIndex >= records.length) {
      await patchTabState(tabId, {
        runState: {
          ...runState,
          status: 'completed',
          currentIndex: nextIndex,
          submittedCount,
          lastConfirmedIndex: currentIdx
        }
      });
      await appendLog(tabId, 'info', `All ${records.length} records completed!`);
      return;
    }

    await patchTabState(tabId, {
      runState: {
        ...runState,
        currentIndex: nextIndex,
        submittedCount,
        lastConfirmedIndex: currentIdx
      }
    });

    const delayMs = Math.max(800, (Number(settings.delaySec) || 2.5) * 1000);
    await sleep(delayMs);

    const latest = (await getTabState(tabId)).runState;
    if (!latest || latest.status !== 'running') {
      return;
    }

    const anotherLink = findSubmitAnotherLink();
    if (anotherLink) {
      anotherLink.click();
    } else if (runState.formUrl) {
      if (window.location.href === runState.formUrl) {
        window.location.reload();
      } else {
        window.location.href = runState.formUrl;
      }
    } else {
      window.location.reload();
    }
  }

  async function captureAndSaveScreenshot(tabId, index, label) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'CAPTURE_SCREENSHOT' }, async (resp) => {
        if (resp && resp.ok && resp.dataUrl) {
          const tabState = await getTabState(tabId);
          const screenshots = Array.isArray(tabState.screenshots) ? tabState.screenshots : [];
          screenshots.push({
            index: index + 1,
            label,
            time: new Date().toLocaleTimeString([], { hour12: false }),
            dataUrl: resp.dataUrl
          });
          await patchTabState(tabId, { screenshots });
          resolve(true);
        } else {
          resolve(false);
        }
      });
    });
  }

  async function waitForFormReady(timeoutMs = 8000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (isConfirmationPage()) return true;
      if (findActionButton('submit') || findActionButton('next')) return true;
      await sleep(350);
    }
    return false;
  }

  async function runStep(explicitTabId) {
    if (isProcessing) return;
    isProcessing = true;

    const tabId = await getTabId(explicitTabId);
    if (!tabId) {
      isProcessing = false;
      return;
    }

    try {
      const storage = await getTabState(tabId);
      const runState = storage.runState;
      if (!runState || runState.status !== 'running') {
        isProcessing = false;
        return;
      }

      const records = storage.records || [];
      const globalFields = storage.globalFields || {};
      const mappings = storage.mappings || {};
      const settings = storage.settings || { delaySec: 2.5, autoSubmit: true };

      if (isConfirmationPage()) {
        await handleConfirmationPage(tabId, runState, records, settings);
        isProcessing = false;
        return;
      }

      // Wait for React/Next.js or Google Form to finish hydrating
      await waitForFormReady(8000);
      if (isConfirmationPage()) {
        await handleConfirmationPage(tabId, runState, records, settings);
        isProcessing = false;
        return;
      }

      const idx = runState.currentIndex || 0;
      if (idx >= records.length) {
        await patchTabState(tabId, {
          runState: { ...runState, status: 'completed' }
        });
        isProcessing = false;
        return;
      }

      const record = records[idx];
      const label = record?.Name || record?.name || `Record #${idx + 1}`;

      await appendLog(tabId, 'info', `Filling #${idx + 1}/${records.length}: ${label}`);

      let pageGuard = 0;
      let usedBulkRepeater = false;
      while (pageGuard < 15) {
        pageGuard++;

        const latestState = (await getTabState(tabId)).runState;
        if (!latestState || latestState.status !== 'running') {
          isProcessing = false;
          return;
        }

        if (!isGoogleForm() && isParticipantRepeaterPage()) {
          usedBulkRepeater = true;
          const count = await fillParticipantRepeaterPage(records, globalFields);
          await appendLog(tabId, 'success', `Filled ${count} participant(s) on repeater page.`);
          await sleep(700);
        } else {
          const filledCount = await fillCurrentPage(record, globalFields, mappings, settings);
          await appendLog(tabId, 'info', `Filled ${filledCount} field(s) for ${label}`);
          await sleep(700);
        }

        const nextBtn = findActionButton('next');
        if (nextBtn) {
          await appendLog(tabId, 'info', 'Clicking Next...');
          clickElementRobust(nextBtn);
          await sleep(1100);
          continue;
        }

        const submitBtn = findActionButton('submit');
        if (submitBtn) {
          if (settings.autoSubmit !== false) {
            if (settings.saveScreenshots !== false) {
              window.scrollTo({ top: 0, behavior: 'instant' });
              await sleep(180);
              await captureAndSaveScreenshot(tabId, idx, label);
            }
            await appendLog(tabId, 'info', 'Clicking Submit...');
            clickElementRobust(submitBtn);

            // Poll up to 15 seconds for confirmation page or validation error
            let confirmed = false;
            let errorText = '';
            for (let t = 0; t < 30; t++) {
              await sleep(500);
              if (isConfirmationPage()) {
                confirmed = true;
                break;
              }
              const errEl = document.querySelector('[role="alert"], .RHiWt');
              if (errEl && errEl.innerText.trim()) {
                errorText = errEl.innerText.trim();
                break;
              }
            }

            if (confirmed) {
              const latestAfterSubmit = (await getTabState(tabId)).runState || runState;
              const effectiveState = usedBulkRepeater
                ? { ...latestAfterSubmit, currentIndex: Math.max(0, records.length - 1), submittedCount: Math.max(0, records.length - 1) }
                : latestAfterSubmit;
              await handleConfirmationPage(tabId, effectiveState, records, settings);
            } else if (errorText) {
              await appendLog(tabId, 'error', `Validation error on #${idx + 1}: ${errorText}`);
              await patchTabState(tabId, {
                runState: {
                  ...runState,
                  status: 'paused',
                  failedCount: (runState.failedCount || 0) + 1
                }
              });
            } else {
              await appendLog(tabId, 'error', `Submit timeout on #${idx + 1} (no confirmation after 15s).`);
              await patchTabState(tabId, {
                runState: { ...runState, status: 'paused' }
              });
            }
          } else {
            await appendLog(tabId, 'info', `Filled #${idx + 1} (Auto-submit OFF — paused for review)`);
            await patchTabState(tabId, {
              runState: { ...runState, status: 'paused' }
            });
          }
          break;
        }

        await appendLog(tabId, 'error', `Could not find Submit or Next button on #${idx + 1}`);
        await patchTabState(tabId, {
          runState: { ...runState, status: 'paused' }
        });
        break;
      }
    } catch (err) {
      await appendLog(tabId, 'error', `Unexpected error: ${err.message}`);
    } finally {
      isProcessing = false;
    }
  }

  window.__formFlowMessageHandler = (message, sender, sendResponse) => {
    if (message.type === 'PING') {
      sendResponse({ ok: true, version: 11 });
      return;
    }

    if (message.type === 'SCAN_FORM') {
      sendResponse({ ok: true, data: scanForm() });
      return;
    }

    if (message.type === 'TEST_FILL_ONE') {
      const { record, records, globalFields, mappings, settings } = message;
      if (!isGoogleForm() && isParticipantRepeaterPage() && Array.isArray(records) && records.length > 0) {
        fillParticipantRepeaterPage(records, globalFields).then((count) => {
          sendResponse({ ok: true, filledCount: count, isBulk: true });
        });
        return true;
      }
      fillCurrentPage(record, globalFields, mappings, settings).then((count) => {
        sendResponse({ ok: true, filledCount: count });
      });
      return true;
    }

    if (message.type === 'CONTINUE_RUN' || message.type === 'START_RUN') {
      runStep(message.tabId);
      sendResponse({ ok: true });
      return;
    }
  };

  chrome.runtime.onMessage.addListener(window.__formFlowMessageHandler);
})();
