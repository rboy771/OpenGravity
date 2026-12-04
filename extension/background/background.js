/**
 * OpenGravity Background Service Worker v4.0.0
 * - Hybrid Chrome DevTools Protocol (chrome.debugger) Engine with Persistent Tab Sessions
 * - Network Interception & Mocking (Fetch), Request Inspection & HAR 1.2 Export (Network)
 * - Cookies & Storage CRUD, Device/Viewport/Geo/Media/Offline Emulation
 * - Embedded axe-core WCAG Accessibility Audits, PDF Export & CPU/Timeline Profiling
 * - Tab Labels, Pinning, Background Tab Throttling Control & Dialog/Frame Management
 */

const DEFAULT_SERVER_URL = 'ws://127.0.0.1:9223';
const RESTRICTED_HOSTS = ['1password.com', 'bitwarden.com', 'lastpass.com', 'dashlane.com'];

const DEVICE_PRESETS = {
  'iPhone 15 Pro': {
    width: 393,
    height: 852,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
  },
  'iPhone 14': {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'
  },
  'Pixel 8': {
    width: 412,
    height: 915,
    deviceScaleFactor: 2.625,
    mobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
  },
  'iPad Pro': {
    width: 1024,
    height: 1366,
    deviceScaleFactor: 2,
    mobile: true,
    userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
  },
  'Desktop 1080p': {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
    userAgent: ''
  }
};

let serverUrl = DEFAULT_SERVER_URL;
let socket = null;
let isConnected = false;
let reconnectTimer = null;
let heartbeatInterval = null;
let lastPingSentAt = 0;
let lastLatencyMs = null;

const frameElementMap = new Map();
const selectedFrameByTab = new Map(); // tabId -> frameId
const tabLabels = new Map(); // label -> tabId
let pinnedTabId = null;

// Persistent CDP state per tabId
const persistentCdpTabs = new Set();
const tabNetworkLogs = new Map(); // tabId -> Array
const tabRouteRules = new Map(); // tabId -> Array
const tabDialogs = new Map(); // tabId -> { open, type, message }
const tabTraceBuffers = new Map(); // tabId -> Array
let autoAcceptDialogs = true;

function initKeepAliveAlarm() {
  if (chrome.alarms) {
    chrome.alarms.create('opengravity-keepalive', { periodInMinutes: 0.4 });
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === 'opengravity-keepalive') {
        if (!socket || socket.readyState !== WebSocket.OPEN) {
          connectRelayServer();
        }
      }
    });
  }
}

function wireDebuggerEvents() {
  if (!chrome.debugger?.onEvent) return;

  chrome.debugger.onEvent.addListener(async (source, method, params) => {
    const tabId = source.tabId;
    if (!tabId) return;

    if (method === 'Network.requestWillBeSent') {
      if (!tabNetworkLogs.has(tabId)) tabNetworkLogs.set(tabId, []);
      const logs = tabNetworkLogs.get(tabId);
      logs.push({
        requestId: params.requestId,
        url: params.request?.url,
        method: params.request?.method,
        requestHeaders: params.request?.headers,
        postData: params.request?.postData,
        resourceType: params.type,
        startedAt: Date.now(),
        status: null,
        mimeType: null
      });
      if (logs.length > 300) logs.shift();
    } else if (method === 'Network.responseReceived') {
      const logs = tabNetworkLogs.get(tabId) || [];
      const rec = logs.find((r) => r.requestId === params.requestId);
      if (rec) {
        rec.status = params.response?.status;
        rec.statusText = params.response?.statusText;
        rec.mimeType = params.response?.mimeType;
        rec.responseHeaders = params.response?.headers;
        rec.completedAt = Date.now();
      }
    } else if (method === 'Fetch.requestPaused') {
      const rules = tabRouteRules.get(tabId) || [];
      const reqUrl = params.request?.url || '';
      const resType = String(params.resourceType || '').toLowerCase();
      const matched = rules.find((rule) => {
        if (rule.resourceTypes?.length && !rule.resourceTypes.map((x) => x.toLowerCase()).includes(resType)) {
          return false;
        }
        if (rule.pattern === '*') return true;
        const regexStr = '^' + rule.pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$';
        return new RegExp(regexStr, 'i').test(reqUrl) || reqUrl.includes(rule.pattern);
      });

      try {
        if (matched?.operation === 'abort') {
          await chrome.debugger.sendCommand({ tabId }, 'Fetch.failRequest', {
            requestId: params.requestId,
            errorReason: 'BlockedByClient'
          });
        } else if (matched?.operation === 'mock') {
          const rawBody = matched.body ?? '{}';
          const base64Body = btoa(unescape(encodeURIComponent(rawBody)));
          const responseHeaders = Object.entries({
            'content-type': 'application/json',
            'access-control-allow-origin': '*',
            ...(matched.headers || {})
          }).map(([name, value]) => ({ name, value: String(value) }));
          await chrome.debugger.sendCommand({ tabId }, 'Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: matched.status || 200,
            responseHeaders,
            body: base64Body
          });
        } else {
          await chrome.debugger.sendCommand({ tabId }, 'Fetch.continueRequest', {
            requestId: params.requestId
          });
        }
      } catch (_) {}
    } else if (method === 'Page.javascriptDialogOpening') {
      tabDialogs.set(tabId, {
        open: true,
        type: params.type,
        message: params.message,
        defaultPrompt: params.defaultPrompt
      });
      if (autoAcceptDialogs && (params.type === 'alert' || params.type === 'beforeunload')) {
        await chrome.debugger.sendCommand({ tabId }, 'Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
        tabDialogs.set(tabId, { open: false });
      }
    } else if (method === 'Tracing.dataCollected') {
      if (Array.isArray(params.value)) {
        if (!tabTraceBuffers.has(tabId)) tabTraceBuffers.set(tabId, []);
        tabTraceBuffers.get(tabId).push(...params.value);
      }
    }
  });

  chrome.debugger.onDetach?.addListener((source) => {
    if (source.tabId) {
      persistentCdpTabs.delete(source.tabId);
    }
  });
}

