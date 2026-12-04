/**
 * OpenGravity Content & Standalone CDP Runtime v4.0.0
 * Works identically inside Chrome MV3 Extension AND Standalone Headless/Attached CDP!
 * - Dual @e1 & og_el_1 Ref System + Self-Healing Element Fingerprints
 * - Scoped/Compact/Interactive Semantic Accessibility Tree (GET_DOM_TREE)
 * - Semantic Locators (FIND_LOCATOR: role, text, label, placeholder, testid, alt, title, nth)
 * - React 16-19 Fiber Tree, Props/Hooks Inspector, Suspense Classifier & Core Web Vitals
 * - WebMCP Page Tool Discovery & Invocation
 * - Workflow + First-Party JSON API Flow Recorder
 * - Occlusion Detection, Right/Middle Click, Modifiers & Destructive Action Gate
 */

(() => {
  if (window.__OPENGRAVITY_CONTENT_INITIALIZED__) {
    return;
  }
  window.__OPENGRAVITY_CONTENT_INITIALIZED__ = true;

  const elementRegistry = new Map();
  const elementFingerprints = new Map();
  let elementIdCounter = 0;
  let activeHighlightOverlay = null;
  let activeHighlightTimer = null;
  let virtualCursorElement = null;
  let somContainer = null;
  let isRecordingWorkflow = false;
  let recordedSteps = [];
  let recordedApiCalls = [];
  let origFetch = null;
  let reactRenderStats = { active: false, commits: 0, componentRenders: {} };

  const RESTRICTED_HOSTS = ['1password.com', 'bitwarden.com', 'lastpass.com', 'dashlane.com'];
  const DESTRUCTIVE_PATTERNS = /\b(delete account|confirm purchase|place order|transfer funds|send wire|permanently delete|drop database)\b/i;

  const pageDiagnostics = [];
  const MAX_DIAGNOSTICS = 60;

  // CLS & LCP observers for Core Web Vitals
  let lcpValueMs = null;
  let clsScore = 0;
  let inpMaxMs = 0;

  try {
    if (typeof PerformanceObserver !== 'undefined') {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        if (entries.length > 0) {
          lcpValueMs = Math.round(entries[entries.length - 1].startTime);
        }
      }).observe({ type: 'largest-contentful-paint', buffered: true });

      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) {
            clsScore += entry.value || 0;
          }
        }
      }).observe({ type: 'layout-shift', buffered: true });

      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration > inpMaxMs) {
            inpMaxMs = Math.round(entry.duration);
          }
        }
      }).observe({ type: 'event', buffered: true });
    }
  } catch (_) {}

  function recordDiagnostic(type, message, source = '') {
    pageDiagnostics.unshift({
      type,
      message: String(message || '').slice(0, 500),
      source: String(source || '').slice(0, 200),
      timestamp: new Date().toISOString()
    });
    if (pageDiagnostics.length > MAX_DIAGNOSTICS) {
      pageDiagnostics.pop();
    }
  }

  window.addEventListener('error', (e) => {
    recordDiagnostic('uncaught_error', e.message, `${e.filename || ''}:${e.lineno || 0}`);
  });

  window.addEventListener('unhandledrejection', (e) => {
    recordDiagnostic('unhandled_rejection', e.reason?.message || String(e.reason));
  });

  const INTERACTIVE_SELECTOR = [
    'a[href]',
    'button',
    'input:not([type="hidden"])',
    'textarea',
    'select',
    'summary',
    '[role="button"]',
    '[role="link"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]',
    '[role="textbox"]',
    '[role="combobox"]',
    '[role="searchbox"]',
    '[role="option"]',
    '[role="menuitem"]',
    '[role="tab"]',
    '[role="slider"]',
    '[aria-haspopup="listbox"]',
    '[class*="select__control"]',
    '[class*="Select-control"]',
    '[contenteditable="true"]',
    '[tabindex]:not([tabindex="-1"])'
  ].join(',');

  function normalizeOgId(rawId) {
    if (!rawId || typeof rawId !== 'string') return rawId;
    const trimmed = rawId.trim();
    const m = trimmed.match(/^@?e(\d+)$/i);
    if (m) return `og_el_${m[1]}`;
    return trimmed;
  }

  // Expose direct global dispatch for StandaloneCdpEngine AND wire Chrome Extension listener if present
  window.__OPENGRAVITY_DISPATCH__ = (action, params) => handleAction(action, params || {});

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      const { action, params } = message || {};
      handleAction(action, params || {})
        .then((data) => sendResponse({ success: true, data }))
        .catch((error) => sendResponse({ success: false, error: error.message || String(error) }));
      return true;
    });
  }

  async function handleAction(action, rawParams = {}) {
    const params = { ...rawParams };
    if (params.elementId) params.elementId = normalizeOgId(params.elementId);
    if (params.sourceElementId) params.sourceElementId = normalizeOgId(params.sourceElementId);
    if (params.targetElementId) params.targetElementId = normalizeOgId(params.targetElementId);

    switch (action) {
      case 'INSPECT_DOM':
        return inspectDom();

      case 'FIND_ELEMENTS':
        return findInteractiveElements(
          params.query,
          Boolean(params.annotate),
          Boolean(params.viewportOnly),
          params._frameId ?? 0,
          params.limit ?? 80
        );

      case 'FIND_LOCATOR':
        return findAndActByLocator(params);

      case 'GET_DOM_TREE':
        return extractSemanticDomTree(params);

      case 'GET_ELEMENT_BOUNDS':
        return getElementBounds(params.elementId);

      case 'ANNOTATE_ELEMENTS':
        return annotateElementsOnScreen(params.query, params._frameId ?? 0);

      case 'CLEAR_ANNOTATIONS':
        clearSomAnnotations();
        return { cleared: true };

      case 'ROAM_SCREEN':
      case 'MOVE_MOUSE':
        return moveVirtualCursor(params.x, params.y, params.label);

      case 'HOVER_ELEMENT':
        return hoverElement(params.elementId);

      case 'CLICK_ELEMENT':
        return clickElement(params.elementId, params);

      case 'CLICK_COORDINATES':
        return clickCoordinates(params.x, params.y, params);

      case 'TYPE_TEXT':
        return typeTextInElement(params.elementId, params.text, params);

      case 'PRESS_KEY':
        return pressKeyOnElement(params.elementId, params.key);

      case 'SELECT_OPTION':
        return selectOption(params.elementId, params.value ?? params.text, Boolean(params._fastBatch));

      case 'SET_CHECKBOX':
        return setCheckboxState(params.elementId, Boolean(params.checked), Boolean(params._fastBatch));

      case 'UPLOAD_FILE':
        return uploadFileToInput(params);

      case 'DRAG_AND_DROP':
        return dragAndDrop(params);

      case 'AUTOFILL_FORM':
        return autofillForm(params.fields || params.profile || {});

      case 'GET_PAGE_TEXT':
        return extractPageText(params.maxLength);

      case 'EXTRACT_STRUCTURED_DATA':
        return extractStructuredData(params);

      case 'GET_PAGE_DIAGNOSTICS':
        return getPageDiagnostics();

      case 'INSPECT_REACT_VITALS':
        return inspectReactAndVitals(params);

      case 'WEBMCP_TOOLS':
        return handleWebMcpTools(params);

      case 'WAIT_FOR_ELEMENT':
        return waitForElement(params.query || params.selector, params.timeoutMs);

      case 'WAIT_FOR_TEXT':
        return waitForText(params.text, params.state, params.timeoutMs);

      case 'HIGHLIGHT_REGION':
        return highlightRegion(params);

      case 'SCROLL':
        return scrollViewport(params.direction, params.distance, params.target, params.elementId);

      case 'START_RECORDING':
        return startWorkflowRecording();

      case 'STOP_RECORDING':
        return stopWorkflowRecording();

      case 'GET_RECORDED_WORKFLOW':
        return getRecordedWorkflow(params.mode);

      default:
        throw new Error(`Unsupported content action: ${action}`);
    }
  }

  /* --------------------------------------------------------------------------
     1. Recursive DOM Discovery & Dual @eN / og_el_N Indexing
     -------------------------------------------------------------------------- */

  function collectInteractiveNodes(root, visited = new Set()) {
    const collected = [];
    if (!root || visited.has(root)) return collected;
    visited.add(root);

    try {
      const matches = root.querySelectorAll(INTERACTIVE_SELECTOR);
      for (const el of matches) {
        collected.push(el);
      }

      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let current = walker.currentNode;
      while (current) {
        if (current.shadowRoot && !visited.has(current.shadowRoot)) {
          collected.push(...collectInteractiveNodes(current.shadowRoot, visited));
        }
        current = walker.nextNode();
      }
    } catch (_) {}

    return collected;
  }

  function findInteractiveElements(queryFilter = '', annotate = false, viewportOnly = false, frameId = 0, limit = 80) {
    elementRegistry.clear();
    elementFingerprints.clear();
    elementIdCounter = 0;

    if (annotate) {
      clearSomAnnotations();
    }

    const prefix = frameId && frameId > 0 ? `og_f${frameId}_el_` : 'og_el_';
    const openDialogs = Array.from(
      document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')
    ).filter(isElementVisible);
    const dialogNodes = openDialogs.flatMap((d) => collectInteractiveNodes(d));
    const rawNodes = [...dialogNodes, ...collectInteractiveNodes(document)];
    const seenNodes = new Set();
    const results = [];

    for (const node of rawNodes) {
      if (seenNodes.has(node)) continue;
      seenNodes.add(node);

      if (!isElementVisible(node)) continue;

      const rect = node.getBoundingClientRect();
      if (node.tagName === 'INPUT' && rect.width <= 6 && node.closest('[class*="select__control"], [class*="Select-control"]')) {
        continue;
      }

      const inViewport =
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth;

      if (viewportOnly && !inViewport) continue;

      elementIdCounter++;
      const index = elementIdCounter;
      const ogId = `${prefix}${index}`;
      const shortRef = `@e${index}`;
      try {
        node.setAttribute('data-opengravity-id', ogId);
      } catch (_) {}
      elementRegistry.set(ogId, node);

      const ariaLabel = (node.getAttribute('aria-label') || '').trim();
      const labelText = getAssociatedLabel(node);
      const placeholder = (node.getAttribute('placeholder') || node.placeholder || '').trim();
      const innerText = getCleanElementText(node);
      const tagName = node.tagName.toLowerCase();
      const isCustomSelect = Boolean(
        node.matches?.('[class*="select__control"], [class*="Select-control"], [aria-haspopup="listbox"]')
      );
      const role = node.getAttribute('role') || (isCustomSelect ? 'combobox' : '');
      const inputType = node.type ? String(node.type).toLowerCase() : '';

      const elementInfo = {
        elementId: ogId,
        ref: shortRef,
        index,
        tagName,
        type: inputType || role || tagName,
        role: role || undefined,
        name: node.name || '',
        id: node.id || '',
        placeholder,
        labelText,
        ariaLabel,
        innerText,
        value: getElementValue(node, innerText),
        href: node.href || node.getAttribute('href') || undefined,
        disabled: Boolean(node.disabled || node.getAttribute('aria-disabled') === 'true'),
        required: Boolean(node.required || node.getAttribute('aria-required') === 'true'),
        validationMessage: node.validationMessage || undefined,
        inViewport,
        bounds: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        }
      };

      elementFingerprints.set(ogId, {
        tagName,
        type: elementInfo.type,
        id: elementInfo.id,
        name: elementInfo.name,
        labelText,
        ariaLabel,
        placeholder,
        innerText
      });

      if (queryFilter) {
        const q = String(queryFilter).toLowerCase();
        const searchable = [
          elementInfo.elementId,
          elementInfo.ref,
          elementInfo.tagName,
          elementInfo.type,
          elementInfo.placeholder,
          elementInfo.name,
          elementInfo.id,
          elementInfo.labelText,
          elementInfo.ariaLabel,
          elementInfo.innerText,
          elementInfo.value
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        if (!searchable.includes(q)) continue;
      }

      results.push(elementInfo);
      if (limit > 0 && results.length >= limit) break;
    }

    if (annotate) {
      renderSomBadges(results.filter((r) => r.inViewport));
    }

    return {
      count: results.length,
      elements: results
    };
  }

  /* --------------------------------------------------------------------------
     2. Semantic Locators (FIND_LOCATOR - role, text, label, placeholder, testid)
     -------------------------------------------------------------------------- */

  async function findAndActByLocator(params = {}) {
    const by = String(params.by || 'role').toLowerCase();
    const value = String(params.value || '').trim();
    const nameFilter = params.name ? String(params.name).trim() : '';
    const exact = Boolean(params.exact);
    const subAction = String(params.subAction || 'none').toLowerCase();
    const index = typeof params.nth === 'number' ? params.nth : 0;

    findInteractiveElements('', false, false, params._frameId ?? 0, 200);

    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const matchesStr = (candidate, target) => {
      if (!target) return true;
      const c = norm(candidate);
      const t = norm(target);
      return exact ? c === t : c.toLowerCase().includes(t.toLowerCase());
    };

    const IMPLICIT_ROLES = {
      button: 'button, input[type="submit"], input[type="button"], [role="button"]',
      link: 'a[href], [role="link"]',
      textbox: 'input[type="text"], input[type="email"], input[type="search"], input:not([type]), textarea, [role="textbox"]',
      checkbox: 'input[type="checkbox"], [role="checkbox"]',
      radio: 'input[type="radio"], [role="radio"]',
      combobox: 'select, [role="combobox"], [aria-haspopup="listbox"]',
      heading: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
      navigation: 'nav, [role="navigation"]',
      main: 'main, [role="main"]',
      dialog: 'dialog, [role="dialog"], [role="alertdialog"]'
    };

    let candidates = [];
    if (by === 'role') {
      const sel = IMPLICIT_ROLES[value.toLowerCase()] || `[role="${CSS.escape(value)}"]`;
      candidates = Array.from(document.querySelectorAll(sel)).filter(isElementVisible);
      if (nameFilter) {
        candidates = candidates.filter((el) => {
          const accName = el.getAttribute('aria-label') || getAssociatedLabel(el) || getCleanElementText(el) || el.value || '';
          return matchesStr(accName, nameFilter);
        });
      }
    } else if (by === 'text') {
      const all = Array.from(document.querySelectorAll('button, a, label, span, p, h1, h2, h3, h4, li, div, [role="button"]')).filter(isElementVisible);
      candidates = all.filter((el) => matchesStr(getCleanElementText(el), value));
    } else if (by === 'label') {
      const all = collectInteractiveNodes(document).filter(isElementVisible);
      candidates = all.filter((el) => matchesStr(getAssociatedLabel(el) || el.getAttribute('aria-label'), value));
    } else if (by === 'placeholder') {
      candidates = Array.from(document.querySelectorAll('input[placeholder], textarea[placeholder]'))
        .filter(isElementVisible)
        .filter((el) => matchesStr(el.getAttribute('placeholder'), value));
    } else if (by === 'testid') {
      candidates = Array.from(
        document.querySelectorAll(`[data-testid="${CSS.escape(value)}"], [data-test-id="${CSS.escape(value)}"]`)
      ).filter(isElementVisible);
    } else if (by === 'alt') {
      candidates = Array.from(document.querySelectorAll('[alt]'))
        .filter(isElementVisible)
        .filter((el) => matchesStr(el.getAttribute('alt'), value));
    } else if (by === 'title') {
      candidates = Array.from(document.querySelectorAll('[title]'))
        .filter(isElementVisible)
        .filter((el) => matchesStr(el.getAttribute('title'), value));
    } else if (by === 'css' || by === 'nth') {
      candidates = Array.from(document.querySelectorAll(value)).filter(isElementVisible);
    }

    if (candidates.length === 0) {
      throw new Error(`No visible element matched locator (${by}="${value}"${nameFilter ? `, name="${nameFilter}"` : ''})`);
    }

    const chosen = index < 0 ? candidates[candidates.length - 1] : candidates[Math.min(index, candidates.length - 1)];
    let ogId = chosen.getAttribute('data-opengravity-id');
    if (!ogId) {
      elementIdCounter++;
      ogId = `og_el_${elementIdCounter}`;
      try {
        chosen.setAttribute('data-opengravity-id', ogId);
      } catch (_) {}
      elementRegistry.set(ogId, chosen);
    }

    if (subAction === 'click') {
      return clickElement(ogId, params);
    }
    if (subAction === 'fill' || subAction === 'type') {
      return typeTextInElement(ogId, params.fillText ?? '', { clearBefore: subAction === 'fill' });
    }
    if (subAction === 'hover') {
      return hoverElement(ogId);
    }
    if (subAction === 'check' || subAction === 'uncheck') {
      return setCheckboxState(ogId, subAction === 'check', false);
    }
    if (subAction === 'text') {
      return { elementId: ogId, matchCount: candidates.length, text: getCleanElementText(chosen) };
    }

    return {
      elementId: ogId,
      ref: ogId.replace(/^og_el_/, '@e'),
      matchCount: candidates.length,
      tagName: chosen.tagName.toLowerCase(),
      text: getCleanElementText(chosen)
    };
  }

  /* --------------------------------------------------------------------------
     3. Scoped & Interactive Semantic Accessibility Tree (GET_DOM_TREE)
     -------------------------------------------------------------------------- */

  function extractSemanticDomTree(params = {}) {
    const maxDepth = params.maxDepth ?? 10;
    const viewportOnly = Boolean(params.viewportOnly);
    const interactiveOnly = Boolean(params.interactiveOnly);
    const compact = Boolean(params.compact);
    const maxLines = params.maxLines ?? 400;

    const indexed = findInteractiveElements('', false, viewportOnly, params._frameId ?? 0, 150);

    let rootNode = document.body || document.documentElement;
    if (params.selector) {
      const scoped = document.querySelector(params.selector);
      if (scoped) rootNode = scoped;
    }

    if (interactiveOnly) {
      const lines = indexed.elements
        .filter((el) => {
          if (!params.selector) return true;
          const domNode = elementRegistry.get(el.elementId);
          return domNode && rootNode.contains(domNode);
        })
        .map((el) => {
          const label = el.labelText || el.ariaLabel || el.innerText || el.placeholder || '';
          const val = el.value && el.value !== label ? ` val="${el.value.slice(0, 50)}"` : '';
          const dis = el.disabled ? ' [disabled]' : '';
          return `${el.ref} [${el.elementId}] <${el.tagName} type="${el.type}"> "${label.slice(0, 80)}"${val}${dis}`;
        });
      return {
        title: document.title,
        url: window.location.href,
        interactiveOnly: true,
        lineCount: lines.length,
        tree: lines.join('\n')
      };
    }

    const lines = [];
    const LANDMARK_TAGS = new Set([
      'main', 'nav', 'header', 'footer', 'aside', 'section', 'article',
      'form', 'dialog', 'table', 'thead', 'tbody', 'tr', 'ul', 'ol', 'li', 'details'
    ]);
    const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

    function walk(node, depth) {
      if (!node || lines.length >= maxLines || depth > maxDepth) return;
      if (node.nodeType === Node.TEXT_NODE) {
        if (compact) return;
        const text = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
        if (text.length > 1) {
          const parentTag = node.parentElement?.tagName?.toLowerCase();
          if (parentTag && !['script', 'style', 'noscript', 'svg'].includes(parentTag)) {
            if (!node.parentElement?.hasAttribute('data-opengravity-id')) {
              lines.push(`${'  '.repeat(depth)}"${text.slice(0, 140)}"`);
            }
          }
        }
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node;
      const tag = el.tagName.toLowerCase();
      if (['script', 'style', 'noscript', 'svg', 'path', 'meta', 'link'].includes(tag)) return;
      if (el.className && typeof el.className === 'string' && el.className.includes('opengravity-')) return;
      if (!isElementVisible(el)) return;

      if (viewportOnly) {
        const r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) return;
      }

      const ogId = el.getAttribute('data-opengravity-id');
      const role = el.getAttribute('role') || '';
      const indent = '  '.repeat(depth);

      if (ogId) {
        const shortRef = ogId.replace(/^og_(?:f\d+_)?el_/, '@e');
        const label = getAssociatedLabel(el) || el.getAttribute('aria-label') || getCleanElementText(el) || el.placeholder || '';
        const val = getElementValue(el, '');
        const labelPart = label ? ` "${label.slice(0, 80)}"` : '';
        const valPart = val && val !== label ? ` val="${val.slice(0, 60)}"` : '';
        lines.push(`${indent}${shortRef} [${ogId}] <${tag}${role ? ` role="${role}"` : ''}${labelPart}${valPart}>`);
        return;
      }

      if (HEADING_TAGS.has(tag)) {
        const hText = getCleanElementText(el);
        if (hText) {
          const hashes = '#'.repeat(Number(tag[1]) || 2);
          lines.push(`${indent}${hashes} ${hText}`);
        }
        return;
      }

      const isLandmark = LANDMARK_TAGS.has(tag) || ['dialog', 'alertdialog', 'navigation', 'main', 'region', 'row', 'grid'].includes(role);
      const nextDepth = isLandmark ? depth + 1 : depth;

      if (isLandmark) {
        const aria = el.getAttribute('aria-label') || el.id || '';
        lines.push(`${indent}[${role || tag}${aria ? ` "${aria}"` : ''}]`);
      }

      if (el.shadowRoot) {
        for (const child of el.shadowRoot.childNodes) {
          walk(child, nextDepth);
        }
      }
      for (const child of el.childNodes) {
        walk(child, nextDepth);
      }
    }

    walk(rootNode, 0);

    return {
      title: document.title,
      url: window.location.href,
      lineCount: lines.length,
      tree: lines.join('\n')
    };
  }

  function getElementBounds(elementId) {
    const node = getElementByOgId(elementId);
    if (!node) throw new Error(`Element '${elementId}' not found on page`);
    const rect = node.getBoundingClientRect();
    return {
      elementId,
      tagName: node.tagName.toLowerCase(),
      bounds: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        centerX: Math.round(rect.x + rect.width / 2),
        centerY: Math.round(rect.y + rect.height / 2)
      }
    };
  }

  /* --------------------------------------------------------------------------
     4. React Fiber Tree / Props / Suspense & Core Web Vitals Inspector
     -------------------------------------------------------------------------- */

  function findReactFiberFromDom(domNode) {
    if (!domNode) return null;
    for (const key of Object.keys(domNode)) {
      if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
        return domNode[key];
      }
      if (key.startsWith('__reactContainer$')) {
        return domNode[key];
      }
    }
    return domNode._reactRootContainer?._internalRoot?.current || null;
  }

  function locateRootFiber() {
    const candidates = [
      document.getElementById('__next'),
      document.getElementById('root'),
      document.getElementById('app'),
      document.body,
      ...Array.from(document.body?.children || [])
    ].filter(Boolean);

    for (const el of candidates) {
      let fiber = findReactFiberFromDom(el);
      if (fiber) {
        while (fiber.return) fiber = fiber.return;
        return fiber;
      }
    }

    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
    let node = walker.currentNode;
    let checked = 0;
    while (node && checked < 250) {
      checked++;
      let fiber = findReactFiberFromDom(node);
      if (fiber) {
        while (fiber.return) fiber = fiber.return;
        return fiber;
      }
      node = walker.nextNode();
    }
    return null;
  }

  function getFiberName(fiber) {
    if (!fiber) return null;
    const t = fiber.type || fiber.elementType;
    if (!t) return null;
    if (typeof t === 'string') return null; // Host DOM tag
    return t.displayName || t.name || (t.$$typeof ? String(t.$$typeof.description || 'ReactSymbol') : 'Anonymous');
  }

  function safeSerializeValue(val, depth = 0) {
    if (depth > 2) return '[Object]';
    if (val === null || val === undefined || typeof val === 'boolean' || typeof val === 'number') return val;
    if (typeof val === 'string') return val.slice(0, 140);
    if (typeof val === 'function') return `[Function ${val.name || 'anonymous'}]`;
    if (Array.isArray(val)) return val.slice(0, 8).map((v) => safeSerializeValue(v, depth + 1));
    if (typeof val === 'object') {
      if (val.$$typeof) return '[ReactElement]';
      if (val instanceof Node) return `<${val.nodeName.toLowerCase()}>`;
      const out = {};
      for (const k of Object.keys(val).slice(0, 12)) {
        if (k === 'children') continue;
        try {
          out[k] = safeSerializeValue(val[k], depth + 1);
        } catch (_) {}
      }
      return out;
    }
    return String(val);
  }

  function inspectReactAndVitals(params = {}) {
    const mode = String(params.mode || 'vitals').toLowerCase();

    if (mode === 'pushstate') {
      const targetUrl = params.url || '/';
      if (window.next?.router?.push) {
        window.next.router.push(targetUrl);
        return { navigated: true, router: 'nextjs-pages', url: targetUrl };
      }
      window.history.pushState({}, '', targetUrl);
      window.dispatchEvent(new PopStateEvent('popstate'));
      return { navigated: true, router: 'history-pushstate', url: window.location.href };
    }

    if (mode === 'vitals') {
      const nav = performance.getEntriesByType('navigation')[0];
      const paints = performance.getEntriesByType('paint') || [];
      const fcp = paints.find((p) => p.name === 'first-contentful-paint');
      const resources = performance.getEntriesByType('resource') || [];
      const totalTransferBytes = resources.reduce((sum, r) => sum + (r.transferSize || 0), 0);

      return {
        url: window.location.href,
        metrics: {
          TTFB_ms: nav ? Math.round(nav.responseStart - nav.requestStart) : null,
          FCP_ms: fcp ? Math.round(fcp.startTime) : null,
          LCP_ms: lcpValueMs,
          CLS: Number(clsScore.toFixed(4)),
          INP_ms: inpMaxMs || null,
          DOMInteractive_ms: nav ? Math.round(nav.domInteractive) : null,
          DOMComplete_ms: nav ? Math.round(nav.domComplete) : null
        },
        resources: {
          count: resources.length,
          transferKB: Math.round(totalTransferBytes / 1024)
        },
        framework: {
          reactDetected: Boolean(locateRootFiber()),
          nextjsData: Boolean(window.__NEXT_DATA__ || document.querySelector('script[src*="/_next/"]'))
        }
      };
    }

    const rootFiber = locateRootFiber();
    if (!rootFiber) {
      return {
        url: window.location.href,
        reactDetected: false,
        message: 'No mounted React Fiber root detected on this page.'
      };
    }

    if (mode === 'react_renders_start') {
      reactRenderStats = { active: true, commits: 0, componentRenders: {} };
      const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
      if (hook && !hook.__ogPatched) {
        const origCommit = hook.onCommitFiberRoot;
        hook.onCommitFiberRoot = function (...args) {
          if (reactRenderStats.active) {
            reactRenderStats.commits++;
          }
          if (typeof origCommit === 'function') return origCommit.apply(this, args);
        };
        hook.__ogPatched = true;
      }
      return { recordingRenders: true };
    }

    if (mode === 'react_renders_stop') {
      reactRenderStats.active = false;
      return { recordingRenders: false, stats: reactRenderStats };
    }

    const components = [];
    const suspenseBoundaries = [];
    let fiberSeq = 0;
    const maxNodes = params.maxNodes || 120;

    function walkFiber(fiber, depth) {
      if (!fiber || components.length >= maxNodes) return;
      const compName = getFiberName(fiber);
      let nextDepth = depth;

      // Tag 13 = SuspenseComponent in React Fiber
      if (fiber.tag === 13) {
        suspenseBoundaries.push({
          id: `suspense_${suspenseBoundaries.length + 1}`,
          suspended: Boolean(fiber.memoizedState !== null),
          depth
        });
      }

      if (compName) {
        fiberSeq++;
        const fid = `f_${fiberSeq}`;
        components.push({
          fiberId: fid,
          name: compName,
          depth,
          key: fiber.key || undefined,
          props: safeSerializeValue(fiber.memoizedProps),
          hasState: Boolean(fiber.memoizedState)
        });
        nextDepth = depth + 1;
      }

      if (fiber.child) walkFiber(fiber.child, nextDepth);
      if (fiber.sibling) walkFiber(fiber.sibling, depth);
    }

    walkFiber(rootFiber, 0);

    if (mode === 'react_suspense') {
      return {
        url: window.location.href,
        reactDetected: true,
        suspenseCount: suspenseBoundaries.length,
        boundaries: suspenseBoundaries
      };
    }

    if (mode === 'react_inspect' && params.componentQuery) {
      const q = String(params.componentQuery).toLowerCase();
      const matched = components.filter(
        (c) => c.fiberId.toLowerCase() === q || c.name.toLowerCase().includes(q)
      );
      return {
        url: window.location.href,
        matchedCount: matched.length,
        components: matched.slice(0, 10)
      };
    }

    const treeText = components
      .map((c) => `${'  '.repeat(Math.min(c.depth, 12))}[${c.fiberId}] <${c.name}${c.key ? ` key="${c.key}"` : ''}>`)
      .join('\n');

    return {
      url: window.location.href,
      reactDetected: true,
      componentCount: components.length,
      suspenseCount: suspenseBoundaries.length,
      tree: treeText
    };
  }

  /* --------------------------------------------------------------------------
     5. WebMCP Page Tool Discovery & Untrusted Origin-Scoped Execution
     -------------------------------------------------------------------------- */

  async function handleWebMcpTools(params = {}) {
    const op = String(params.operation || 'list').toLowerCase();
    const origin = window.location.origin;

    const discoverCatalog = () => {
      const tools = [];
      // 1. W3C / Chrome experimental navigator.modelContext or window.__WEBMCP__
      const registries = [
        navigator.modelContext?.tools,
        window.__WEBMCP__?.tools,
        window.webmcp?.tools
      ].filter(Boolean);

      for (const reg of registries) {
        const arr = Array.isArray(reg) ? reg : typeof reg === 'object' ? Object.values(reg) : [];
        for (const t of arr) {
          if (t && t.name) {
            tools.push({
              name: String(t.name),
              description: String(t.description || '').slice(0, 240),
              inputSchema: t.inputSchema || t.parameters || { type: 'object', properties: {} },
              origin,
              untrusted: true,
              _handler: typeof t.execute === 'function' ? t.execute : typeof t.handler === 'function' ? t.handler : null
            });
          }
        }
      }

      // 2. Declarative <script type="application/mcp+json"> manifests
      for (const script of document.querySelectorAll('script[type="application/mcp+json"]')) {
        try {
          const parsed = JSON.parse(script.textContent || '{}');
          const list = Array.isArray(parsed.tools) ? parsed.tools : [];
          for (const t of list) {
            if (t?.name) {
              tools.push({
                name: String(t.name),
                description: String(t.description || '').slice(0, 240),
                inputSchema: t.inputSchema || { type: 'object', properties: {} },
                endpoint: t.endpoint,
                method: t.method || 'POST',
                origin,
                untrusted: true
              });
            }
          }
        } catch (_) {}
      }

      return tools;
    };

    const catalog = discoverCatalog();

    if (op === 'list') {
      return {
        origin,
        untrusted: true,
        count: catalog.length,
        tools: catalog.map(({ _handler, ...publicMeta }) => publicMeta)
      };
    }

    if (op === 'invoke') {
      const target = catalog.find((t) => t.name === params.toolName);
      if (!target) {
        throw new Error(`WebMCP tool '${params.toolName}' not announced on ${origin}`);
      }
      const args = params.toolArgs || {};
      if (target._handler) {
        const out = await target._handler(args);
        return { origin, untrusted: true, toolName: target.name, result: out };
      }
      if (target.endpoint) {
        const resolvedEndpoint = new URL(target.endpoint, window.location.href).href;
        if (new URL(resolvedEndpoint).origin !== origin) {
          throw new Error(`Blocked cross-origin WebMCP endpoint: ${resolvedEndpoint}`);
        }
        const res = await fetch(resolvedEndpoint, {
          method: target.method || 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(args)
        });
        const data = await res.json().catch(() => null);
        return { origin, untrusted: true, toolName: target.name, status: res.status, result: data };
      }
      throw new Error(`WebMCP tool '${target.name}' has no executable handler or endpoint.`);
    }

    throw new Error(`Unsupported WEBMCP_TOOLS operation '${op}'`);
  }

  /* --------------------------------------------------------------------------
     6. Post-Action DOM Settle & State-Transition Diffs ("Auto-Wait")
     -------------------------------------------------------------------------- */

  function captureStateSnapshot() {
    return {
      url: window.location.href,
      title: document.title,
      dialogsCount: document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]').length,
      interactiveCount: document.querySelectorAll(INTERACTIVE_SELECTOR).length
    };
  }

  function waitForDomSettleAndDiff(beforeSnapshot, quietWindowMs = 35, maxWaitMs = 350) {
    return new Promise((resolve) => {
      const startTime = Date.now();
      let mutationsCount = 0;
      let quietTimer = null;
      let maxTimer = null;

      const finish = () => {
        if (quietTimer) clearTimeout(quietTimer);
        if (maxTimer) clearTimeout(maxTimer);
        observer.disconnect();

        const afterDialogs = document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]').length;
        const afterInteractive = document.querySelectorAll(INTERACTIVE_SELECTOR).length;
        const invalidFields = Array.from(document.querySelectorAll('input:invalid, select:invalid, textarea:invalid, [aria-invalid="true"]'))
          .filter(isElementVisible)
          .slice(0, 5)
          .map((el) => el.validationMessage || getAssociatedLabel(el) || el.name || 'invalid field');

        const urlChanged = window.location.href !== beforeSnapshot.url;
        const delta = afterInteractive - beforeSnapshot.interactiveCount;
        let activeFormElements = undefined;
        if (urlChanged || Math.abs(delta) >= 2 || afterDialogs > beforeSnapshot.dialogsCount) {
          const fresh = findInteractiveElements('', false, true, 0, 35);
          activeFormElements = fresh.elements.map(
            (e) => `${e.ref} [${e.elementId}] <${e.tagName} type="${e.type}"${e.labelText ? ` label="${e.labelText.slice(0, 45)}"` : ''}${e.innerText ? ` text="${e.innerText.slice(0, 35)}"` : ''}>`
          );
        }

        resolve({
          settleTimeMs: Date.now() - startTime,
          mutationsObserved: mutationsCount,
          urlChanged,
          currentUrl: window.location.href,
          dialogOpened: afterDialogs > beforeSnapshot.dialogsCount,
          interactiveCountDelta: delta,
          validationErrors: invalidFields,
          activeFormElements
        });
      };

      const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.target && m.target.className && String(m.target.className).includes('opengravity-')) continue;
          mutationsCount++;
        }
        if (mutationsCount > 0) {
          if (quietTimer) clearTimeout(quietTimer);
          quietTimer = setTimeout(finish, quietWindowMs);
        }
      });

      try {
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['open', 'aria-expanded', 'aria-hidden', 'aria-invalid', 'disabled', 'class']
        });
      } catch (_) {
        return finish();
      }

      quietTimer = setTimeout(finish, quietWindowMs);
      maxTimer = setTimeout(finish, maxWaitMs);
    });
  }

  /* --------------------------------------------------------------------------
     7. Set-of-Marks (SoM), Inspection & Diagnostics
     -------------------------------------------------------------------------- */

  function annotateElementsOnScreen(queryFilter = '', frameId = 0) {
    const res = findInteractiveElements(queryFilter, true, true, frameId);
    return {
      annotatedCount: res.count,
      elements: res.elements
    };
  }

  function renderSomBadges(elements) {
    clearSomAnnotations();
    const container = document.createElement('div');
    container.className = 'opengravity-som-container';

    for (const el of elements) {
      const { x, y, width, height } = el.bounds;
      if (width < 4 || height < 4) continue;

      const box = document.createElement('div');
      box.className = 'opengravity-som-box';
      box.style.left = `${x}px`;
      box.style.top = `${y}px`;
      box.style.width = `${width}px`;
      box.style.height = `${height}px`;

      const tag = document.createElement('div');
      tag.className = 'opengravity-som-tag';
      tag.textContent = `${el.index}`;
      box.appendChild(tag);
      container.appendChild(box);
    }

    document.documentElement.appendChild(container);
    somContainer = container;
  }

  function clearSomAnnotations() {
    if (somContainer) {
      somContainer.remove();
      somContainer = null;
    }
    document.querySelectorAll('.opengravity-som-container').forEach((n) => n.remove());
  }

  function inspectDom() {
    const interactive = findInteractiveElements();
    return {
      title: document.title,
      url: window.location.href,
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      documentHeight: document.documentElement.scrollHeight,
      interactiveElementCount: interactive.count,
      topElements: interactive.elements.slice(0, 40)
    };
  }

  function extractPageText(maxLength = 8000) {
    const elements = document.querySelectorAll(
      'h1, h2, h3, h4, h5, p, li, pre, code, blockquote, td, th, article, section > div, [role="heading"]'
    );
    const lines = [];
    const seenText = new Set();
    let currentLength = 0;

    for (const el of elements) {
      if (!isElementVisible(el)) continue;
      if (el.tagName === 'DIV' && el.querySelector('p, h1, h2, h3, li')) continue;

      const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 2 || seenText.has(text)) continue;
      seenText.add(text);

      let prefix = '';
      const tag = el.tagName.toLowerCase();
      if (tag === 'h1') prefix = '# ';
      else if (tag === 'h2') prefix = '## ';
      else if (tag === 'h3') prefix = '### ';
      else if (tag === 'h4' || tag === 'h5') prefix = '#### ';
      else if (tag === 'li') prefix = '- ';

      const line = `${prefix}${text}`;
      if (currentLength + line.length > maxLength) break;
      lines.push(line);
      currentLength += line.length + 1;
    }

    return {
      title: document.title,
      url: window.location.href,
      extractedLinesCount: lines.length,
      content: lines.join('\n')
    };
  }

  function extractStructuredData(params = {}) {
    const maxTables = params.maxTables ?? 10;
    const maxLinks = params.maxLinks ?? 50;

    const tables = Array.from(document.querySelectorAll('table'))
      .filter(isElementVisible)
      .slice(0, maxTables)
      .map((table, idx) => {
        const headers = Array.from(table.querySelectorAll('thead th, tr:first-child th')).map((th) =>
          (th.innerText || th.textContent || '').replace(/\s+/g, ' ').trim()
        );
        const rows = Array.from(table.querySelectorAll('tbody tr, tr'))
          .slice(headers.length > 0 ? 0 : 1, 50)
          .map((tr) => {
            const cells = Array.from(tr.querySelectorAll('td, th')).map((td) =>
              (td.innerText || td.textContent || '').replace(/\s+/g, ' ').trim()
            );
            if (headers.length > 0 && cells.length === headers.length) {
              const obj = {};
              headers.forEach((h, i) => {
                obj[h || `col_${i + 1}`] = cells[i];
              });
              return obj;
            }
            return cells;
          })
          .filter((r) => (Array.isArray(r) ? r.length > 0 : Object.keys(r).length > 0));

        return { tableIndex: idx + 1, headers, rowCount: rows.length, rows };
      });

    const forms = Array.from(document.querySelectorAll('form'))
      .filter(isElementVisible)
      .map((form, idx) => {
        const fields = Array.from(form.querySelectorAll('input:not([type="hidden"]), select, textarea'))
          .filter(isElementVisible)
          .map((input) => ({
            elementId: input.getAttribute('data-opengravity-id') || undefined,
            name: input.name || input.id || '',
            type: input.type || input.tagName.toLowerCase(),
            label: getAssociatedLabel(input),
            value: getElementValue(input, ''),
            required: Boolean(input.required || input.getAttribute('aria-required') === 'true'),
            valid: input.checkValidity ? input.checkValidity() : true,
            validationMessage: input.validationMessage || undefined
          }));
        return { formIndex: idx + 1, id: form.id || undefined, action: form.action || undefined, fields };
      });

    const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
      .filter(isElementVisible)
      .slice(0, 40)
      .map((h) => ({
        level: h.tagName.toLowerCase(),
        text: (h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim()
      }))
      .filter((h) => h.text.length > 0);

    const links = Array.from(document.querySelectorAll('a[href]'))
      .filter(isElementVisible)
      .slice(0, maxLinks)
      .map((a) => ({
        elementId: a.getAttribute('data-opengravity-id') || undefined,
        text: (a.innerText || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 100),
        href: a.href
      }))
      .filter((l) => l.text && l.href && !l.href.startsWith('javascript:'));

    return {
      title: document.title,
      url: window.location.href,
      headings,
      tables,
      forms,
      links
    };
  }

  function getPageDiagnostics() {
    const failedResources = [];
    try {
      const resources = performance.getEntriesByType('resource') || [];
      for (const res of resources.slice(-100)) {
        if (res.responseStatus && res.responseStatus >= 400) {
          failedResources.push({
            url: res.name,
            initiatorType: res.initiatorType,
            status: res.responseStatus,
            durationMs: Math.round(res.duration)
          });
        }
      }
    } catch (_) {}

    const invalidFields = Array.from(document.querySelectorAll('input, select, textarea, [aria-invalid="true"]'))
      .filter(
        (el) =>
          isElementVisible(el) &&
          ((el.checkValidity && !el.checkValidity()) || el.getAttribute('aria-invalid') === 'true')
      )
      .map((el) => ({
        elementId: el.getAttribute('data-opengravity-id') || el.id || el.name,
        label: getAssociatedLabel(el),
        validationMessage: el.validationMessage || 'aria-invalid=true'
      }));

    return {
      url: window.location.href,
      runtimeErrors: pageDiagnostics,
      failedNetworkResources: failedResources,
      invalidFormFields: invalidFields
    };
  }

  /* --------------------------------------------------------------------------
     8. Virtual SVG Cursor, Occlusion Check & Interactions
     -------------------------------------------------------------------------- */

  function getOrCreateVirtualCursor() {
    if (!virtualCursorElement || !document.documentElement.contains(virtualCursorElement)) {
      const cursor = document.createElement('div');
      cursor.className = 'opengravity-virtual-cursor';
      cursor.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M4 3L19.5 11.2L12.2 13.4L9.5 20.5L4 3Z" fill="#10B981" stroke="#0F172A" stroke-width="1.75" stroke-linejoin="round"/>
        </svg>
        <div class="opengravity-virtual-cursor-label">READY</div>
      `;
      document.documentElement.appendChild(cursor);
      virtualCursorElement = cursor;
    }
    return virtualCursorElement;
  }

  function moveVirtualCursor(targetX, targetY, labelText = 'MOVE') {
    const x = Math.max(4, Math.min(window.innerWidth - 16, Math.round(targetX ?? window.innerWidth / 2)));
    const y = Math.max(4, Math.min(window.innerHeight - 16, Math.round(targetY ?? window.innerHeight / 2)));

    const cursor = getOrCreateVirtualCursor();
    cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;

    const label = cursor.querySelector('.opengravity-virtual-cursor-label');
    if (label) {
      label.textContent = `${labelText} · ${x},${y}`;
    }

    const el = document.elementFromPoint(x, y);
    if (el) {
      el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y, view: window }));
    }

    return {
      x,
      y,
      elementUnderCursor: el ? el.tagName.toLowerCase() : null
    };
  }

  async function hoverElement(elementId) {
    const { node, healed } = resolveNodeWithHealing(elementId);
    if (!node) throw new Error(`Element '${elementId}' not found on page`);

    await ensureInViewport(node);
    const rect = node.getBoundingClientRect();
    const centerX = Math.round(rect.x + rect.width / 2);
    const centerY = Math.round(rect.y + rect.height / 2);

    moveVirtualCursor(centerX, centerY, `HOVER ${elementId}`);
    highlightElement(node, `${elementId} · <${node.tagName.toLowerCase()}>`);

    const eventInit = { bubbles: true, cancelable: true, view: window, clientX: centerX, clientY: centerY };
    node.dispatchEvent(new PointerEvent('pointerover', eventInit));
    node.dispatchEvent(new MouseEvent('mouseover', eventInit));
    node.dispatchEvent(new PointerEvent('pointerenter', { ...eventInit, bubbles: false }));
    node.dispatchEvent(new MouseEvent('mouseenter', { ...eventInit, bubbles: false }));

    return {
      elementId,
      healed,
      success: true,
      bounds: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    };
  }

  function spawnClickRipple(clientX, clientY) {
    const ripple = document.createElement('div');
    ripple.className = 'opengravity-click-ripple';
    ripple.style.left = `${clientX}px`;
    ripple.style.top = `${clientY}px`;
    document.documentElement.appendChild(ripple);
    setTimeout(() => ripple.remove(), 500);
  }

  function isRestrictedDomain() {
    const host = (window.location.hostname || '').toLowerCase();
    return RESTRICTED_HOSTS.some((r) => host === r || host.endsWith(`.${r}`));
  }

  function promptUserForApproval(actionLabel) {
    return new Promise((resolve) => {
      const existing = document.querySelector('.opengravity-approval-banner');
      if (existing) existing.remove();

      const banner = document.createElement('div');
      banner.className = 'opengravity-approval-banner';
      banner.innerHTML = `
        <div class="opengravity-approval-title">OPENGRAVITY SAFETY GATE</div>
        <div class="opengravity-approval-desc">Agent requested sensitive action: <strong>${actionLabel.replace(/</g, '&lt;')}</strong></div>
        <div class="opengravity-approval-actions">
          <button class="opengravity-approval-btn deny">Block</button>
          <button class="opengravity-approval-btn allow">Allow</button>
        </div>
      `;

      banner.querySelector('.allow').addEventListener('click', () => {
        banner.remove();
        resolve(true);
      });
      banner.querySelector('.deny').addEventListener('click', () => {
        banner.remove();
        resolve(false);
      });

      document.documentElement.appendChild(banner);
    });
  }

  function detectCoveringElement(targetNode, x, y) {
    const topEl = document.elementFromPoint(x, y);
    if (!topEl) return null;
    if (topEl === targetNode || targetNode.contains(topEl) || topEl.contains(targetNode)) return null;
    if (topEl.closest('label') && topEl.closest('label').contains(targetNode)) return null;
    if (topEl.className && String(topEl.className).includes('opengravity-')) return null;
    const idStr = topEl.id ? `#${topEl.id}` : '';
    return `<${topEl.tagName.toLowerCase()}${idStr}>`;
  }

  async function clickElement(elementId, options = {}) {
    const { node, healed } = resolveNodeWithHealing(elementId);
    if (!node) throw new Error(`Element '${elementId}' not found on page`);

    if (node.disabled || node.getAttribute('aria-disabled') === 'true') {
      throw new Error(`Element '${elementId}' is disabled.`);
    }

    await ensureInViewport(node);
    const rect = node.getBoundingClientRect();
    const clickX = Math.round(rect.x + (rect.width > 0 ? rect.width / 2 : 4));
    const clickY = Math.round(rect.y + (rect.height > 0 ? rect.height / 2 : 4));

    const coveredBy = detectCoveringElement(node, clickX, clickY);
    if (coveredBy && options.strictOcclusion) {
      throw new Error(`Click blocked: target '${elementId}' is covered by ${coveredBy}. Dismiss the overlay first.`);
    }

    const labelSummary = getAssociatedLabel(node) || node.getAttribute('aria-label') || getCleanElementText(node);
    if (options.confirmDestructive && DESTRUCTIVE_PATTERNS.test(labelSummary)) {
      const approved = await promptUserForApproval(labelSummary);
      if (!approved) {
        throw new Error(`User blocked destructive action on '${labelSummary}'`);
      }
    }

    moveVirtualCursor(clickX, clickY, `CLICK ${elementId}`);
    highlightElement(node, `CLICK · ${elementId}`);
    spawnClickRipple(clickX, clickY);

    const beforeSnap = captureStateSnapshot();
    const buttonMap = { left: 0, middle: 1, right: 2 };
    const btnCode = buttonMap[options.button || 'left'] ?? 0;
    const mods = Array.isArray(options.modifiers)
      ? options.modifiers.map((m) => String(m).toLowerCase())
      : String(options.modifiers || '').toLowerCase().split(',').filter(Boolean);

    const eventInit = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: clickX,
      clientY: clickY,
      button: btnCode,
      buttons: btnCode === 2 ? 2 : btnCode === 1 ? 4 : 1,
      ctrlKey: mods.includes('control') || mods.includes('ctrl'),
      shiftKey: mods.includes('shift'),
      altKey: mods.includes('alt'),
      metaKey: mods.includes('meta') || mods.includes('cmd')
    };

    node.dispatchEvent(new PointerEvent('pointerdown', eventInit));
    node.dispatchEvent(new MouseEvent('mousedown', eventInit));
    if (typeof node.focus === 'function') {
      node.focus({ preventScroll: true });
    }
    node.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }));
    node.dispatchEvent(new MouseEvent('mouseup', { ...eventInit, buttons: 0 }));

    if (btnCode === 2) {
      node.dispatchEvent(new MouseEvent('contextmenu', eventInit));
    } else if (btnCode === 1) {
      node.dispatchEvent(new MouseEvent('auxclick', eventInit));
    } else {
      node.click();
      if (options.doubleClick) {
        node.click();
        node.dispatchEvent(new MouseEvent('dblclick', eventInit));
      }
    }

    const href = node.href || node.getAttribute('href') || node.closest('a')?.href || null;
    const effects = await waitForDomSettleAndDiff(beforeSnap);

    return {
      elementId,
      healed,
      success: true,
      tagName: node.tagName.toLowerCase(),
      href,
      coveredBy: coveredBy || undefined,
      coordinates: { x: clickX, y: clickY },
      effects
    };
  }

  async function clickCoordinates(x, y, options = {}) {
    const targetX = Math.round(x ?? window.innerWidth / 2);
    const targetY = Math.round(y ?? window.innerHeight / 2);

    moveVirtualCursor(targetX, targetY, `CLICK`);
    spawnClickRipple(targetX, targetY);

    const beforeSnap = captureStateSnapshot();
    const el = document.elementFromPoint(targetX, targetY) || document.body;
    const btnCode = options.button === 'right' ? 2 : options.button === 'middle' ? 1 : 0;
    const eventInit = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: targetX,
      clientY: targetY,
      button: btnCode,
      buttons: 1
    };

    el.dispatchEvent(new PointerEvent('pointerdown', eventInit));
    el.dispatchEvent(new MouseEvent('mousedown', eventInit));
    if (typeof el.focus === 'function') {
      el.focus({ preventScroll: true });
    }
    el.dispatchEvent(new PointerEvent('pointerup', { ...eventInit, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...eventInit, buttons: 0 }));
    if (btnCode === 2) {
      el.dispatchEvent(new MouseEvent('contextmenu', eventInit));
    } else {
      el.click();
    }

    const effects = await waitForDomSettleAndDiff(beforeSnap);

    return {
      success: true,
      x: targetX,
      y: targetY,
      clickedTag: el.tagName.toLowerCase(),
      effects
    };
  }

  function setReactCompatibleValue(el, value, inputType = 'insertText', dataChar = null) {
    if (el.isContentEditable) {
      el.innerText = value;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: dataChar ?? value }));
      return;
    }

    const previousValue = el.value;
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : el instanceof HTMLSelectElement
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;

    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }

    const tracker = el._valueTracker;
    if (tracker) {
      tracker.setValue(previousValue);
    }

    el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, inputType, data: dataChar }));
  }

  async function typeTextInElement(elementId, text, options = {}) {
    const { node, healed } = resolveNodeWithHealing(elementId);
    if (!node) throw new Error(`Element '${elementId}' not found on page`);

    const strText = String(text ?? '');
    const delayMs = options.delayMs ?? 0;
    const clearBefore = options.clearBefore ?? true;
    const submitAfter = options.submitAfter ?? false;

    await ensureInViewport(node);
    const rect = node.getBoundingClientRect();
    moveVirtualCursor(
      Math.round(rect.x + Math.min(24, rect.width / 2)),
      Math.round(rect.y + rect.height / 2),
      `TYPE ${elementId}`
    );
    highlightElement(node, `TYPE · ${elementId}`);
    node.focus({ preventScroll: true });

    const beforeSnap = captureStateSnapshot();

    if (clearBefore) {
      setReactCompatibleValue(node, '', 'deleteContentBackward', null);
    }

    if (delayMs > 0 && strText.length > 0) {
      let currentVal = clearBefore ? '' : node.isContentEditable ? node.innerText || '' : node.value || '';
      for (let i = 0; i < strText.length; i++) {
        const char = strText[i];
        currentVal += char;

        node.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true, cancelable: true }));
        node.dispatchEvent(new KeyboardEvent('keypress', { key: char, bubbles: true, cancelable: true }));
        setReactCompatibleValue(node, currentVal, 'insertText', char);
        node.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true, cancelable: true }));

        const jitter = Math.floor(Math.random() * Math.max(4, delayMs * 0.35));
        await new Promise((r) => setTimeout(r, delayMs + jitter));
      }
    } else {
      const nextVal = clearBefore
        ? strText
        : (node.isContentEditable ? node.innerText || '' : node.value || '') + strText;
      setReactCompatibleValue(node, nextVal, 'insertFromPaste', strText);
    }

    node.dispatchEvent(new Event('change', { bubbles: true }));

    let effects = undefined;
    if (submitAfter) {
      await new Promise((r) => setTimeout(r, 100));
      await pressKeyOnElement(elementId, 'Enter');
      effects = await waitForDomSettleAndDiff(beforeSnap);
    } else {
      effects = await waitForDomSettleAndDiff(beforeSnap, 25, 180);
    }

    return {
      elementId,
      healed,
      success: true,
      currentValue: node.isContentEditable ? node.innerText : node.value,
      effects
    };
  }

  async function pressKeyOnElement(elementId, key = 'Enter') {
    const resolved = elementId ? resolveNodeWithHealing(elementId).node : document.activeElement;
    const target = resolved || document.body;

    const parts = String(key).split('+');
    const mainKey = parts[parts.length - 1];
    const mods = parts.slice(0, -1).map((p) => p.toLowerCase());

    const keyMap = {
      Enter: 13,
      Tab: 9,
      Escape: 27,
      Backspace: 8,
      ArrowDown: 40,
      ArrowUp: 38,
      ArrowLeft: 37,
      ArrowRight: 39,
      ' ': 32
    };
    const keyCode = keyMap[mainKey] || mainKey.charCodeAt(0) || 0;
    const eventInit = {
      key: mainKey,
      code: mainKey,
      keyCode,
      which: keyCode,
      ctrlKey: mods.includes('control') || mods.includes('ctrl'),
      shiftKey: mods.includes('shift'),
      altKey: mods.includes('alt'),
      metaKey: mods.includes('meta') || mods.includes('cmd'),
      bubbles: true,
      cancelable: true
    };

    target.dispatchEvent(new KeyboardEvent('keydown', eventInit));
    target.dispatchEvent(new KeyboardEvent('keypress', eventInit));
    target.dispatchEvent(new KeyboardEvent('keyup', eventInit));

    if (mainKey === 'Enter' && target.form) {
      if (typeof target.form.requestSubmit === 'function') {
        target.form.requestSubmit();
      } else {
        target.form.submit();
      }
    }

    return { success: true, key, targetTag: target.tagName.toLowerCase() };
  }

  function matchOptionByQuery(options, rawQuery) {
    if (!options || options.length === 0) return null;
    const normalize = (s) =>
      String(s || '')
        .replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const q = normalize(rawQuery);
    if (!q) return options[0];

    const synonymMap = {
      'united kingdom': ['united kingdom', 'uk', 'great britain', 'england', 'london, uk'],
      uk: ['uk', 'united kingdom', 'great britain'],
      'bachelor': ["bachelor's degree", 'bachelor', 'bsc', 'b.sc', 'undergraduate', 'ba / bsc'],
      "bachelor's": ["bachelor's degree", 'bachelor', 'bsc', 'undergraduate'],
      bsc: ["bachelor's degree", 'bachelor', 'bsc', 'undergraduate'],
      'master': ["master's degree", 'master', 'msc', 'm.sc', 'postgraduate'],
      "master's": ["master's degree", 'master', 'msc', 'postgraduate'],
      'back-end': ['software engineering', 'back-end', 'backend', 'full-stack', 'fullstack', 'general software', 'engineering'],
      backend: ['software engineering', 'back-end', 'backend', 'full-stack', 'fullstack', 'general software', 'engineering'],
      c2: ['c2', 'native', 'proficient', 'fluent', 'c2 (proficient)'],
      native: ['native', 'c2', 'proficient', 'fluent']
    };

    const candidateQueries = [q, ...(synonymMap[q] || [])];
    const scored = options.map((opt) => {
      const text = normalize(opt.innerText || opt.textContent || opt.label || opt.value || '');
      const val = normalize(opt.value || '');
      return { opt, text, val };
    });

    for (const cq of candidateQueries) {
      const exact = scored.find((item) => item.text === cq || (item.val && item.val === cq));
      if (exact) return exact.opt;
    }

    for (const cq of candidateQueries) {
      const escaped = cq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const wordRe = new RegExp(`(?:^|\\b)${escaped}(?:\\b|$)`, 'i');
      const wordMatch = scored.find((item) => wordRe.test(item.text));
      if (wordMatch) return wordMatch.opt;
    }

    for (const cq of candidateQueries) {
      if (cq.length < 2) continue;
      const sub = scored.find((item) => item.text.includes(cq) || (item.text.length >= 2 && cq.includes(item.text)));
      if (sub) return sub.opt;
    }

    return null;
  }

  async function selectOption(elementId, optionValueOrText, fastMode = false) {
    const { node, healed } = resolveNodeWithHealing(elementId);
    if (!node) throw new Error(`Element '${elementId}' not found on page`);

    const query = String(optionValueOrText ?? '').trim().toLowerCase();
    if (!fastMode) {
      await ensureInViewport(node);
      highlightElement(node, `SELECT · ${elementId}`);
    }

    const beforeSnap = fastMode ? null : captureStateSnapshot();

    if (node.tagName.toLowerCase() === 'select') {
      const options = Array.from(node.options);
      const match = matchOptionByQuery(options, query);

      if (!match) {
        return {
          success: false,
          message: `Option '${optionValueOrText}' not found in <select>.`,
          availableOptions: options.map((o) => ({ value: o.value, text: o.text.trim() }))
        };
      }

      setReactCompatibleValue(node, match.value);
      node.dispatchEvent(new Event('change', { bubbles: true }));
      const effects = fastMode ? undefined : await waitForDomSettleAndDiff(beforeSnap);
      return { success: true, healed, selectedValue: match.value, selectedText: match.text.trim(), effects };
    }

    const optionSelector =
      '[role="option"], [role="menuitem"], [class*="option"], .select__option, ul[role="listbox"] li, [id*="-option-"]';
    const queryVisibleOptions = () =>
      Array.from(document.querySelectorAll(optionSelector)).filter(isElementVisible);

    const controlTarget = node.querySelector?.('[class*="control"], [role="combobox"]') || node;
    const innerInput = node.querySelector?.('input') || (node.tagName === 'INPUT' ? node : null);

    if (innerInput) {
      if (innerInput.value) {
        setReactCompatibleValue(innerInput, '', 'deleteContentBackward', null);
      }
      innerInput.focus({ preventScroll: true });
      innerInput.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowDown',
          code: 'ArrowDown',
          keyCode: 40,
          which: 40,
          bubbles: true,
          cancelable: true
        })
      );
    }

    const rect = controlTarget.getBoundingClientRect();
    const clickInit = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0,
      buttons: 1,
      clientX: rect.left + Math.min(20, Math.max(4, rect.width / 2)),
      clientY: rect.top + Math.max(4, rect.height / 2)
    };
    controlTarget.dispatchEvent(new PointerEvent('pointerdown', clickInit));
    controlTarget.dispatchEvent(new MouseEvent('mousedown', clickInit));
    controlTarget.dispatchEvent(new PointerEvent('pointerup', clickInit));
    controlTarget.dispatchEvent(new MouseEvent('mouseup', clickInit));

    await new Promise((r) => setTimeout(r, 15));
    let floatingOptions = queryVisibleOptions();

    if (floatingOptions.length === 0) {
      controlTarget.click();
      await new Promise((r) => setTimeout(r, 20));
      floatingOptions = queryVisibleOptions();
    }

    let matchedOption = matchOptionByQuery(floatingOptions, query);
    const unfilteredOptionTexts = floatingOptions
      .slice(0, 30)
      .map((o) => (o.innerText || o.textContent || '').trim())
      .filter(Boolean);

    if (!matchedOption && innerInput && !innerInput.readOnly) {
      setReactCompatibleValue(innerInput, String(optionValueOrText ?? ''), 'insertText', String(optionValueOrText ?? ''));
      await new Promise((r) => setTimeout(r, 65));
      floatingOptions = queryVisibleOptions();
      matchedOption = matchOptionByQuery(floatingOptions, query);
    }

    if (matchedOption) {
      matchedOption.scrollIntoView({ behavior: 'instant', block: 'nearest' });
      matchedOption.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, view: window }));
      matchedOption.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
      matchedOption.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, view: window }));
      matchedOption.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
      matchedOption.click();
      const effects = fastMode ? undefined : await waitForDomSettleAndDiff(beforeSnap);
      return {
        success: true,
        healed,
        selectedText: (matchedOption.innerText || matchedOption.textContent || '').trim(),
        effects
      };
    }

    const finalOptionTexts =
      unfilteredOptionTexts.length > 0
        ? unfilteredOptionTexts
        : floatingOptions
            .slice(0, 30)
            .map((o) => (o.innerText || o.textContent || '').trim())
            .filter(Boolean);

    if (innerInput && innerInput.value) {
      setReactCompatibleValue(innerInput, '', 'deleteContentBackward', null);
    }
    const escTarget = innerInput || controlTarget;
    escTarget.blur?.();

    return {
      success: false,
      message: `Option '${optionValueOrText}' not found in open dropdown.`,
      visibleOptions: finalOptionTexts
    };
  }

  async function setCheckboxState(elementId, targetChecked = true, fastMode = false) {
    const { node, healed } = resolveNodeWithHealing(elementId);
    if (!node) throw new Error(`Element '${elementId}' not found on page`);

    if (!fastMode) {
      await ensureInViewport(node);
      highlightElement(node, `CHECK · ${elementId}`);
    }

    const isAriaToggle = node.hasAttribute('aria-checked');
    const currentChecked = isAriaToggle
      ? node.getAttribute('aria-checked') === 'true'
      : Boolean(node.checked);

    if (currentChecked !== targetChecked) {
      node.click();
      if (!isAriaToggle && node.checked !== targetChecked) {
        const prev = node.checked;
        const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'checked');
        if (descriptor && descriptor.set) {
          descriptor.set.call(node, targetChecked);
        } else {
          node.checked = targetChecked;
        }
        if (node._valueTracker) {
          node._valueTracker.setValue(String(prev));
        }
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }

    return {
      elementId,
      healed,
      success: true,
      checked: isAriaToggle ? node.getAttribute('aria-checked') === 'true' : Boolean(node.checked)
    };
  }

  async function uploadFileToInput(params = {}) {
    const { elementId, fileName = 'upload.txt', mimeType = 'text/plain', base64Data, textContent } = params;
    const { node } = elementId ? resolveNodeWithHealing(elementId) : { node: null };

    let bytes;
    if (base64Data) {
      const cleanBase64 = String(base64Data).replace(/^data:[^;]+;base64,/, '');
      const binaryStr = atob(cleanBase64);
      bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
    } else {
      bytes = new TextEncoder().encode(String(textContent ?? ''));
    }

    const file = new File([bytes], fileName, { type: mimeType, lastModified: Date.now() });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);

    const targetInput =
      node?.tagName === 'INPUT' && node?.type === 'file'
        ? node
        : node?.querySelector?.('input[type="file"]') ||
          node?.parentElement?.querySelector?.('input[type="file"]') ||
          node?.closest?.('form, section, div')?.querySelector?.('input[type="file"]') ||
          document.querySelector('input[type="file"]');

    if (!targetInput) {
      throw new Error(`No <input type="file"> found on page for '${elementId || 'document'}'`);
    }

    highlightElement(node || targetInput, `UPLOAD · ${fileName}`);
    targetInput.files = dataTransfer.files;
    targetInput.dispatchEvent(new Event('input', { bubbles: true }));
    targetInput.dispatchEvent(new Event('change', { bubbles: true }));

    return {
      success: true,
      elementId,
      fileName,
      byteLength: bytes.byteLength,
      mimeType
    };
  }

  async function dragAndDrop(params = {}) {
    const { sourceElementId, targetElementId, startX, startY, endX, endY } = params;
    let sx = startX;
    let sy = startY;
    let ex = endX;
    let ey = endY;

    let sourceNode = sourceElementId ? resolveNodeWithHealing(sourceElementId).node : null;
    let targetNode = targetElementId ? resolveNodeWithHealing(targetElementId).node : null;

    if (sourceNode) {
      await ensureInViewport(sourceNode);
      const r = sourceNode.getBoundingClientRect();
      sx = Math.round(r.x + r.width / 2);
      sy = Math.round(r.y + r.height / 2);
    }
    if (targetNode) {
      const r = targetNode.getBoundingClientRect();
      ex = Math.round(r.x + r.width / 2);
      ey = Math.round(r.y + r.height / 2);
    }

    if (sx === undefined || sy === undefined || ex === undefined || ey === undefined) {
      throw new Error('DRAG_AND_DROP requires either sourceElementId/targetElementId or startX/startY/endX/endY');
    }

    sourceNode = sourceNode || document.elementFromPoint(sx, sy) || document.body;
    targetNode = targetNode || document.elementFromPoint(ex, ey) || document.body;

    moveVirtualCursor(sx, sy, 'DRAG START');
    const dataTransfer = new DataTransfer();

    sourceNode.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: sx, clientY: sy, buttons: 1 }));
    sourceNode.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: sx, clientY: sy, buttons: 1 }));
    sourceNode.dispatchEvent(new DragEvent('dragstart', { bubbles: true, clientX: sx, clientY: sy, dataTransfer }));

    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const cx = Math.round(sx + ((ex - sx) * i) / steps);
      const cy = Math.round(sy + ((ey - sy) * i) / steps);
      moveVirtualCursor(cx, cy, 'DRAGGING');
      const overEl = document.elementFromPoint(cx, cy) || targetNode;
      overEl.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx, clientY: cy, buttons: 1 }));
      overEl.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: cx, clientY: cy, buttons: 1 }));
      overEl.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer }));
      await new Promise((r) => setTimeout(r, 40));
    }

    targetNode.dispatchEvent(new DragEvent('dragenter', { bubbles: true, clientX: ex, clientY: ey, dataTransfer }));
    targetNode.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: ex, clientY: ey, dataTransfer }));
    sourceNode.dispatchEvent(new DragEvent('dragend', { bubbles: true, clientX: ex, clientY: ey, dataTransfer }));
    targetNode.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: ex, clientY: ey }));
    targetNode.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: ex, clientY: ey }));

    return {
      success: true,
      from: { x: sx, y: sy },
      to: { x: ex, y: ey }
    };
  }

  /* --------------------------------------------------------------------------
     9. Structured Form Autofill (with Domain Security Check)
     -------------------------------------------------------------------------- */

  async function autofillForm(fields = {}) {
    if (isRestrictedDomain()) {
      throw new Error(`AUTOFILL_FORM is blocked on restricted security domain: ${window.location.hostname}`);
    }

    if (!fields || typeof fields !== 'object' || Object.keys(fields).length === 0) {
      return {
        success: false,
        filledCount: 0,
        message: 'Provide a non-empty fields object mapping field names/labels/elementIds to values.'
      };
    }

    const beforeSnap = captureStateSnapshot();
    const getActiveControls = () =>
      collectInteractiveNodes(document).filter((el) => {
        if (!isElementVisible(el) || el.disabled) return false;
        const tag = el.tagName.toLowerCase();
        if (
          tag === 'input' &&
          el.getBoundingClientRect().width <= 6 &&
          el.closest('[class*="select__control"], [class*="Select-control"]')
        ) {
          return false;
        }
        const isCombobox =
          el.getAttribute('role') === 'combobox' ||
          el.matches?.('[class*="select__control"], [class*="Select-control"], [aria-haspopup="listbox"]');
        return tag === 'input' || tag === 'textarea' || tag === 'select' || isCombobox;
      });

    let allControls = getActiveControls();
    const filledFields = [];
    const unmatchedDropdowns = [];
    const usedControls = new Set();

    for (const [key, val] of Object.entries(fields)) {
      if (val === undefined || val === null) continue;
      const normalizedKey = key.toLowerCase().replace(/[_-]/g, ' ').trim();
      allControls = getActiveControls();

      let targetControl = null;
      if (key.startsWith('og_') || key.startsWith('@e') || key.startsWith('#')) {
        targetControl = resolveNodeWithHealing(normalizeOgId(key)).node;
      }

      if (!targetControl) {
        targetControl = allControls.find((ctrl) => {
          if (usedControls.has(ctrl)) return false;
          const descriptors = [
            ctrl.getAttribute('data-opengravity-id'),
            ctrl.id,
            ctrl.name,
            ctrl.getAttribute('autocomplete'),
            ctrl.getAttribute('placeholder'),
            ctrl.getAttribute('aria-label'),
            getAssociatedLabel(ctrl)
          ]
            .filter(Boolean)
            .map((s) => String(s).toLowerCase());

          return descriptors.some(
            (d) => d === normalizedKey || d.includes(normalizedKey) || d.replace(/[_-]/g, ' ').includes(normalizedKey)
          );
        });
      }

      if (!targetControl) continue;
      usedControls.add(targetControl);

      let ogId = targetControl.getAttribute('data-opengravity-id');
      if (!ogId) {
        elementIdCounter++;
        ogId = `og_el_${elementIdCounter}`;
        try {
          targetControl.setAttribute('data-opengravity-id', ogId);
        } catch (_) {}
        elementRegistry.set(ogId, targetControl);
      }

      const tag = targetControl.tagName.toLowerCase();
      const inputType = (targetControl.type || '').toLowerCase();
      const isCombobox =
        tag === 'select' ||
        targetControl.getAttribute('role') === 'combobox' ||
        targetControl.matches?.('[class*="select__control"], [class*="Select-control"], [aria-haspopup="listbox"]');

      if (inputType === 'checkbox' || inputType === 'radio' || targetControl.hasAttribute('aria-checked')) {
        const checkRes = await setCheckboxState(ogId, Boolean(val), true);
        filledFields.push({ key, elementId: ogId, type: 'checkbox', checked: checkRes.checked });
      } else if (isCombobox) {
        const selRes = await selectOption(ogId, String(val), true);
        if (selRes.success) {
          filledFields.push({ key, elementId: ogId, type: 'select', selectedText: selRes.selectedText });
        } else {
          unmatchedDropdowns.push({
            key,
            elementId: ogId,
            label: getAssociatedLabel(targetControl),
            attemptedValue: val,
            visibleOptions: selRes.visibleOptions || selRes.availableOptions || []
          });
        }
      } else {
        targetControl.focus({ preventScroll: true });
        setReactCompatibleValue(targetControl, String(val));
        targetControl.dispatchEvent(new Event('change', { bubbles: true }));
        filledFields.push({ key, elementId: ogId, type: 'text', value: String(val) });
      }
    }

    const effects = await waitForDomSettleAndDiff(beforeSnap);

    return {
      success: unmatchedDropdowns.length === 0,
      filledCount: filledFields.length,
      filledFields,
      unmatchedDropdowns: unmatchedDropdowns.length > 0 ? unmatchedDropdowns : undefined,
      totalControlsScanned: allControls.length,
      effects
    };
  }

  /* --------------------------------------------------------------------------
     10. Workflow & First-Party JSON API Flow Recorder
     -------------------------------------------------------------------------- */

  function buildResilientTargetSelector(el) {
    if (el.id) return `#${CSS.escape(el.id)}`;
    if (el.name) return `${el.tagName.toLowerCase()}[name="${CSS.escape(el.name)}"]`;
    const aria = el.getAttribute('aria-label');
    if (aria) return `${el.tagName.toLowerCase()}[aria-label="${CSS.escape(aria)}"]`;
    return el.getAttribute('data-opengravity-id') || el.tagName.toLowerCase();
  }

  function installFetchCapture() {
    if (origFetch || typeof window.fetch !== 'function') return;
    origFetch = window.fetch;
    window.fetch = async function (...args) {
      const res = await origFetch.apply(this, args);
      if (isRecordingWorkflow) {
        try {
          const reqInput = args[0];
          const reqInit = args[1] || {};
          const rawUrl = typeof reqInput === 'string' ? reqInput : reqInput?.url || '';
          const fullUrl = new URL(rawUrl, window.location.href).href;
          if (new URL(fullUrl).origin === window.location.origin) {
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('application/json')) {
              const cloned = res.clone();
              const jsonSample = await cloned.json().catch(() => null);
              recordedApiCalls.push({
                id: `s${recordedApiCalls.length + 1}`,
                url: fullUrl,
                method: (reqInit.method || reqInput?.method || 'GET').toUpperCase(),
                requestBody: typeof reqInit.body === 'string' ? reqInit.body : undefined,
                status: res.status,
                responseContentType: ct,
                responseJsonSample: jsonSample
              });
            }
          }
        } catch (_) {}
      }
      return res;
    };
  }

  function persistStorageSafe(data) {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.set(data);
      }
    } catch (_) {}
  }

  function onUserClickRecord(e) {
    if (!isRecordingWorkflow || !e.isTrusted) return;
    const target = e.target?.closest?.(INTERACTIVE_SELECTOR) || e.target;
    if (!target || (target.className && String(target.className).includes('opengravity-'))) return;
    if (target.tagName === 'INPUT' && ['text', 'email', 'search', 'password', 'tel', 'url', 'number'].includes(target.type)) {
      return;
    }

    recordedSteps.push({
      action: 'CLICK_ELEMENT',
      params: {
        elementId: buildResilientTargetSelector(target),
        label: getAssociatedLabel(target) || getCleanElementText(target)
      },
      recordedAt: Date.now()
    });
    persistStorageSafe({ opengravity_recorded_steps: recordedSteps });
  }

  function onUserChangeRecord(e) {
    if (!isRecordingWorkflow || !e.isTrusted) return;
    const target = e.target;
    if (!target || target.type === 'password') return;

    if (target.tagName === 'SELECT') {
      recordedSteps.push({
        action: 'SELECT_OPTION',
        params: {
          elementId: buildResilientTargetSelector(target),
          value: target.value
        },
        recordedAt: Date.now()
      });
    } else if (target.type === 'checkbox' || target.type === 'radio') {
      recordedSteps.push({
        action: 'SET_CHECKBOX',
        params: {
          elementId: buildResilientTargetSelector(target),
          checked: Boolean(target.checked)
        },
        recordedAt: Date.now()
      });
    } else {
      recordedSteps.push({
        action: 'TYPE_TEXT',
        params: {
          elementId: buildResilientTargetSelector(target),
          text: String(target.value || ''),
          clearBefore: true
        },
        recordedAt: Date.now()
      });
    }
    persistStorageSafe({ opengravity_recorded_steps: recordedSteps });
  }

  function startWorkflowRecording() {
    if (testCapture) throw new Error('Stop the test recording first.');
    isRecordingWorkflow = true;
    recordedSteps = [];
    recordedApiCalls = [];
    installFetchCapture();
    document.addEventListener('click', onUserClickRecord, true);
    document.addEventListener('change', onUserChangeRecord, true);
    persistStorageSafe({ opengravity_recording_active: true, opengravity_recorded_steps: [] });
    return { recording: true, startedUrl: window.location.href, startedAt: new Date().toISOString() };
  }

  function stopWorkflowRecording() {
    isRecordingWorkflow = false;
    document.removeEventListener('click', onUserClickRecord, true);
    document.removeEventListener('change', onUserChangeRecord, true);
    persistStorageSafe({ opengravity_recording_active: false });
    return {
      recording: false,
      url: window.location.href,
      stepCount: recordedSteps.length,
      stepsCount: recordedSteps.length,
      steps: recordedSteps,
      apiCallsCount: recordedApiCalls.length,
      apiCalls: recordedApiCalls
    };
  }

  // Test export records control names and actions only. Field values, headers,
  // request URLs and response bodies never enter this in-memory recording.
  let testCapture = null;
  let restoreTestFetch = null;
  function recordTestEvent(event) {
    if (!event.isTrusted || !testCapture) return;
    const target = event.target.closest?.('input,button,textarea,select,[role=button]');
    if (!target) return;
    const button = target.matches('button,input[type=submit],input[type=button],[role=button]');
    if ((event.type === 'click') !== button) return;
    const by = target.dataset.testid ? 'testid' : button ? 'button' : 'label';
    const labelledBy = (target.getAttribute('aria-labelledby') || '').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent.trim()).filter(Boolean).join(' ');
    const nativeLabel = Array.from(target.labels || [], label => label.textContent.trim()).join(' ');
    const name = target.dataset.testid || labelledBy || target.getAttribute('aria-label') ||
      nativeLabel || (button && (target.textContent.trim() || target.value));
    const locator = { by, name: name || '' };
    if (event.type === 'click') testCapture.steps.push({ action: 'click', locator });
    else if (target.type === 'checkbox') testCapture.steps.push({ action: 'check', locator, checked: target.checked });
    else if (target.matches('textarea,input:not([type]),input[type=text],input[type=email],input[type=search],input[type=tel],input[type=url],input[type=number]')) testCapture.steps.push({ action: 'fill', locator });
    else testCapture.steps.push({ action: 'unsupported', locator });
  }

  function startTestCapture() {
    if (testCapture || isRecordingWorkflow) throw new Error('Stop the current recording first.');
    const capture = { testCapture: true, steps: [], failures: [] };
    testCapture = capture;
    document.addEventListener('click', recordTestEvent, true);
    document.addEventListener('change', recordTestEvent, true);
    const original = window.fetch;
    const monitored = async function (...args) {
      const response = await original.apply(this, args);
      if (testCapture === capture && !response.ok && response.url && new URL(response.url).origin === location.origin) {
        const method = String(args[1]?.method || args[0]?.method || 'GET').toUpperCase();
        capture.failures.push({ method: ['GET','POST','PUT','PATCH','DELETE'].includes(method) ? method : 'OTHER', status: response.status });
      }
      return response;
    };
    window.fetch = monitored;
    restoreTestFetch = () => { if (window.fetch === monitored) window.fetch = original; };
    return { recording: true };
  }

  function stopTestCapture() {
    if (!testCapture) throw new Error('Start a test recording on this page first.');
    document.removeEventListener('click', recordTestEvent, true);
    document.removeEventListener('change', recordTestEvent, true);
    restoreTestFetch();
    const result = testCapture;
    testCapture = null;
    restoreTestFetch = null;
    return result;
  }

  function getRecordedWorkflow(mode = 'get') {
    const normalized = String(mode || 'get').toLowerCase();
    if (normalized === 'test_start') return startTestCapture();
    if (normalized === 'test_stop') return stopTestCapture();
    if (normalized === 'start') {
      return startWorkflowRecording();
    }
    if (normalized === 'stop') {
      return stopWorkflowRecording();
    }
    return {
      recording: isRecordingWorkflow,
      url: window.location.href,
      stepCount: recordedSteps.length,
      stepsCount: recordedSteps.length,
      steps: recordedSteps,
      apiCallsCount: recordedApiCalls.length,
      apiCalls: recordedApiCalls
    };
  }

  /* --------------------------------------------------------------------------
     11. Self-Healing Element Resolver & Viewport Utilities
     -------------------------------------------------------------------------- */

  function resolveNodeWithHealing(rawId) {
    const ogId = normalizeOgId(rawId);
    if (!ogId) return { node: document.activeElement, healed: false };

    if (elementRegistry.has(ogId)) {
      const el = elementRegistry.get(ogId);
      if (el && el.isConnected) {
        return { node: el, healed: false };
      }
    }

    const byAttr = document.querySelector(`[data-opengravity-id="${CSS.escape(ogId)}"]`);
    if (byAttr && byAttr.isConnected) {
      elementRegistry.set(ogId, byAttr);
      return { node: byAttr, healed: false };
    }

    const fp = elementFingerprints.get(ogId);
    if (fp) {
      const candidates = collectInteractiveNodes(document).filter(isElementVisible);
      const match = candidates.find((c) => {
        if (c.tagName.toLowerCase() !== fp.tagName) return false;
        if (fp.id && c.id === fp.id) return true;
        if (fp.name && c.name === fp.name && fp.labelText === getAssociatedLabel(c)) return true;
        if (fp.ariaLabel && c.getAttribute('aria-label') === fp.ariaLabel) return true;
        if (fp.innerText && getCleanElementText(c) === fp.innerText) return true;
        if (fp.placeholder && c.placeholder === fp.placeholder) return true;
        return false;
      });

      if (match) {
        try {
          match.setAttribute('data-opengravity-id', ogId);
        } catch (_) {}
        elementRegistry.set(ogId, match);
        return { node: match, healed: true };
      }
    }

    const byId = document.getElementById(ogId);
    if (byId) return { node: byId, healed: false };
    try {
      const bySel = document.querySelector(ogId);
      if (bySel) return { node: bySel, healed: false };
    } catch (_) {}
    return { node: null, healed: false };
  }

  function getElementByOgId(ogId) {
    return resolveNodeWithHealing(ogId).node;
  }

  async function ensureInViewport(node) {
    const rect = node.getBoundingClientRect();
    const inView =
      rect.top >= 0 &&
      rect.left >= 0 &&
      rect.bottom <= window.innerHeight &&
      rect.right <= window.innerWidth;

    if (!inView) {
      node.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
    }
  }

  function highlightElement(node, labelText = '') {
    if (activeHighlightOverlay) {
      activeHighlightOverlay.remove();
      activeHighlightOverlay = null;
    }
    if (activeHighlightTimer) {
      clearTimeout(activeHighlightTimer);
      activeHighlightTimer = null;
    }

    const rect = node.getBoundingClientRect();
    const overlay = document.createElement('div');
    overlay.className = 'opengravity-target-highlight';
    overlay.style.top = `${rect.top + window.scrollY}px`;
    overlay.style.left = `${rect.left + window.scrollX}px`;
    overlay.style.width = `${Math.max(8, rect.width)}px`;
    overlay.style.height = `${Math.max(8, rect.height)}px`;

    if (labelText) {
      const badge = document.createElement('div');
      badge.className = 'opengravity-target-badge';
      badge.textContent = labelText;
      overlay.appendChild(badge);
    }

    document.documentElement.appendChild(overlay);
    activeHighlightOverlay = overlay;

    activeHighlightTimer = setTimeout(() => {
      if (activeHighlightOverlay === overlay) {
        overlay.remove();
        activeHighlightOverlay = null;
      }
    }, 2000);
  }

  function highlightRegion(params = {}) {
    const { x = 100, y = 100, width = 200, height = 100, label = 'INSPECT' } = params;
    const box = document.createElement('div');
    box.className = 'opengravity-laser-box';
    box.style.left = `${x + window.scrollX}px`;
    box.style.top = `${y + window.scrollY}px`;
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;

    const badge = document.createElement('div');
    badge.className = 'opengravity-laser-label';
    badge.textContent = label;
    box.appendChild(badge);

    document.documentElement.appendChild(box);
    setTimeout(() => box.remove(), 2500);

    return { success: true, region: { x, y, width, height, label } };
  }

  function scrollViewport(direction = 'down', distance = 500, target = null, elementId = null) {
    const container = elementId ? getElementByOgId(elementId) : null;

    if (container && container !== document.body && container !== document.documentElement) {
      if (target === 'top' || direction === 'top') {
        container.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (target === 'bottom' || direction === 'bottom') {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
      } else {
        const delta = direction === 'up' ? -Math.abs(distance) : Math.abs(distance);
        container.scrollBy({ top: delta, behavior: 'smooth' });
      }
      return {
        elementId,
        scrollTop: Math.round(container.scrollTop),
        maxScrollTop: Math.max(0, container.scrollHeight - container.clientHeight)
      };
    }

    if (target === 'top' || direction === 'top') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (target === 'bottom' || direction === 'bottom') {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
    } else {
      const delta = direction === 'up' ? -Math.abs(distance) : Math.abs(distance);
      window.scrollBy({ top: delta, behavior: 'smooth' });
    }

    return {
      scrollX: Math.round(window.scrollX),
      scrollY: Math.round(window.scrollY),
      maxScrollY: Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
    };
  }

  async function waitForElement(queryOrSelector, timeoutMs = 8000) {
    const startTime = Date.now();
    const query = String(queryOrSelector || '').trim();

    while (Date.now() - startTime < timeoutMs) {
      try {
        const directMatch = document.querySelector(query);
        if (directMatch && isElementVisible(directMatch)) {
          const found = findInteractiveElements();
          const mapped = found.elements.find((e) => getElementByOgId(e.elementId) === directMatch);
          return {
            success: true,
            matchedElement: mapped || { tagName: directMatch.tagName.toLowerCase(), id: directMatch.id },
            waitTimeMs: Date.now() - startTime
          };
        }
      } catch (_) {}

      const found = findInteractiveElements(query);
      if (found.count > 0) {
        return {
          success: true,
          matchedElement: found.elements[0],
          waitTimeMs: Date.now() - startTime
        };
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    throw new Error(`Timeout waiting for element matching '${queryOrSelector}' after ${timeoutMs}ms.`);
  }

  async function waitForText(text, state = 'visible', timeoutMs = 8000) {
    if (!text) throw new Error('WAIT_FOR_TEXT requires a non-empty text parameter');
    const startTime = Date.now();
    const needle = String(text).toLowerCase();
    const expectHidden = state === 'hidden' || state === 'gone';

    while (Date.now() - startTime < timeoutMs) {
      const bodyText = (document.body?.innerText || '').toLowerCase();
      const present = bodyText.includes(needle);
      if ((expectHidden && !present) || (!expectHidden && present)) {
        return {
          success: true,
          text,
          state: expectHidden ? 'hidden' : 'visible',
          waitTimeMs: Date.now() - startTime
        };
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    throw new Error(
      `Timeout waiting for text '${text}' to become ${expectHidden ? 'hidden' : 'visible'} after ${timeoutMs}ms.`
    );
  }

  function isElementVisible(elem) {
    if (!elem || !elem.isConnected) return false;
    try {
      const style = window.getComputedStyle(elem);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
      const rect = elem.getBoundingClientRect();
      if (rect.width <= 1 && rect.height <= 1) return false;
    } catch (_) {
      return false;
    }
    return true;
  }

  function getCleanElementText(node) {
    const raw = node.innerText || node.textContent || '';
    return raw.replace(/\s+/g, ' ').trim().slice(0, 140);
  }

  function getElementValue(node, fallbackText) {
    if (node.tagName === 'INPUT' && (node.type === 'checkbox' || node.type === 'radio')) {
      return node.checked ? 'checked' : 'unchecked';
    }
    if (node.value !== undefined && node.value !== '') {
      return String(node.value).slice(0, 140);
    }
    return fallbackText;
  }

  function getAssociatedLabel(elem) {
    try {
      if (elem.labels && elem.labels.length > 0) {
        return Array.from(elem.labels)
          .map((l) => l.innerText.trim())
          .filter(Boolean)
          .join(' ');
      }
      if (elem.id) {
        const root = elem.getRootNode() || document;
        const label = root.querySelector?.(`label[for="${CSS.escape(elem.id)}"]`);
        if (label) return label.innerText.trim();
      }
      const parentLabel = elem.closest('label');
      if (parentLabel) {
        return parentLabel.innerText.replace(/\s+/g, ' ').trim().slice(0, 120);
      }
      const labelledBy = elem.getAttribute('aria-labelledby');
      if (labelledBy) {
        const text = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.innerText?.trim())
          .filter(Boolean)
          .join(' ');
        if (text) return text;
      }
      // Buttons have their own accessible name. A neighboring field label belongs to its input.
      if (elem.matches('button,[role=button],input[type=button],input[type=submit]')) {
        return elem.getAttribute('aria-label') || elem.textContent.trim() || elem.value || '';
      }
      let curr = elem;
      for (let depth = 0; depth < 3 && curr; depth++) {
        const prev = curr.previousElementSibling;
        if (prev && ['LABEL', 'SPAN', 'P', 'DIV', 'H4', 'H5'].includes(prev.tagName)) {
          const t = (prev.innerText || '').replace(/\s+/g, ' ').trim();
          if (t && t.length > 1 && t.length < 130) return t;
        }
        curr = curr.parentElement;
      }
    } catch (_) {}
    return '';
  }
})();
