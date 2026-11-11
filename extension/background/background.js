/**
 * OpenGravity Background Service Worker v3.0.0
 * - Chrome DevTools Protocol (CDP / chrome.debugger) Hybrid Engine
 * - Hardware-trusted mouse/keyboard dispatch, local file uploads & full-page screenshots
 * - Multi-step Batch Command Pipeline (BATCH_EXECUTE)
 * - Stateless multi-frame element routing & MV3 keepalive alarms
 */

const DEFAULT_SERVER_URL = 'ws://127.0.0.1:9223';
const RESTRICTED_HOSTS = ['1password.com', 'bitwarden.com', 'lastpass.com', 'dashlane.com'];
let serverUrl = DEFAULT_SERVER_URL;
let socket = null;
let isConnected = false;
let reconnectTimer = null;
let heartbeatInterval = null;
let lastPingSentAt = 0;
let lastLatencyMs = null;
const frameElementMap = new Map();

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
        extensionVersion: '3.0.0',
        userAgent: navigator.userAgent,
        timestamp: Date.now(),
        capabilities: [
          'LIST_TABS', 'GET_ACTIVE_TAB', 'SWITCH_TAB', 'OPEN_TAB', 'CLOSE_TAB',
          'NAVIGATE', 'RELOAD_PAGE', 'HISTORY_BACK', 'HISTORY_FORWARD', 'SCREENSHOT',
          'FIND_ELEMENTS', 'GET_DOM_TREE', 'ANNOTATE_ELEMENTS', 'CLEAR_ANNOTATIONS',
          'ROAM_SCREEN', 'MOVE_MOUSE', 'HOVER_ELEMENT', 'CLICK_ELEMENT',
          'CLICK_COORDINATES', 'TYPE_TEXT', 'PRESS_KEY', 'SELECT_OPTION',
          'SET_CHECKBOX', 'UPLOAD_FILE', 'DRAG_AND_DROP', 'AUTOFILL_FORM',
          'BATCH_EXECUTE', 'START_RECORDING', 'STOP_RECORDING', 'GET_RECORDED_WORKFLOW',
          'GET_PAGE_TEXT', 'EXTRACT_STRUCTURED_DATA', 'GET_PAGE_DIAGNOSTICS',
          'WAIT_FOR_ELEMENT', 'WAIT_FOR_TEXT', 'HIGHLIGHT_REGION', 'SCROLL',
          'INSPECT_DOM', 'EXECUTE_SCRIPT', 'GET_FRAMES'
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

async function dispatchSingleAction(action, params = {}) {
  switch (action) {
    case 'LIST_TABS':
      return handleListTabs();

    case 'GET_ACTIVE_TAB':
      return handleGetActiveTab();

    case 'SWITCH_TAB':
      return handleSwitchTab(params?.tabId);

    case 'OPEN_TAB':
      return handleOpenTab(params?.url, params?.active !== false);

    case 'CLOSE_TAB':
      return handleCloseTab(params?.tabId);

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

    case 'GET_FRAMES':
      return handleGetFrames(params?.tabId);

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
      return forwardToContentScript(action, params);

    default:
      throw new Error(`Unknown OpenGravity action: ${action}`);
  }
}

/* --------------------------------------------------------------------------
   Chrome DevTools Protocol (CDP) Hybrid Engine
   -------------------------------------------------------------------------- */

async function withDebugger(tabId, fn) {
  const target = { tabId };
  let attachedHere = false;
  try {
    await chrome.debugger.attach(target, '1.3');
    attachedHere = true;
  } catch (err) {
    if (!String(err.message || '').includes('Already attached')) {
      throw err;
    }
  }

  try {
    return await fn((method, commandParams = {}) =>
      chrome.debugger.sendCommand(target, method, commandParams)
    );
  } finally {
    if (attachedHere) {
      await chrome.debugger.detach(target).catch(() => {});
    }
  }
}

async function handleCdpClickElement(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  await forwardToContentScript('HOVER_ELEMENT', { ...params, tabId });
  const boundsInfo = await forwardToContentScript('GET_ELEMENT_BOUNDS', { ...params, tabId });
  const { centerX, centerY } = boundsInfo.bounds;

  await withDebugger(tabId, async (sendCdp) => {
    await sendCdp('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: centerX,
      y: centerY
    });
    await sendCdp('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: centerX,
      y: centerY,
      button: 'left',
      clickCount: 1
    });
    await sendCdp('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: centerX,
      y: centerY,
      button: 'left',
      clickCount: 1
    });
  });

  return {
    elementId: params.elementId,
    trusted: true,
    success: true,
    coordinates: { x: centerX, y: centerY }
  };
}

async function handleCdpClickCoordinates(params = {}) {
  const tabId = await resolveTargetTabId(params.tabId);
  const x = Math.round(params.x ?? 100);
  const y = Math.round(params.y ?? 100);

  await forwardToContentScript('ROAM_SCREEN', { tabId, x, y, label: 'CDP CLICK' }).catch(() => {});

  await withDebugger(tabId, async (sendCdp) => {
    await sendCdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await sendCdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await sendCdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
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

async function resolveTargetTabId(tabId) {
  if (tabId) return tabId;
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
  return tabs.map((t) => ({
    tabId: t.id,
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

async function handleSwitchTab(tabId) {
  if (!tabId) throw new Error('Missing tabId parameter for SWITCH_TAB');
  const tab = await chrome.tabs.get(tabId);
  if (!tab) throw new Error(`Tab ${tabId} not found`);

  await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});

  return {
    success: true,
    tabId,
    title: tab.title,
    url: tab.url
  };
}

async function handleOpenTab(url, active = true) {
  const targetUrl = url || 'https://www.google.com';
  const newTab = await chrome.tabs.create({ url: targetUrl, active });
  if (newTab.id) {
    await waitForTabComplete(newTab.id, 4000);
  }
  const refreshed = newTab.id ? await chrome.tabs.get(newTab.id).catch(() => newTab) : newTab;
  return {
    success: true,
    tabId: refreshed.id,
    title: refreshed.title || '',
    url: refreshed.url || targetUrl,
    active
  };
}

async function handleCloseTab(tabId) {
  const targetId = await resolveTargetTabId(tabId);
  await chrome.tabs.remove(targetId);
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
  return { tabId: targetTabId, frames: frames || [] };
}

async function handleExecuteScript(code, tabId) {
  const targetTabId = await resolveTargetTabId(tabId);
  const tab = await chrome.tabs.get(targetTabId);
  const url = (tab.url || '').toLowerCase();

  if (url.startsWith('chrome://') || url.startsWith('edge://') || RESTRICTED_HOSTS.some((h) => url.includes(h))) {
    throw new Error(`EXECUTE_SCRIPT is blocked on restricted security origin: ${tab.url}`);
  }

  const results = await chrome.scripting.executeScript({
    target: { tabId: targetTabId },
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
        expression: `(() => { ${code} })()`,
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
   Content Script Injection & Stateless Multi-Frame Forwarding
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
