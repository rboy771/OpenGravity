document.addEventListener('DOMContentLoaded', () => {
  const badge = document.getElementById('statusBadge');
  const statusLabel = document.getElementById('statusLabel');
  const statusText = document.getElementById('statusText');
  const serverUrl = document.getElementById('serverUrl');
  const latencyValue = document.getElementById('latencyValue');
  const activeTabIdEl = document.getElementById('activeTabId');
  const activeTabTitle = document.getElementById('activeTabTitle');
  const activeTabUrl = document.getElementById('activeTabUrl');

  const reconnectBtn = document.getElementById('reconnectBtn');
  const toggleSomBtn = document.getElementById('toggleSomBtn');
  const recordWorkflowBtn = document.getElementById('recordWorkflowBtn');
  const copyWorkflowBtn = document.getElementById('copyWorkflowBtn');
  const testRoamBtn = document.getElementById('testRoamBtn');
  const openDashboardBtn = document.getElementById('openDashboardBtn');
  const copyPromptBtn = document.getElementById('copyPromptBtn');

  let somActive = false;
  let recordingActive = false;

  function updateUI() {
    chrome.runtime.sendMessage({ action: 'GET_STATUS' }, (response) => {
      if (chrome.runtime.lastError || !response) {
        statusLabel.textContent = 'OFFLINE';
        badge.className = 'status-pill disconnected';
        statusText.textContent = 'Service worker inactive. Click Reconnect Relay to initialize.';
        latencyValue.textContent = '--';
        return;
      }

      if (response.connected) {
        statusLabel.textContent = 'ONLINE';
        badge.className = 'status-pill connected';
        statusText.textContent = 'WebSocket relay connected. Browser is ready for MCP, CDP, and HTTP commands.';
        latencyValue.textContent = response.latencyMs ? `${response.latencyMs} ms` : '< 5 ms';
      } else {
        statusLabel.textContent = 'DISCONNECTED';
        badge.className = 'status-pill disconnected';
        statusText.textContent = 'Relay server unreachable at ws://127.0.0.1:9223. Start server with npm start.';
        latencyValue.textContent = '--';
      }

      if (response.serverUrl) {
        serverUrl.textContent = response.serverUrl.replace(/^ws:\/\//, '');
      }
    });

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs && tabs[0]) {
        activeTabIdEl.textContent = String(tabs[0].id ?? '--');
        activeTabTitle.textContent = tabs[0].title || 'Untitled Tab';
        activeTabUrl.textContent = tabs[0].url || '--';

        if (tabs[0].id) {
          chrome.tabs.sendMessage(tabs[0].id, { action: 'GET_RECORDED_WORKFLOW', params: {} }, (res) => {
            if (!chrome.runtime.lastError && res && res.success && res.data) {
              recordingActive = Boolean(res.data.recording);
              recordWorkflowBtn.textContent = recordingActive
                ? `Stop Recording (${res.data.stepCount})`
                : 'Record Workflow';
            }
          });
        }
      }
    });
  }

  reconnectBtn.addEventListener('click', () => {
    statusLabel.textContent = 'CONNECTING';
    badge.className = 'status-pill';
    statusText.textContent = 'Re-establishing WebSocket handshake...';
    chrome.runtime.sendMessage({ action: 'RECONNECT' }, () => {
      setTimeout(updateUI, 800);
    });
  });

  toggleSomBtn.addEventListener('click', () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs || !tabs[0]?.id) return;
      const tabId = tabs[0].id;
      somActive = !somActive;
      const action = somActive ? 'ANNOTATE_ELEMENTS' : 'CLEAR_ANNOTATIONS';
      chrome.tabs.sendMessage(tabId, { action, params: {} }, () => {
        toggleSomBtn.textContent = somActive ? 'Hide Element IDs' : 'Toggle Element IDs';
      });
    });
  });

  recordWorkflowBtn.addEventListener('click', () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs || !tabs[0]?.id) return;
      const tabId = tabs[0].id;
      recordingActive = !recordingActive;
      const action = recordingActive ? 'START_RECORDING' : 'STOP_RECORDING';
      chrome.tabs.sendMessage(tabId, { action, params: {} }, (res) => {
        if (!chrome.runtime.lastError && res?.data) {
          recordWorkflowBtn.textContent = recordingActive
            ? 'Stop Recording (0)'
            : `Record Workflow (${res.data.stepCount || 0} saved)`;
        }
      });
    });
  });

  copyWorkflowBtn.addEventListener('click', () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs || !tabs[0]?.id) return;
      const tabId = tabs[0].id;
      chrome.tabs.sendMessage(tabId, { action: 'GET_RECORDED_WORKFLOW', params: {} }, async (res) => {
        if (!chrome.runtime.lastError && res?.data) {
          const batchPayload = {
            action: 'BATCH_EXECUTE',
            params: {
              stopOnError: true,
              steps: res.data.steps || []
            }
          };
          await navigator.clipboard.writeText(JSON.stringify(batchPayload, null, 2));
          copyWorkflowBtn.textContent = `Copied (${(res.data.steps || []).length} steps)`;
          setTimeout(() => {
            copyWorkflowBtn.textContent = 'Copy Macro JSON';
          }, 1800);
        }
      });
    });
  });

  testRoamBtn.addEventListener('click', () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs || !tabs[0]?.id) return;
      const tabId = tabs[0].id;
      testRoamBtn.textContent = 'Sweeping...';

      let step = 0;
      const interval = setInterval(() => {
        step++;
        const x = 160 + Math.sin(step * 0.7) * 140 + step * 25;
        const y = 200 + Math.cos(step * 0.7) * 90;
        chrome.tabs.sendMessage(tabId, {
          action: 'ROAM_SCREEN',
          params: { x: Math.round(x), y: Math.round(y), label: 'TEST' }
        });

        if (step >= 8) {
          clearInterval(interval);
          testRoamBtn.textContent = 'Test Cursor';
        }
      }, 140);
    });
  });

  openDashboardBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'http://localhost:9224/' });
  });

  copyPromptBtn.addEventListener('click', async () => {
    try {
      const res = await fetch('http://localhost:9224/api/agent-guide');
      const text = await res.text();
      await navigator.clipboard.writeText(text);
    } catch (_) {
      const fallback = `OpenGravity Browser Relay v3.0 is active at http://127.0.0.1:9224/api/command (WS: ws://127.0.0.1:9223). Dispatch JSON POST requests with {"action": "<ACTION>", "params": {...}} or use the opengravity MCP tools.`;
      await navigator.clipboard.writeText(fallback);
    }
    copyPromptBtn.textContent = 'Copied Guide';
    setTimeout(() => {
      copyPromptBtn.textContent = 'Copy Agent Guide';
    }, 1800);
  });

  updateUI();
  setInterval(updateUI, 2000);
});