function connectRelayServer() {
  if (socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) {
    return;
  }

  try {
    socket = new WebSocket(serverUrl);

    socket.onopen = () => {
      isConnected = true;
      updateBadge('ON', '#10B981');
      broadcastState({ connected: true, serverUrl, latencyMs: lastLatencyMs });

      sendMsg({
        type: 'HANDSHAKE',
        extensionVersion: '4.0.0',
        userAgent: navigator.userAgent,
        timestamp: Date.now(),
        capabilities: [
          'LIST_TABS', 'GET_ACTIVE_TAB', 'SWITCH_TAB', 'OPEN_TAB', 'CLOSE_TAB', 'TAB_CONTROL',
          'NAVIGATE', 'RELOAD_PAGE', 'HISTORY_BACK', 'HISTORY_FORWARD',
          'SCREENSHOT', 'EXPORT_PDF', 'FIND_ELEMENTS', 'FIND_LOCATOR', 'GET_DOM_TREE',
          'ANNOTATE_ELEMENTS', 'CLEAR_ANNOTATIONS', 'ROAM_SCREEN', 'MOVE_MOUSE',
          'HOVER_ELEMENT', 'CLICK_ELEMENT', 'CLICK_COORDINATES', 'TYPE_TEXT',
          'PRESS_KEY', 'SELECT_OPTION', 'SET_CHECKBOX', 'UPLOAD_FILE',
          'DRAG_AND_DROP', 'AUTOFILL_FORM', 'BATCH_EXECUTE',
          'START_RECORDING', 'STOP_RECORDING', 'GET_RECORDED_WORKFLOW',
          'GET_PAGE_TEXT', 'EXTRACT_STRUCTURED_DATA', 'GET_PAGE_DIAGNOSTICS',
          'WAIT_FOR_ELEMENT', 'WAIT_FOR_TEXT', 'HIGHLIGHT_REGION', 'SCROLL',
          'INSPECT_DOM', 'EXECUTE_SCRIPT', 'GET_FRAMES', 'FRAME_DIALOG',
          'NETWORK_ROUTE', 'NETWORK_INSPECT', 'COOKIES_STORAGE', 'EMULATE_ENVIRONMENT',
          'AUDIT_ACCESSIBILITY', 'INSPECT_REACT_VITALS', 'PERFORMANCE_PROFILER', 'WEBMCP_TOOLS'
        ]
      });

      startHeartbeat();
    };

    socket.onmessage = async (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'PONG') {
          if (lastPingSentAt > 0) {
            lastLatencyMs = Math.max(1, Date.now() - lastPingSentAt);
          }
          return;
        }
        await handleServerCommand(payload);
      } catch (err) {
        console.error('[OpenGravity] Error processing relay message:', err);
      }
    };

    socket.onclose = () => {
      isConnected = false;
      lastLatencyMs = null;
      stopHeartbeat();
      updateBadge('OFF', '#EF4444');
      broadcastState({ connected: false, serverUrl, latencyMs: null });
      scheduleReconnect();
    };

    socket.onerror = () => {
      try {
        socket.close();
      } catch (_) {}
    };
  } catch (_) {
    scheduleReconnect();
  }
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatInterval = setInterval(() => {
    if (socket && socket.readyState === WebSocket.OPEN) {
      lastPingSentAt = Date.now();
      socket.send(JSON.stringify({ type: 'PING', timestamp: lastPingSentAt }));
    }
  }, 5000);
}

function stopHeartbeat() {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
}

function scheduleReconnect() {
  if (!reconnectTimer) {
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectRelayServer();
    }, 2500);
  }
}

function sendMsg(obj) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(obj));
  }
}

function updateBadge(text, color) {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

function broadcastState(state) {
  chrome.storage.local.set({ opengravity_state: state });
}

async function handleServerCommand(cmd) {
  const { requestId, action, params } = cmd;

  try {
    const result = await dispatchSingleAction(action, params || {});
    sendMsg({
      type: 'RESPONSE',
      requestId,
      success: true,
      data: result
    });
  } catch (err) {
    sendMsg({
      type: 'RESPONSE',
      requestId,
      success: false,
      error: err.message || String(err)
    });
  }
}

function normalizeElementRef(id) {
  if (!id || typeof id !== 'string') return id;
  const trimmed = id.trim();
  const atMatch = trimmed.match(/^@?e(\d+)$/i);
  if (atMatch) return `og_el_${atMatch[1]}`;
  return trimmed;
}

async function dispatchSingleAction(action, rawParams = {}) {
  const params = { ...rawParams };
  if (params.elementId) params.elementId = normalizeElementRef(params.elementId);
  if (params.sourceElementId) params.sourceElementId = normalizeElementRef(params.sourceElementId);
  if (params.targetElementId) params.targetElementId = normalizeElementRef(params.targetElementId);

  switch (action) {
    case 'LIST_TABS':
      return handleListTabs();

    case 'GET_ACTIVE_TAB':
      return handleGetActiveTab();

    case 'SWITCH_TAB':
      return handleSwitchTab(params?.tabId ?? params?.label);

    case 'OPEN_TAB':
      return handleOpenTab(params?.url, params?.active !== false, params?.label);

    case 'CLOSE_TAB':
      return handleCloseTab(params?.tabId ?? params?.label);

    case 'TAB_CONTROL':
      return handleTabControl(params);

    case 'NAVIGATE':
      return handleNavigate(params?.url, params?.tabId);

    case 'RELOAD_PAGE':
      return handleReloadPage(params?.tabId, params?.bypassCache);

    case 'HISTORY_BACK':
      return handleHistory(params?.tabId, -1);

    case 'HISTORY_FORWARD':
      return handleHistory(params?.tabId, 1);

    case 'SCREENSHOT':
      return handleScreenshot(params?.tabId, params);

    case 'EXPORT_PDF':
      return handleExportPdf(params);

    case 'GET_FRAMES':
      return handleGetFrames(params?.tabId);

    case 'FRAME_DIALOG':
      return handleFrameDialog(params);

    case 'NETWORK_ROUTE':
      return handleNetworkRoute(params);

    case 'NETWORK_INSPECT':
      return handleNetworkInspect(params);

    case 'COOKIES_STORAGE':
      return handleCookiesStorage(params);

    case 'EMULATE_ENVIRONMENT':
      return handleEmulateEnvironment(params);

    case 'AUDIT_ACCESSIBILITY':
      return handleAuditAccessibility(params);

    case 'PERFORMANCE_PROFILER':
      return handlePerformanceProfiler(params);

    case 'EXECUTE_SCRIPT':
      return handleExecuteScript(params?.script, params?.tabId);

    case 'BATCH_EXECUTE':
      return handleBatchExecute(params);

    case 'CLICK_ELEMENT':
      if (params?.trusted) {
        return handleCdpClickElement(params);
      }
      return forwardToContentScript(action, params);

    case 'CLICK_COORDINATES':
      if (params?.trusted) {
        return handleCdpClickCoordinates(params);
      }
      return forwardToContentScript(action, params);

    case 'TYPE_TEXT':
      if (params?.trusted) {
        return handleCdpTypeText(params);
      }
      return forwardToContentScript(action, params);

    case 'UPLOAD_FILE':
      if (params?.filePath && !params?.base64Data && !params?.textContent) {
        return handleCdpUploadFile(params);
      }
      return forwardToContentScript(action, params);

    case 'RELOAD':
      chrome.runtime.reload();
      return { status: 'reloading' };

    case 'FIND_ELEMENTS':
    case 'FIND_LOCATOR':
    case 'GET_DOM_TREE':
    case 'ANNOTATE_ELEMENTS':
    case 'CLEAR_ANNOTATIONS':
    case 'ROAM_SCREEN':
    case 'MOVE_MOUSE':
    case 'HOVER_ELEMENT':
    case 'PRESS_KEY':
    case 'SELECT_OPTION':
    case 'SET_CHECKBOX':
    case 'DRAG_AND_DROP':
    case 'AUTOFILL_FORM':
    case 'START_RECORDING':
    case 'STOP_RECORDING':
    case 'GET_RECORDED_WORKFLOW':
    case 'GET_PAGE_TEXT':
    case 'EXTRACT_STRUCTURED_DATA':
    case 'GET_PAGE_DIAGNOSTICS':
    case 'WAIT_FOR_ELEMENT':
    case 'WAIT_FOR_TEXT':
    case 'HIGHLIGHT_REGION':
    case 'SCROLL':
    case 'INSPECT_DOM':
    case 'INSPECT_REACT_VITALS':
    case 'WEBMCP_TOOLS':
      return forwardToContentScript(action, params);

    default:
      throw new Error(`Unknown OpenGravity action: ${action}`);
  }
}

/* --------------------------------------------------------------------------
   Chrome DevTools Protocol (CDP) Persistent & Ephemeral Engine
   -------------------------------------------------------------------------- */

async function ensurePersistentDebugger(tabId) {
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (err) {
    if (!String(err.message || '').includes('Already attached')) {
      throw err;
    }
  }
  persistentCdpTabs.add(tabId);
  await chrome.debugger.sendCommand(target, 'Page.enable', {}).catch(() => {});
  await chrome.debugger.sendCommand(target, 'Network.enable', {}).catch(() => {});
  return (method, commandParams = {}) => chrome.debugger.sendCommand(target, method, commandParams);
}

async function withDebugger(tabId, fn) {
  const target = { tabId };
  let attachedHere = false;
  if (!persistentCdpTabs.has(tabId)) {
    try {
      await chrome.debugger.attach(target, '1.3');
      attachedHere = true;
    } catch (err) {
      if (!String(err.message || '').includes('Already attached')) {
        throw err;
      }
    }
  }

  try {
    return await fn((method, commandParams = {}) =>
      chrome.debugger.sendCommand(target, method, commandParams)
    );
  } finally {
    if (attachedHere && !persistentCdpTabs.has(tabId)) {
      await chrome.debugger.detach(target).catch(() => {});
    }
  }
}

async function handleExportPdf(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const pdf = await withDebugger(tabId, (sendCdp) =>
    sendCdp('Page.printToPDF', {
      printBackground: params.printBackground !== false,
      landscape: Boolean(params.landscape)
    })
  );
  return {
    tabId,
    pdfBase64: pdf.data
  };
}

async function handleNetworkRoute(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const op = String(params.operation || 'mock').toLowerCase();
  const sendCdp = await ensurePersistentDebugger(tabId);

  if (!tabRouteRules.has(tabId)) tabRouteRules.set(tabId, []);

  if (op === 'clear' || op === 'unroute') {
    if (params.pattern) {
      tabRouteRules.set(
        tabId,
        tabRouteRules.get(tabId).filter((r) => r.pattern !== params.pattern)
      );
    } else {
      tabRouteRules.set(tabId, []);
    }
    if (tabRouteRules.get(tabId).length === 0) {
      await sendCdp('Fetch.disable', {}).catch(() => {});
    }
    return { success: true, tabId, activeRoutes: tabRouteRules.get(tabId).length };
  }

  tabRouteRules.get(tabId).push({
    pattern: params.pattern || '*',
    operation: op === 'abort' ? 'abort' : 'mock',
    status: params.status || 200,
    body: typeof params.body === 'string' ? params.body : JSON.stringify(params.body ?? {}),
    headers: params.headers,
    resourceTypes: params.resourceTypes
  });

  await sendCdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  return {
    success: true,
    tabId,
    activeRoutes: tabRouteRules.get(tabId).length,
    addedPattern: params.pattern || '*'
  };
}

function buildHarLog(entries) {
  return {
    log: {
      version: '1.2',
      creator: { name: 'OpenGravity Extension', version: '4.0.0' },
      entries: (entries || []).map((r) => ({
        startedDateTime: new Date(r.startedAt || Date.now()).toISOString(),
        time: r.completedAt && r.startedAt ? r.completedAt - r.startedAt : 0,
        request: {
          method: r.method || 'GET',
          url: r.url || '',
          httpVersion: 'HTTP/1.1',
          headers: Object.entries(r.requestHeaders || {}).map(([name, value]) => ({ name, value: String(value) })),
          queryString: [],
          cookies: [],
          headersSize: -1,
          bodySize: r.postData ? String(r.postData).length : 0
        },
        response: {
          status: r.status || 0,
          statusText: r.statusText || '',
          httpVersion: 'HTTP/1.1',
          headers: Object.entries(r.responseHeaders || {}).map(([name, value]) => ({ name, value: String(value) })),
          cookies: [],
          content: { size: 0, mimeType: r.mimeType || 'application/octet-stream' },
          redirectURL: '',
          headersSize: -1,
          bodySize: -1
        },
        cache: {},
        timings: { send: 0, wait: r.completedAt && r.startedAt ? r.completedAt - r.startedAt : 0, receive: 0 }
      }))
    }
  };
}

async function handleNetworkInspect(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const op = String(params.operation || 'list').toLowerCase();
  const sendCdp = await ensurePersistentDebugger(tabId);

  if (op === 'clear' || op === 'har_start') {
    tabNetworkLogs.set(tabId, []);
    return { success: true, tabId, harRecording: op === 'har_start' };
  }

  if (op === 'har_stop') {
    const logs = tabNetworkLogs.get(tabId) || [];
    const har = buildHarLog(logs);
    return { tabId, entriesCount: har.log.entries.length, har };
  }

  if (op === 'detail' && params.requestId) {
    const logs = tabNetworkLogs.get(tabId) || [];
    const item = logs.find((r) => r.requestId === params.requestId) || null;
    const bodyInfo = await sendCdp('Network.getResponseBody', { requestId: params.requestId }).catch(() => null);
    return { tabId, request: item, responseBody: bodyInfo };
  }

  const logs = tabNetworkLogs.get(tabId) || [];
  const filter = String(params.filter || '').toLowerCase();
  const filtered = logs.filter((r) => !filter || String(r.url || '').toLowerCase().includes(filter));
  return { tabId, count: filtered.length, requests: filtered.slice(-100) };
}

async function handleCookiesStorage(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const tab = await chrome.tabs.get(tabId);
  const target = String(params.target || 'cookies').toLowerCase();
  const op = String(params.operation || 'get').toLowerCase();

  if (target === 'cookies') {
    if (op === 'get') {
      const cookies = await chrome.cookies.getAll({ url: params.domain ? undefined : tab.url, domain: params.domain });
      return { count: cookies.length, cookies };
    }
    if (op === 'set') {
      const list = Array.isArray(params.cookies)
        ? params.cookies
        : [{
            name: params.name,
            value: params.value,
            domain: params.domain,
            path: params.path || '/',
            secure: params.secure,
            httpOnly: params.httpOnly,
            sameSite: params.sameSite
          }];
      let setCount = 0;
      for (const c of list) {
        if (!c?.name) continue;
        const cookieUrl = c.domain
          ? `https://${String(c.domain).replace(/^\./, '')}${c.path || '/'}`
          : tab.url;
        await chrome.cookies.set({
          url: cookieUrl,
          name: c.name,
          value: String(c.value ?? ''),
          domain: c.domain,
          path: c.path || '/',
          secure: c.secure,
          httpOnly: c.httpOnly
        });
        setCount++;
      }
      return { success: true, setCount };
    }
    if (op === 'clear') {
      const existing = await chrome.cookies.getAll({ url: tab.url });
      for (const c of existing) {
        const proto = c.secure ? 'https:' : 'http:';
        await chrome.cookies.remove({ url: `${proto}//${c.domain.replace(/^\./, '')}${c.path}`, name: c.name });
      }
      return { cleared: true, removedCount: existing.length };
    }
  }

  const isSession = target === 'session';
  const execRes = await chrome.scripting.executeScript({
    target: { tabId },
    func: (useSession, operation, key, val) => {
      const store = useSession ? window.sessionStorage : window.localStorage;
      if (operation === 'get') {
        return key ? store.getItem(key) : Object.fromEntries(Object.entries(store));
      }
      if (operation === 'set') {
        store.setItem(key, String(val ?? ''));
        return { set: true, key };
      }
      if (operation === 'clear') {
        store.clear();
        return { cleared: true };
      }
      return null;
    },
    args: [isSession, op, params.key || null, params.value ?? '']
  });
  return { storage: target, data: execRes[0]?.result };
}

async function handleEmulateEnvironment(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const sendCdp = await ensurePersistentDebugger(tabId);
  const applied = [];

  if (params.device && DEVICE_PRESETS[params.device]) {
    const p = DEVICE_PRESETS[params.device];
    await sendCdp('Emulation.setDeviceMetricsOverride', {
      width: p.width,
      height: p.height,
      deviceScaleFactor: p.deviceScaleFactor,
      mobile: p.mobile
    });
    if (p.userAgent) {
      await sendCdp('Emulation.setUserAgentOverride', { userAgent: p.userAgent });
    }
    await sendCdp('Emulation.setTouchEmulationEnabled', { enabled: p.mobile });
    applied.push(`device:${params.device}`);
  } else if (params.width && params.height) {
    await sendCdp('Emulation.setDeviceMetricsOverride', {
      width: Number(params.width),
      height: Number(params.height),
      deviceScaleFactor: Number(params.deviceScaleFactor || 1),
      mobile: Boolean(params.mobile)
    });
    applied.push(`viewport:${params.width}x${params.height}`);
  }

  if (params.userAgent) {
    await sendCdp('Emulation.setUserAgentOverride', { userAgent: String(params.userAgent) });
    applied.push('userAgent');
  }

  if (typeof params.latitude === 'number' && typeof params.longitude === 'number') {
    await sendCdp('Emulation.setGeolocationOverride', {
      latitude: params.latitude,
      longitude: params.longitude,
      accuracy: params.accuracy || 25
    });
    applied.push('geolocation');
  }

  if (typeof params.offline === 'boolean') {
    await sendCdp('Network.emulateNetworkConditions', {
      offline: params.offline,
      latency: params.offline ? 0 : 10,
      downloadThroughput: params.offline ? 0 : -1,
      uploadThroughput: params.offline ? 0 : -1
    });
    applied.push(`offline:${params.offline}`);
  }

  if (params.colorScheme || params.reducedMotion) {
    const features = [];
    if (params.colorScheme) features.push({ name: 'prefers-color-scheme', value: params.colorScheme });
    if (params.reducedMotion) features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
    await sendCdp('Emulation.setEmulatedMedia', { features });
    applied.push('media');
  }

  if (params.timezone) {
    await sendCdp('Emulation.setTimezoneOverride', { timezoneId: String(params.timezone) });
    applied.push(`timezone:${params.timezone}`);
  }

  if (params.extraHeaders && typeof params.extraHeaders === 'object') {
    await sendCdp('Network.setExtraHTTPHeaders', { headers: params.extraHeaders });
    applied.push('extraHeaders');
  }

  return { success: true, tabId, applied };
}

async function handleAuditAccessibility(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  if (params.url) {
    await handleNavigate(params.url, tabId);
  }
  if (!params._axeSource) {
    throw new Error('Missing vendored axe-core bundle from OpenGravity server.');
  }

  const runOptions = {};
  if (Array.isArray(params.tags) && params.tags.length > 0) {
    runOptions.runOnly = { type: 'tag', values: params.tags };
  }
  const contextExpr = params.selector ? `document.querySelector(${JSON.stringify(params.selector)}) || document` : 'document';

  return withDebugger(tabId, async (sendCdp) => {
    const evalRes = await sendCdp('Runtime.evaluate', {
      expression: `(async () => {
        const prevAxe = window.axe;
        try {
          ${params._axeSource}
          const res = await window.axe.run(${contextExpr}, ${JSON.stringify(runOptions)});
          return {
            url: location.href,
            counts: {
              violations: res.violations.length,
              passes: res.passes.length,
              incomplete: res.incomplete.length
            },
            violations: res.violations.map(v => ({
              id: v.id,
              impact: v.impact,
              help: v.help,
              helpUrl: v.helpUrl,
              tags: v.tags,
              nodeCount: v.nodes.length,
              nodes: v.nodes.slice(0, 10).map(n => ({
                target: n.target,
                html: String(n.html || '').slice(0, 220),
                failureSummary: n.failureSummary
              }))
            }))
          };
        } finally {
          window.axe = prevAxe;
        }
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    if (evalRes?.exceptionDetails) {
      throw new Error(evalRes.exceptionDetails.text || 'axe-core evaluation failed');
    }
    return evalRes?.result?.value;
  });
}

async function handlePerformanceProfiler(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const op = String(params.operation || 'cpu_start').toLowerCase();
  const sendCdp = await ensurePersistentDebugger(tabId);

  if (op === 'cpu_start') {
    await sendCdp('Profiler.enable', {});
    await sendCdp('Profiler.start', {});
    return { profiling: 'cpu', started: true, tabId };
  }
  if (op === 'cpu_stop') {
    const { profile } = await sendCdp('Profiler.stop', {});
    await sendCdp('Profiler.disable', {}).catch(() => {});
    return { profiling: 'cpu', stopped: true, tabId, nodesCount: profile?.nodes?.length || 0, profile };
  }
  if (op === 'trace_start') {
    tabTraceBuffers.set(tabId, []);
    const categories = params.categories || 'devtools.timeline,v8.execute,blink.user_timing,latencyInfo,toplevel';
    await sendCdp('Tracing.start', { categories, transferMode: 'ReportEvents' });
    return { profiling: 'trace', started: true, tabId, categories };
  }
  if (op === 'trace_stop') {
    await sendCdp('Tracing.end', {});
    await new Promise((r) => setTimeout(r, 350));
    const events = tabTraceBuffers.get(tabId) || [];
    tabTraceBuffers.delete(tabId);
    return {
      profiling: 'trace',
      stopped: true,
      tabId,
      eventsCount: events.length,
      trace: { traceEvents: events, metadata: { generator: 'OpenGravity v4.0' } }
    };
  }
  throw new Error(`Unsupported PERFORMANCE_PROFILER operation '${op}'`);
}

async function handleTabControl(params = {}) {
  const op = String(params.operation || 'list').toLowerCase();
  if (op === 'new_window') {
    const win = await chrome.windows.create({ url: params.url || 'about:blank', focused: true });
    return { success: true, windowId: win.id, tabs: win.tabs };
  }
  if (op === 'label' && params.label) {
    const tabId = await resolveTargetTabId(params.tabId);
    tabLabels.set(String(params.label), tabId);
    return { success: true, tabId, label: params.label };
  }
  if (op === 'pin') {
    const tabId = await resolveTargetTabId(params.tabId);
    pinnedTabId = tabId;
    return { success: true, pinnedTabId: tabId };
  }
  if (op === 'unpin') {
    pinnedTabId = null;
    return { success: true, pinnedTabId: null };
  }
  if (op === 'keep') {
    const tabId = await resolveTargetTabId(params.tabId ?? params.label);
    const mode = String(params.keepMode || 'live').toLowerCase();
    const sendCdp = await ensurePersistentDebugger(tabId);
    if (mode === 'live') {
      await sendCdp('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
      await sendCdp('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    } else if (mode === 'frozen') {
      await sendCdp('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
      await sendCdp('Page.setWebLifecycleState', { state: 'frozen' }).catch(() => {});
    } else {
      await sendCdp('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
      await sendCdp('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    }
    return { success: true, tabId, keepMode: mode };
  }
  return handleListTabs();
}

async function handleFrameDialog(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const op = String(params.operation || 'list_frames').toLowerCase();

  if (op === 'list_frames') {
    return handleGetFrames(tabId);
  }
  if (op === 'select_frame') {
    if (!params.frame || params.frame === 'main' || params.frame === 0) {
      selectedFrameByTab.delete(tabId);
      return { success: true, tabId, selectedFrameId: 0 };
    }
    if (typeof params.frame === 'number') {
      selectedFrameByTab.set(tabId, params.frame);
      return { success: true, tabId, selectedFrameId: params.frame };
    }
    const frames = (await chrome.webNavigation.getAllFrames({ tabId })) || [];
    const match = frames.find((f) => f.url.includes(String(params.frame)));
    if (!match) throw new Error(`No frame matching '${params.frame}' in tab ${tabId}`);
    selectedFrameByTab.set(tabId, match.frameId);
    return { success: true, tabId, selectedFrameId: match.frameId, url: match.url };
  }
  if (op === 'dialog_status') {
    return tabDialogs.get(tabId) || { open: false };
  }
  if (op === 'dialog_accept' || op === 'dialog_dismiss') {
    const sendCdp = await ensurePersistentDebugger(tabId);
    await sendCdp('Page.handleJavaScriptDialog', {
      accept: op === 'dialog_accept',
      promptText: params.promptText
    });
    tabDialogs.set(tabId, { open: false });
    return { handled: true, accepted: op === 'dialog_accept' };
  }
  if (op === 'auto_dialog') {
    autoAcceptDialogs = Boolean(params.enabled);
    return { autoAcceptDialogs };
  }
  throw new Error(`Unsupported FRAME_DIALOG operation '${op}'`);
}

async function handleCdpClickElement(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  await forwardToContentScript('HOVER_ELEMENT', { ...params, tabId });
  const boundsInfo = await forwardToContentScript('GET_ELEMENT_BOUNDS', { ...params, tabId });
  const { centerX, centerY } = boundsInfo.bounds;
  const button = params.button || 'left';
  const clickCount = params.doubleClick ? 2 : 1;

  await withDebugger(tabId, async (sendCdp) => {
    await sendCdp('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: centerX,
      y: centerY
    });
    for (let c = 1; c <= clickCount; c++) {
      await sendCdp('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: centerX,
        y: centerY,
        button,
        clickCount: c
      });
      await sendCdp('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: centerX,
        y: centerY,
        button,
        clickCount: c
      });
    }
  });

  return {
    elementId: params.elementId,
    trusted: true,
    success: true,
    button,
    coordinates: { x: centerX, y: centerY }
  };
}

async function handleCdpClickCoordinates(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const x = Math.round(params.x ?? 100);
  const y = Math.round(params.y ?? 100);
  const button = params.button || 'left';

  await forwardToContentScript('ROAM_SCREEN', { tabId, x, y, label: 'CDP CLICK' }).catch(() => {});

  await withDebugger(tabId, async (sendCdp) => {
    await sendCdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await sendCdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 });
    await sendCdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
  });

  return {
    trusted: true,
    success: true,
    x,
    y
  };
}

async function handleCdpTypeText(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const boundsInfo = await forwardToContentScript('GET_ELEMENT_BOUNDS', { ...params, tabId });
  const { centerX, centerY } = boundsInfo.bounds;
  const text = String(params.text ?? '');

  await withDebugger(tabId, async (sendCdp) => {
    await sendCdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: centerX, y: centerY, button: 'left', clickCount: 1 });
    await sendCdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: centerX, y: centerY, button: 'left', clickCount: 1 });

    if (params.clearBefore !== false) {
      await forwardToContentScript('TYPE_TEXT', { ...params, tabId, text: '', delayMs: 0, clearBefore: true, submitAfter: false }).catch(() => {});
    }

    await sendCdp('Input.insertText', { text });

    if (params.submitAfter) {
      await sendCdp('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13
      });
      await sendCdp('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13
      });
    }
  });

  return {
    elementId: params.elementId,
    trusted: true,
    success: true,
    textLength: text.length
  };
}

async function handleCdpUploadFile(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const { elementId, filePath } = params;

  await withDebugger(tabId, async (sendCdp) => {
    const doc = await sendCdp('DOM.getDocument', { depth: -1 });
    const selectors = [
      elementId ? `input[type="file"][data-opengravity-id="${elementId}"]` : null,
      elementId ? `[data-opengravity-id="${elementId}"] input[type="file"]` : null,
      'input[type="file"]'
    ].filter(Boolean);

    let fileNodeId = null;
    for (const selector of selectors) {
      const nodeRes = await sendCdp('DOM.querySelector', {
        nodeId: doc.root.nodeId,
        selector
      }).catch(() => null);
      if (nodeRes?.nodeId) {
        fileNodeId = nodeRes.nodeId;
        break;
      }
    }

    if (!fileNodeId) {
      throw new Error('Could not locate an <input type="file"> element on the page via CDP');
    }

    await sendCdp('DOM.setFileInputFiles', {
      nodeId: fileNodeId,
      files: Array.isArray(filePath) ? filePath : [filePath]
    });
  });

  return {
    success: true,
    trusted: true,
    elementId,
    filePath
  };
}

/* --------------------------------------------------------------------------
   Batch Pipeline Execution (BATCH_EXECUTE)
   -------------------------------------------------------------------------- */

async function handleBatchExecute(params = {}) {
  const steps = Array.isArray(params.steps)
    ? params.steps
    : Array.isArray(params.tasks)
    ? params.tasks
    : [];
  const stopOnError = params.stopOnError !== false;
  const results = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || !step.action) continue;

    try {
      const stepParams = { ...(step.params || step) };
      if (params.tabId && !stepParams.tabId) {
        stepParams.tabId = params.tabId;
      }
      if (i < steps.length - 1 && stepParams._fastBatch === undefined) {
        stepParams._fastBatch = true;
      }
      const data = await dispatchSingleAction(step.action.toUpperCase(), stepParams);
      results.push({ stepIndex: i, action: step.action, success: true, data });

      if (step.delayAfterMs && step.delayAfterMs > 0) {
        await new Promise((r) => setTimeout(r, Math.min(10000, step.delayAfterMs)));
      }
    } catch (err) {
      results.push({
        stepIndex: i,
        action: step.action,
        success: false,
        error: err.message || String(err)
      });
      if (stopOnError) {
        return {
          success: false,
          completedSteps: i,
          totalSteps: steps.length,
          results
        };
      }
    }
  }

  return {
    success: true,
    completedSteps: results.filter((r) => r.success).length,
    totalSteps: steps.length,
    results
  };
}

/* --------------------------------------------------------------------------
   Tab & Navigation Implementations
   -------------------------------------------------------------------------- */

async function resolveTargetTabId(tabIdOrLabel) {
  if (typeof tabIdOrLabel === 'string') {
    if (tabLabels.has(tabIdOrLabel)) {
      return tabLabels.get(tabIdOrLabel);
    }
    const parsedNum = Number(tabIdOrLabel.replace(/^t/i, ''));
    if (Number.isFinite(parsedNum) && parsedNum > 0) {
      return parsedNum;
    }
  }
  if (typeof tabIdOrLabel === 'number' && tabIdOrLabel > 0) {
    return tabIdOrLabel;
  }
  if (pinnedTabId !== null) {
    const tab = await chrome.tabs.get(pinnedTabId).catch(() => null);
    if (!tab) {
      throw new Error(`tab_gone: Pinned tab ${pinnedTabId} was closed.`);
    }
    return pinnedTabId;
  }
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (activeTab?.id) return activeTab.id;
  const [fallbackTab] = await chrome.tabs.query({ active: true });
  if (fallbackTab?.id) return fallbackTab.id;
  throw new Error('No active browser tab found');
}

function waitForTabComplete(tabId, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }, timeoutMs);

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
}

async function handleListTabs() {
  const tabs = await chrome.tabs.query({});
  const labelByTab = new Map();
  for (const [lbl, tid] of tabLabels.entries()) {
    labelByTab.set(tid, lbl);
  }
  return tabs.map((t) => ({
    tabId: t.id,
    label: labelByTab.get(t.id),
    pinnedByAgent: t.id === pinnedTabId,
    discarded: Boolean(t.discarded),
    title: t.title,
    url: t.url,
    active: t.active,
    windowId: t.windowId,
    status: t.status
  }));
}

async function handleGetActiveTab() {
  const tabId = await resolveTargetTabId();
  const tab = await chrome.tabs.get(tabId);
  const contentInfo = await forwardToContentScript('INSPECT_DOM', { tabId: tab.id, frameId: 0 }).catch(() => null);
  return {
    tabId: tab.id,
    title: tab.title,
    url: tab.url,
    windowId: tab.windowId,
    domSummary: contentInfo || { note: 'Content script unavailable on restricted URL' }
  };
}

async function handleSwitchTab(tabRef) {
  if (!tabRef) throw new Error('Missing tabId or label parameter for SWITCH_TAB');
  const tabId = await resolveTargetTabId(tabRef);
  const tab = await chrome.tabs.get(tabId);
  if (!tab) throw new Error(`Tab ${tabId} not found`);

  const wasDiscarded = Boolean(tab.discarded);
  await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});

  return {
    success: true,
    tabId,
    revived: wasDiscarded,
    dialogBlocked: Boolean(tabDialogs.get(tabId)?.open),
    title: tab.title,
    url: tab.url
  };
}

async function handleOpenTab(url, active = true, label = undefined) {
  const targetUrl = url || 'https://www.google.com';
  const newTab = await chrome.tabs.create({ url: targetUrl, active });
  if (newTab.id && label) {
    tabLabels.set(String(label), newTab.id);
  }
  if (newTab.id) {
    await waitForTabComplete(newTab.id, 4000);
  }
  const refreshed = newTab.id ? await chrome.tabs.get(newTab.id).catch(() => newTab) : newTab;
  return {
    success: true,
    tabId: refreshed.id,
    label,
    title: refreshed.title || '',
    url: refreshed.url || targetUrl,
    active
  };
}

async function handleCloseTab(tabRef) {
  const targetId = await resolveTargetTabId(tabRef);
  await chrome.tabs.remove(targetId);
  for (const [lbl, tid] of tabLabels.entries()) {
    if (tid === targetId) tabLabels.delete(lbl);
  }
  if (pinnedTabId === targetId) pinnedTabId = null;
  return { success: true, closedTabId: targetId };
}

async function handleNavigate(url, tabId) {
  if (!url) throw new Error('Missing url parameter for NAVIGATE');
  const targetTabId = await resolveTargetTabId(tabId).catch(() => null);

  if (!targetTabId) {
    return handleOpenTab(url, true);
  }

  await chrome.tabs.update(targetTabId, { url });
  await waitForTabComplete(targetTabId, 4500);
  const updatedTab = await chrome.tabs.get(targetTabId).catch(() => ({ id: targetTabId, url }));
  return {
    tabId: updatedTab.id,
    title: updatedTab.title || '',
    url: updatedTab.url || url
  };
}

async function handleReloadPage(tabId, bypassCache = false) {
  const targetTabId = await resolveTargetTabId(tabId);
  await chrome.tabs.reload(targetTabId, { bypassCache });
  await waitForTabComplete(targetTabId, 4000);
  return { success: true, reloadedTabId: targetTabId };
}

async function handleHistory(tabId, delta) {
  const targetTabId = await resolveTargetTabId(tabId);
  await chrome.scripting.executeScript({
    target: { tabId: targetTabId },
    func: (d) => window.history.go(d),
    args: [delta]
  });
  return { success: true, tabId: targetTabId, historyDelta: delta };
}

async function handleScreenshot(tabId, params = {}) {
  const targetTabId = await resolveTargetTabId(tabId);
  const annotate = Boolean(params?.annotate);
  let annotatedElements = null;

  if (annotate) {
    const res = await forwardToContentScript('ANNOTATE_ELEMENTS', { tabId: targetTabId, frameId: 0 }).catch(() => null);
    annotatedElements = res?.elements || null;
    await new Promise((r) => setTimeout(r, 80));
  }

  let dataUrl;

  if (params?.fullPage || params?.elementId) {
    let clip = undefined;
    if (params.elementId) {
      const b = await forwardToContentScript('GET_ELEMENT_BOUNDS', { tabId: targetTabId, elementId: params.elementId });
      clip = {
        x: Math.max(0, b.bounds.x),
        y: Math.max(0, b.bounds.y),
        width: Math.max(1, b.bounds.width),
        height: Math.max(1, b.bounds.height),
        scale: 1
      };
    }

    const cdpShot = await withDebugger(targetTabId, async (sendCdp) => {
      return sendCdp('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: Boolean(params.fullPage),
        clip
      });
    });
    dataUrl = `data:image/png;base64,${cdpShot.data}`;
  } else {
    const tab = await chrome.tabs.get(targetTabId);
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  }

  if (annotate && !params?.keepAnnotations) {
    await forwardToContentScript('CLEAR_ANNOTATIONS', { tabId: targetTabId, frameId: 0 }).catch(() => {});
  }

  return {
    tabId: targetTabId,
    dataUrl,
    annotated: annotate,
    fullPage: Boolean(params?.fullPage),
    elements: annotatedElements,
    capturedAt: Date.now()
  };
}

async function handleGetFrames(tabId) {
  const targetTabId = await resolveTargetTabId(tabId);
  const frames = await chrome.webNavigation.getAllFrames({ tabId: targetTabId });
  return { tabId: targetTabId, selectedFrameId: selectedFrameByTab.get(targetTabId) || 0, frames: frames || [] };
}

async function handleExecuteScript(code, tabId) {
  const targetTabId = await resolveTargetTabId(tabId);
  const tab = await chrome.tabs.get(targetTabId);
  const url = (tab.url || '').toLowerCase();

  if (url.startsWith('chrome://') || url.startsWith('edge://') || RESTRICTED_HOSTS.some((h) => url.includes(h))) {
    throw new Error(`EXECUTE_SCRIPT is blocked on restricted security origin: ${tab.url}`);
  }

  const selectedFrame = selectedFrameByTab.get(targetTabId) || 0;
  const results = await chrome.scripting.executeScript({
    target: { tabId: targetTabId, frameIds: [selectedFrame] },
    func: (scriptStr) => {
      try {
        const fn = new Function(scriptStr);
        return { __og_ok: true, value: fn() };
      } catch (e) {
        return { __og_ok: false, error: e.message || String(e) };
      }
    },
    args: [code]
  });
  const res = results[0]?.result;
  if (res && !res.__og_ok && String(res.error || '').includes('Content Security Policy')) {
    return await withDebugger(targetTabId, async (sendCdp) => {
      const evalRes = await sendCdp('Runtime.evaluate', {
        expression: `(async () => { ${code} })()`,
        returnByValue: true,
        awaitPromise: true
      });
      if (evalRes?.exceptionDetails) {
        return { error: evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text };
      }
      return evalRes?.result?.value;
    });
  }
  return res?.__og_ok ? res.value : { error: res?.error || 'Script execution failed' };
}

/* --------------------------------------------------------------------------
   Content Script Injection & Multi-Frame Forwarding
   -------------------------------------------------------------------------- */

async function ensureContentScriptInjected(tabId) {
  try {
    await chrome.scripting.insertCSS({
      target: { tabId, allFrames: true },
      files: ['content/content.css']
    }).catch(() => {});
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content/content.js']
    });
  } catch (_) {}
}

function parseFrameIdFromElementId(elementId) {
  if (!elementId || typeof elementId !== 'string') return null;
  const match = elementId.match(/^og_f(\d+)_el_\d+$/);
  return match ? Number(match[1]) : null;
}

async function forwardToContentScript(action, params = {}) {
  const tabId = await resolveTargetTabId(params?.tabId);
  let frameId = params?.frameId ?? null;

  if (frameId === null) {
    const candidateElId = params?.elementId || params?.sourceElementId;
    const parsedFrame = parseFrameIdFromElementId(candidateElId);
    if (parsedFrame !== null) {
      frameId = parsedFrame;
    } else if (candidateElId) {
      const mappedFrame = frameElementMap.get(`${tabId}:${candidateElId}`);
      if (mappedFrame !== undefined) {
        frameId = mappedFrame;
      }
    }
    if (frameId === null && selectedFrameByTab.has(tabId)) {
      frameId = selectedFrameByTab.get(tabId);
    }
  }

  const sendMsgToTab = (options, customParams = params) => {
    return new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(tabId, { action, params: customParams }, options, (response) => {
        if (chrome.runtime.lastError) {
          return reject(chrome.runtime.lastError);
        }
        if (!response) {
          return reject(new Error('No response from content script'));
        }
        if (!response.success && response.error) {
          return reject(new Error(response.error));
        }
        resolve(response.data);
      });
    });
  };

  if (action === 'FIND_ELEMENTS' && frameId === null) {
    try {
      const frames = await chrome.webNavigation.getAllFrames({ tabId }).catch(() => []);
      const allElements = [];

      for (const frame of frames || []) {
        try {
          const frameParams = { ...params, _frameId: frame.frameId };
          const resp = await sendMsgToTab({ frameId: frame.frameId }, frameParams).catch(async () => {
            await ensureContentScriptInjected(tabId);
            return sendMsgToTab({ frameId: frame.frameId }, frameParams);
          });

          if (resp?.elements) {
            for (const el of resp.elements) {
              frameElementMap.set(`${tabId}:${el.elementId}`, frame.frameId);
              allElements.push({
                ...el,
                frameId: frame.frameId
              });
            }
          }
        } catch (_) {}
      }

      if (allElements.length > 0) {
        return { count: allElements.length, elements: allElements };
      }
    } catch (_) {}
  }

  const targetFrameId = frameId ?? 0;
  const msgOptions = { frameId: targetFrameId };
  const payloadParams = { ...params, _frameId: targetFrameId };

  try {
    return await sendMsgToTab(msgOptions, payloadParams);
  } catch (err) {
    if (err.message && err.message.includes('Could not establish connection')) {
      await ensureContentScriptInjected(tabId);
      await new Promise((r) => setTimeout(r, 200));
      return await sendMsgToTab(msgOptions, payloadParams);
    }
    throw err;
  }
}

/* --------------------------------------------------------------------------
   Popup & Runtime Listeners
   -------------------------------------------------------------------------- */

initKeepAliveAlarm();
wireDebuggerEvents();
chrome.runtime.onInstalled?.addListener(connectRelayServer);
chrome.runtime.onStartup.addListener(connectRelayServer);
connectRelayServer();

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'GET_STATUS') {
    sendResponse({
      connected: isConnected,
      serverUrl,
      latencyMs: lastLatencyMs
    });
  } else if (request.action === 'RECONNECT') {
    if (socket) {
      try {
        socket.close();
      } catch (_) {}
      socket = null;
    }
    connectRelayServer();
    sendResponse({ status: 'reconnecting' });
  }
  return true;
});
