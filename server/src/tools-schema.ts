/**
 * OpenGravity Tool Schemas & Scoped MCP Profiles v4.0.0
 * 50 Canonical Definitions (34 backwards-compatible v3 tools + 16 merged v4 tools)
 * used across MCP, HTTP OpenAPI, CLI, and Agent Guides.
 */

export type ToolProfile = 'core' | 'tabs' | 'network' | 'state' | 'debug' | 'react' | 'flow';

export interface ToolDefinition {
  name: string;
  action: string;
  description: string;
  category: 'tabs' | 'navigation' | 'vision' | 'interaction' | 'network' | 'state' | 'debug' | 'utility';
  profile: ToolProfile;
  inputSchema: {
    type: string;
    properties: Record<string, any>;
    required?: string[];
  };
  example: Record<string, any>;
}

export const MCP_PROFILES: Record<string, string> = {
  core: 'Navigation, semantic snapshots (@eN & og_el_N), locators, fast HTTP markdown reader, interactions, screenshots, batch execution',
  tabs: 'Multi-window tabs, labels, tab pinning (--pin-tab), background live/frozen throttling, iframes & dialogs',
  network: 'CDP request interception/mocking, resource blocking, live request/response inspection, HAR 1.2 export',
  state: 'Cookies (--curl import), localStorage/sessionStorage, AES-256-GCM Auth Vault, encrypted session snapshots, device/geo/media emulation',
  debug: 'Snapshot & PNG pixel visual diffing, PDF export, embedded axe-core WCAG audits, Chrome trace & V8 CPU profiling, diagnostics',
  react: 'React 16-19 Fiber component tree, props/hooks inspection, Suspense classifier, Core Web Vitals (LCP/CLS/INP), Next.js pushstate',
  flow: 'HTTP-promoted saved flows (HTTP -> in-page -> UI replay with drift detection), human workflow recorder, WebMCP page tools',
  all: 'Full 50-tool OpenGravity v4.0 surface'
};

export const OPENGRAVITY_TOOLS: ToolDefinition[] = [
  /* ========================================================================
     1. TABS, WINDOWS, FRAMES & DIALOGS
     ======================================================================== */
  {
    name: 'browser_list_tabs',
    action: 'LIST_TABS',
    category: 'tabs',
    profile: 'core',
    description: 'Lists open browser tabs across windows with tabId, optional label, pinned state, title, URL, and active status.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Optional browser session ID.' },
        backend: { type: 'string', enum: ['auto', 'extension', 'standalone'], description: 'Execution backend override.' }
      }
    },
    example: {}
  },
  {
    name: 'browser_get_active_tab',
    action: 'GET_ACTIVE_TAB',
    category: 'tabs',
    profile: 'core',
    description: 'Retrieves metadata and an initial DOM summary of the currently focused browser tab.',
    inputSchema: {
      type: 'object',
      properties: {
        backend: { type: 'string', enum: ['auto', 'extension', 'standalone'] }
      }
    },
    example: {}
  },
  {
    name: 'browser_switch_tab',
    action: 'SWITCH_TAB',
    category: 'tabs',
    profile: 'tabs',
    description: 'Switches browser focus to a specific tab by numeric tabId or assigned string label.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: ['number', 'string'], description: 'Numeric tab ID or assigned tab label.' },
        label: { type: 'string', description: 'Alternative assigned tab label (e.g. "docs", "app").' }
      }
    },
    example: { tabId: 101 }
  },
  {
    name: 'browser_open_tab',
    action: 'OPEN_TAB',
    category: 'tabs',
    profile: 'core',
    description: 'Opens a new browser tab with optional memorable label and waits for initial load.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to open in the new tab.' },
        active: { type: 'boolean', description: 'Focus the new tab immediately (default: true).' },
        label: { type: 'string', description: 'Optional memorable label (e.g. "docs", "staging") usable in place of tabId.' }
      },
      required: ['url']
    },
    example: { url: 'https://example.com', active: true, label: 'app' }
  },
  {
    name: 'browser_close_tab',
    action: 'CLOSE_TAB',
    category: 'tabs',
    profile: 'tabs',
    description: 'Closes a browser tab by its tabId or label, or closes the active tab if omitted.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: ['number', 'string'], description: 'Optional tab ID or label to close.' }
      }
    },
    example: { tabId: 101 }
  },
  {
    name: 'browser_tab_control',
    action: 'TAB_CONTROL',
    category: 'tabs',
    profile: 'tabs',
    description: 'Manages tab labels, strict session tab pinning (--pin-tab), background throttling (live, throttled, frozen), and new windows.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['list', 'label', 'pin', 'unpin', 'keep', 'new_window'],
          description: 'Tab management operation.'
        },
        tabId: { type: ['number', 'string'], description: 'Target tab ID or existing label.' },
        label: { type: 'string', description: 'Label name to assign when operation="label".' },
        keepMode: {
          type: 'string',
          enum: ['live', 'throttled', 'frozen'],
          description: 'Background execution mode when operation="keep" ("live" prevents background timer throttling).'
        },
        url: { type: 'string', description: 'Optional initial URL when operation="new_window".' }
      },
      required: ['operation']
    },
    example: { operation: 'keep', keepMode: 'live' }
  },
  {
    name: 'browser_frame_dialog',
    action: 'FRAME_DIALOG',
    category: 'tabs',
    profile: 'tabs',
    description: 'Switches active iframe context for scoped snapshots/scripts and handles JavaScript alert, confirm, and prompt dialogs.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['list_frames', 'select_frame', 'dialog_status', 'dialog_accept', 'dialog_dismiss', 'auto_dialog'],
          description: 'Frame or dialog operation.'
        },
        frame: {
          type: ['string', 'number'],
          description: 'Frame ID, URL substring, or "main" to return to top-level document when operation="select_frame".'
        },
        promptText: { type: 'string', description: 'Optional prompt input text when operation="dialog_accept".' },
        enabled: { type: 'boolean', description: 'Enable or disable automatic alert/beforeunload acceptance when operation="auto_dialog".' },
        tabId: { type: 'number' }
      },
      required: ['operation']
    },
    example: { operation: 'list_frames' }
  },

  /* ========================================================================
     2. NAVIGATION & ZERO-BROWSER MARKDOWN READER
     ======================================================================== */
  {
    name: 'browser_navigate',
    action: 'NAVIGATE',
    category: 'navigation',
    profile: 'core',
    description: 'Navigates the active tab (or specified tabId) to a URL and waits for page load.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full URL to navigate to.' },
        tabId: { type: 'number', description: 'Optional target tab ID.' }
      },
      required: ['url']
    },
    example: { url: 'https://example.com' }
  },
  {
    name: 'browser_reload_page',
    action: 'RELOAD_PAGE',
    category: 'navigation',
    profile: 'tabs',
    description: 'Reloads the active tab or specified tabId.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        bypassCache: { type: 'boolean', description: 'Bypass browser cache on reload.' }
      }
    },
    example: { bypassCache: false }
  },
  {
    name: 'browser_history_back',
    action: 'HISTORY_BACK',
    category: 'navigation',
    profile: 'tabs',
    description: 'Navigates backward in browser history for the active tab.',
    inputSchema: {
      type: 'object',
      properties: { tabId: { type: 'number' } }
    },
    example: {}
  },
  {
    name: 'browser_history_forward',
    action: 'HISTORY_FORWARD',
    category: 'navigation',
    profile: 'tabs',
    description: 'Navigates forward in browser history for the active tab.',
    inputSchema: {
      type: 'object',
      properties: { tabId: { type: 'number' } }
    },
    example: {}
  },
  {
    name: 'browser_read_url',
    action: 'READ_URL_MARKDOWN',
    category: 'navigation',
    profile: 'core',
    description: 'Fetches documentation or articles directly over HTTP without launching a browser, checking llms.txt and Accept: text/markdown before clean HTML-to-Markdown conversion.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Target URL to read.' },
        llms: { type: 'string', enum: ['index', 'full'], description: 'Probe /llms.txt ("index") or /llms-full.txt ("full") on the origin first.' },
        outline: { type: 'boolean', description: 'Return Markdown headings outline only.' },
        filter: { type: 'string', description: 'Return only sections matching this keyword.' },
        timeoutMs: { type: 'number', description: 'HTTP timeout in ms (default: 12000).' }
      },
      required: ['url']
    },
    example: { url: 'https://example.com', outline: false }
  },

  /* ========================================================================
     3. VISION, SEMANTIC SNAPSHOTS, DIFFING & PDF
     ======================================================================== */
  {
    name: 'browser_take_screenshot',
    action: 'SCREENSHOT',
    category: 'vision',
    profile: 'core',
    description: 'Captures a PNG screenshot. Supports Set-of-Marks (annotate=true), CDP full-page (fullPage=true), element crop (elementId), disk save (savePath), and token-saving unchanged frame skipping (ifChanged=true).',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number' },
        annotate: { type: 'boolean', description: 'Overlay numbered Set-of-Marks badges on interactive elements.' },
        fullPage: { type: 'boolean', description: 'Capture full scrollable document height via CDP.' },
        elementId: { type: 'string', description: 'Crop strictly to a specific @eN or og_el_N element.' },
        ifChanged: { type: 'boolean', description: 'Skip returning image data if pixel difference since last capture is within threshold.' },
        threshold: { type: 'number', description: 'Pixel change ratio threshold (0 to 1, default: 0.01) when ifChanged=true.' },
        savePath: { type: 'string', description: 'Optional file path on disk to save the PNG.' }
      }
    },
    example: { annotate: true, ifChanged: false }
  },
  {
    name: 'browser_export_pdf',
    action: 'EXPORT_PDF',
    category: 'vision',
    profile: 'debug',
    description: 'Exports the current page to PDF via CDP Page.printToPDF and optionally writes it to outputPath.',
    inputSchema: {
      type: 'object',
      properties: {
        outputPath: { type: 'string', description: 'Destination PDF path on disk.' },
        landscape: { type: 'boolean', description: 'Render in landscape orientation (default: false).' },
        printBackground: { type: 'boolean', description: 'Include CSS backgrounds (default: true).' },
        tabId: { type: 'number' }
      }
    },
    example: { outputPath: './page.pdf', printBackground: true }
  },
  {
    name: 'browser_diff',
    action: 'DIFF_STATE',
    category: 'vision',
    profile: 'debug',
    description: 'Compares page states structurally (unified snapshot line diff), visually (red-highlighted PNG pixel diff), or across two URLs (staging vs prod).',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['snapshot', 'screenshot', 'url'],
          description: 'Comparison mode: "snapshot" (accessibility tree diff), "screenshot" (PNG pixel diff), or "url" (compare url1 vs url2).'
        },
        baselinePath: { type: 'string', description: 'Optional saved snapshot (.txt) or baseline image (.png) path. Defaults to previous capture on tab.' },
        outputPath: { type: 'string', description: 'Optional output PNG path for visual diff image.' },
        threshold: { type: 'number', description: 'Color distance tolerance (0 to 1, default: 0.1) for pixel diff.' },
        selector: { type: 'string', description: 'Optional CSS selector scope for snapshot diff.' },
        url1: { type: 'string', description: 'First URL when mode="url".' },
        url2: { type: 'string', description: 'Second URL when mode="url".' },
        visual: { type: 'boolean', description: 'Also run pixel screenshot comparison when mode="url".' },
        tabId: { type: 'number' }
      },
      required: ['mode']
    },
    example: { mode: 'snapshot' }
  },
  {
    name: 'browser_find_elements',
    action: 'FIND_ELEMENTS',
    category: 'vision',
    profile: 'core',
    description: 'Scans DOM, open Shadow DOM, and iframes for interactive controls, assigning dual @eN and og_el_N identifiers plus self-healing fingerprints.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional case-insensitive filter matching text, label, placeholder, name, role, or tag.' },
        annotate: { type: 'boolean', description: 'Render Set-of-Marks numbered badges on the page.' },
        viewportOnly: { type: 'boolean', description: 'Only return elements intersecting the visible viewport.' }
      }
    },
    example: { query: 'submit', annotate: false }
  },
  {
    name: 'browser_find_locator',
    action: 'FIND_LOCATOR',
    category: 'vision',
    profile: 'core',
    description: 'Locates an element semantically by ARIA role, text, label, placeholder, testid, alt, title, or CSS without needing a prior snapshot, and optionally acts on it immediately.',
    inputSchema: {
      type: 'object',
      properties: {
        by: {
          type: 'string',
          enum: ['role', 'text', 'label', 'placeholder', 'testid', 'alt', 'title', 'css'],
          description: 'Semantic locator strategy.'
        },
        value: { type: 'string', description: 'Role name (e.g. "button"), visible text, label, placeholder, testid, or CSS selector.' },
        name: { type: 'string', description: 'Accessible name filter when by="role" (e.g. "Submit").' },
        exact: { type: 'boolean', description: 'Require exact case-sensitive match.' },
        nth: { type: 'number', description: 'Zero-based match index (use -1 for last match).' },
        subAction: {
          type: 'string',
          enum: ['none', 'click', 'fill', 'type', 'hover', 'check', 'uncheck', 'text'],
          description: 'Optional immediate interaction to run on the matched element.'
        },
        fillText: { type: 'string', description: 'Text to enter when subAction="fill" or "type".' },
        tabId: { type: 'number' }
      },
      required: ['by', 'value']
    },
    example: { by: 'role', value: 'button', name: 'Submit', subAction: 'click' }
  },
  {
    name: 'browser_get_dom_tree',
    action: 'GET_DOM_TREE',
    category: 'vision',
    profile: 'core',
    description: 'Returns a compact semantic DOM & accessibility tree with @eN and og_el_N refs. Supports interactiveOnly (-i), selector scoping (-s), compact mode (-c), and incremental structural deltas (delta=true).',
    inputSchema: {
      type: 'object',
      properties: {
        interactiveOnly: { type: 'boolean', description: 'Return interactive controls only (-i mode).' },
        compact: { type: 'boolean', description: 'Omit non-interactive body text nodes.' },
        selector: { type: 'string', description: 'Scope snapshot to a CSS selector (e.g. "#main").' },
        delta: { type: 'boolean', description: 'Return only structural line additions/removals since last snapshot on this tab.' },
        forceFull: { type: 'boolean', description: 'Reset delta baseline and return full tree.' },
        maxDepth: { type: 'number', description: 'Maximum tree depth (default: 10).' },
        viewportOnly: { type: 'boolean', description: 'Restrict to current viewport.' }
      }
    },
    example: { interactiveOnly: true, delta: false }
  },
  {
    name: 'browser_get_page_text',
    action: 'GET_PAGE_TEXT',
    category: 'vision',
    profile: 'core',
    description: 'Extracts deduplicated structured markdown and readable text from the active browser tab.',
    inputSchema: {
      type: 'object',
      properties: {
        maxLength: { type: 'number', description: 'Maximum character count (default: 8000).' }
      }
    },
    example: { maxLength: 6000 }
  },
  {
    name: 'browser_extract_structured_data',
    action: 'EXTRACT_STRUCTURED_DATA',
    category: 'vision',
    profile: 'core',
    description: 'Extracts HTML tables as JSON row objects, forms with validation state, headings outline, and links.',
    inputSchema: {
      type: 'object',
      properties: {
        maxTables: { type: 'number', description: 'Maximum tables to parse (default: 10).' },
        maxLinks: { type: 'number', description: 'Maximum links to return (default: 50).' }
      }
    },
    example: { maxTables: 5, maxLinks: 30 }
  },
  {
    name: 'browser_get_page_diagnostics',
    action: 'GET_PAGE_DIAGNOSTICS',
    category: 'debug',
    profile: 'debug',
    description: 'Returns uncaught JavaScript runtime errors, unhandled promise rejections, failed HTTP >= 400 resources, and invalid form fields.',
    inputSchema: {
      type: 'object',
      properties: {}
    },
    example: {}
  },
  {
    name: 'browser_inspect_dom',
    action: 'INSPECT_DOM',
    category: 'vision',
    profile: 'debug',
    description: 'Returns viewport dimensions, scroll offsets, document height, and top interactive elements.',
    inputSchema: {
      type: 'object',
      properties: {}
    },
    example: {}
  },
  {
    name: 'browser_wait_for_element',
    action: 'WAIT_FOR_ELEMENT',
    category: 'vision',
    profile: 'core',
    description: 'Polls the DOM until an element matching the query or CSS selector becomes visible.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text, label, or CSS selector to wait for.' },
        timeoutMs: { type: 'number', description: 'Timeout in ms (default: 8000).' }
      },
      required: ['query']
    },
    example: { query: 'Submit', timeoutMs: 5000 }
  },
  {
    name: 'browser_wait_for_text',
    action: 'WAIT_FOR_TEXT',
    category: 'vision',
    profile: 'core',
    description: 'Polls the page until the specified text string becomes visible (or hidden when state="hidden").',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text substring to wait for.' },
        state: { type: 'string', enum: ['visible', 'hidden'] },
        timeoutMs: { type: 'number', description: 'Timeout in ms (default: 8000).' }
      },
      required: ['text']
    },
    example: { text: 'Saved', state: 'visible', timeoutMs: 5000 }
  },
  {
    name: 'browser_highlight_region',
    action: 'HIGHLIGHT_REGION',
    category: 'vision',
    profile: 'debug',
    description: 'Renders a temporary visual inspection box on the page at the specified coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        width: { type: 'number' },
        height: { type: 'number' },
        label: { type: 'string' }
      },
      required: ['x', 'y', 'width', 'height']
    },
    example: { x: 120, y: 160, width: 360, height: 180, label: 'TARGET' }
  },

  /* ========================================================================
     4. PHYSICAL & SYNTHETIC INTERACTION (@eN & og_el_N)
     ======================================================================== */
  {
    name: 'browser_roam_screen',
    action: 'ROAM_SCREEN',
    category: 'interaction',
    profile: 'core',
    description: 'Moves the in-page SVG cursor smoothly to viewport coordinates (x, y) and dispatches mousemove.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        label: { type: 'string' }
      },
      required: ['x', 'y']
    },
    example: { x: 420, y: 280, label: 'SCAN' }
  },
  {
    name: 'browser_hover_element',
    action: 'HOVER_ELEMENT',
    category: 'interaction',
    profile: 'core',
    description: 'Scrolls an element (@eN or og_el_N) into view, moves the cursor over it, and dispatches hover events.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target ref (@e4 or og_el_4).' }
      },
      required: ['elementId']
    },
    example: { elementId: '@e4' }
  },
  {
    name: 'browser_click_element',
    action: 'CLICK_ELEMENT',
    category: 'interaction',
    profile: 'core',
    description: 'Clicks an element (@eN or og_el_N) with post-action DOM settle diffs, optional CDP hardware dispatch (trusted=true), right/middle button, modifiers, doubleClick, occlusion check, and destructive approval gate.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target ref (@e12 or og_el_12).' },
        trusted: { type: 'boolean', description: 'Use CDP Input.dispatchMouseEvent (isTrusted: true).' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default: left).' },
        doubleClick: { type: 'boolean', description: 'Send double-click.' },
        modifiers: {
          type: 'array',
          items: { type: 'string' },
          description: 'Held modifier keys during click (ctrl, shift, alt, meta).'
        },
        strictOcclusion: { type: 'boolean', description: 'Fail before clicking if another element (e.g. consent banner) covers the target.' },
        confirmDestructive: { type: 'boolean', description: 'Show in-page approval banner if button matches destructive keywords.' }
      },
      required: ['elementId']
    },
    example: { elementId: '@e1', trusted: false }
  },
  {
    name: 'browser_click_coordinates',
    action: 'CLICK_COORDINATES',
    category: 'interaction',
    profile: 'core',
    description: 'Clicks directly at viewport coordinates (x, y). Set trusted=true for CDP hardware mouse dispatch.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        button: { type: 'string', enum: ['left', 'right', 'middle'] },
        trusted: { type: 'boolean' }
      },
      required: ['x', 'y']
    },
    example: { x: 500, y: 300, trusted: false }
  },
  {
    name: 'browser_type_text',
    action: 'TYPE_TEXT',
    category: 'interaction',
    profile: 'core',
    description: 'Focuses an input, textarea, or contenteditable (@eN or og_el_N) and types or fills text, returning DOM settle diffs.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target ref (@e8 or og_el_8).' },
        text: { type: 'string', description: 'Text string to enter.' },
        delayMs: { type: 'number', description: 'Per-character keystroke delay in ms (0 for instant fill).' },
        clearBefore: { type: 'boolean', description: 'Clear existing value before typing (default: true).' },
        submitAfter: { type: 'boolean', description: 'Press Enter after typing (default: false).' },
        trusted: { type: 'boolean', description: 'Use CDP hardware keyboard input.' }
      },
      required: ['elementId', 'text']
    },
    example: { elementId: '@e2', text: 'opengravity', delayMs: 0, clearBefore: true }
  },
  {
    name: 'browser_press_key',
    action: 'PRESS_KEY',
    category: 'interaction',
    profile: 'core',
    description: 'Dispatches keyboard events or chord combinations (Enter, Tab, Escape, Control+a, etc.).',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key or combo (e.g. Enter, Escape, Control+a).' },
        elementId: { type: 'string', description: 'Optional target ref.' }
      },
      required: ['key']
    },
    example: { key: 'Enter' }
  },
  {
    name: 'browser_select_option',
    action: 'SELECT_OPTION',
    category: 'interaction',
    profile: 'core',
    description: 'Selects an option in native <select> elements or custom ARIA/React comboboxes by text or value.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target dropdown ref (@e15 or og_el_15).' },
        value: { type: 'string', description: 'Option text or value to select.' }
      },
      required: ['elementId', 'value']
    },
    example: { elementId: '@e5', value: 'United Kingdom' }
  },
  {
    name: 'browser_set_checkbox',
    action: 'SET_CHECKBOX',
    category: 'interaction',
    profile: 'core',
    description: 'Deterministically sets a checkbox, radio button, or ARIA switch to checked=true or checked=false.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string' },
        checked: { type: 'boolean' }
      },
      required: ['elementId', 'checked']
    },
    example: { elementId: '@e6', checked: true }
  },
  {
    name: 'browser_upload_file',
    action: 'UPLOAD_FILE',
    category: 'interaction',
    profile: 'core',
    description: 'Attaches a file to an <input type="file"> via local disk filePath (CDP) or base64Data/textContent.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string' },
        filePath: { type: 'string', description: 'Local file path on disk.' },
        fileName: { type: 'string' },
        mimeType: { type: 'string' },
        base64Data: { type: 'string' },
        textContent: { type: 'string' }
      },
      required: ['elementId']
    },
    example: { elementId: '@e7', fileName: 'resume.txt', mimeType: 'text/plain', textContent: 'Sample' }
  },
  {
    name: 'browser_drag_and_drop',
    action: 'DRAG_AND_DROP',
    category: 'interaction',
    profile: 'core',
    description: 'Drags a source element or coordinates to a target element or coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceElementId: { type: 'string' },
        targetElementId: { type: 'string' },
        startX: { type: 'number' },
        startY: { type: 'number' },
        endX: { type: 'number' },
        endY: { type: 'number' }
      }
    },
    example: { sourceElementId: '@e3', targetElementId: '@e4' }
  },
  {
    name: 'browser_autofill_form',
    action: 'AUTOFILL_FORM',
    category: 'interaction',
    profile: 'core',
    description: 'Populates multiple form inputs, checkboxes, and comboboxes at once by matching keys against labels, names, IDs, or placeholders.',
    inputSchema: {
      type: 'object',
      properties: {
        fields: {
          type: 'object',
          description: 'Map of field labels/names/refs to values.'
        }
      },
      required: ['fields']
    },
    example: { fields: { email: 'user@example.com', name: 'Taylor Reed' } }
  },
  {
    name: 'browser_scroll',
    action: 'SCROLL',
    category: 'interaction',
    profile: 'core',
    description: 'Scrolls the viewport or a scrollable container element up, down, to top, or to bottom.',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'] },
        distance: { type: 'number', description: 'Pixel distance (default: 500).' },
        elementId: { type: 'string', description: 'Optional scrollable container ref.' }
      }
    },
    example: { direction: 'down', distance: 500 }
  },

  /* ========================================================================
     5. NETWORK INTERCEPTION, COOKIES/STORAGE & DEVICE EMULATION
     ======================================================================== */
  {
    name: 'browser_network_route',
    action: 'NETWORK_ROUTE',
    category: 'network',
    profile: 'network',
    description: 'Intercepts network requests via CDP Fetch: block URLs/resource types (abort), mock JSON/custom responses (mock), or clear routes.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['mock', 'abort', 'unroute', 'clear'],
          description: 'Routing action.'
        },
        pattern: { type: 'string', description: 'URL glob or substring pattern (e.g. "*/api/users*" or "*").' },
        resourceTypes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional CDP resource types filter (e.g. ["script", "image", "xhr", "fetch"]).'
        },
        status: { type: 'number', description: 'HTTP status code when operation="mock" (default: 200).' },
        body: { type: ['string', 'object'], description: 'Mock response body string or JSON object.' },
        headers: { type: 'object', description: 'Optional response headers map.' },
        tabId: { type: 'number' }
      },
      required: ['operation']
    },
    example: { operation: 'mock', pattern: '*/api/feature-flags*', status: 200, body: { beta: true } }
  },
  {
    name: 'browser_network_inspect',
    action: 'NETWORK_INSPECT',
    category: 'network',
    profile: 'network',
    description: 'Inspects live CDP network requests, retrieves response bodies by requestId, and records/exports HAR 1.2 archives.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['list', 'detail', 'clear', 'har_start', 'har_stop'],
          description: 'Network inspection operation.'
        },
        filter: { type: 'string', description: 'Optional URL substring filter when operation="list".' },
        requestId: { type: 'string', description: 'CDP requestId when operation="detail".' },
        outputPath: { type: 'string', description: 'Optional destination .har file path when operation="har_stop".' },
        tabId: { type: 'number' }
      },
      required: ['operation']
    },
    example: { operation: 'list', filter: '/api/' }
  },
  {
    name: 'browser_cookies_storage',
    action: 'COOKIES_STORAGE',
    category: 'state',
    profile: 'state',
    description: 'Reads, writes, and clears browser cookies (including secret-safe DevTools Copy-as-cURL file import), localStorage, and sessionStorage.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['cookies', 'local', 'session'], description: 'Storage target.' },
        operation: { type: 'string', enum: ['get', 'set', 'clear'], description: 'CRUD operation.' },
        name: { type: 'string', description: 'Cookie name when target="cookies" and operation="set".' },
        key: { type: 'string', description: 'Storage key when target="local" or "session".' },
        value: { type: 'string', description: 'Cookie or storage value to set.' },
        domain: { type: 'string', description: 'Optional cookie domain scope.' },
        httpOnly: { type: 'boolean' },
        secure: { type: 'boolean' },
        sameSite: { type: 'string', enum: ['Strict', 'Lax', 'None'] },
        curlFile: {
          type: 'string',
          description: 'Path to a DevTools Copy-as-cURL dump, Cookie header file, or JSON cookie array (secret values stay out of chat).'
        },
        tabId: { type: 'number' }
      },
      required: ['target', 'operation']
    },
    example: { target: 'cookies', operation: 'get' }
  },
  {
    name: 'browser_emulate',
    action: 'EMULATE_ENVIRONMENT',
    category: 'state',
    profile: 'state',
    description: 'Emulates mobile/tablet devices, retina viewports, geolocation, offline mode, dark/light color scheme, reduced motion, timezone, User-Agent, and custom HTTP headers.',
    inputSchema: {
      type: 'object',
      properties: {
        device: {
          type: 'string',
          enum: ['iPhone 15 Pro', 'iPhone 14', 'Pixel 8', 'iPad Pro', 'Desktop 1080p'],
          description: 'Named device preset.'
        },
        width: { type: 'number', description: 'Custom viewport width.' },
        height: { type: 'number', description: 'Custom viewport height.' },
        deviceScaleFactor: { type: 'number', description: 'Retina pixel ratio (e.g. 2).' },
        mobile: { type: 'boolean' },
        latitude: { type: 'number' },
        longitude: { type: 'number' },
        offline: { type: 'boolean', description: 'Toggle offline network emulation.' },
        colorScheme: { type: 'string', enum: ['dark', 'light', 'no-preference'] },
        reducedMotion: { type: 'boolean' },
        timezone: { type: 'string', description: 'IANA timezone ID (e.g. "Europe/London").' },
        userAgent: { type: 'string' },
        extraHeaders: { type: 'object', description: 'Extra HTTP headers sent on tab requests.' },
        tabId: { type: 'number' }
      }
    },
    example: { device: 'iPhone 15 Pro', colorScheme: 'dark' }
  },

  /* ========================================================================
     6. DEVTOOLS: A11Y (AXE-CORE), REACT/VITALS & PROFILING
     ======================================================================== */
  {
    name: 'browser_audit_a11y',
    action: 'AUDIT_ACCESSIBILITY',
    category: 'debug',
    profile: 'debug',
    description: 'Runs an embedded axe-core WCAG accessibility audit over CDP with zero CDN fetch (CSP-proof), returning violations, impact levels, and target selectors.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Optional URL to navigate to before auditing.' },
        selector: { type: 'string', description: 'Optional CSS selector subtree scope (e.g. "#main").' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional axe WCAG rule tags (e.g. ["wcag2a", "wcag2aa", "wcag21aa"]).'
        },
        tabId: { type: 'number' }
      }
    },
    example: { tags: ['wcag2a', 'wcag2aa'] }
  },
  {
    name: 'browser_react_vitals',
    action: 'INSPECT_REACT_VITALS',
    category: 'debug',
    profile: 'react',
    description: 'Inspects React 16-19 Fiber component trees, live props/hooks, Suspense boundaries, re-render commit counts, Core Web Vitals (LCP/CLS/FCP/TTFB/INP), and SPA pushstate navigation.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['vitals', 'react_tree', 'react_inspect', 'react_suspense', 'react_renders_start', 'react_renders_stop', 'pushstate'],
          description: 'Inspection or navigation mode.'
        },
        componentQuery: { type: 'string', description: 'Fiber ID (e.g. "f_3") or component name substring when mode="react_inspect".' },
        url: { type: 'string', description: 'Target client route path when mode="pushstate".' },
        maxNodes: { type: 'number', description: 'Max components to collect in tree (default: 120).' },
        tabId: { type: 'number' }
      },
      required: ['mode']
    },
    example: { mode: 'vitals' }
  },
  {
    name: 'browser_profiler',
    action: 'PERFORMANCE_PROFILER',
    category: 'debug',
    profile: 'debug',
    description: 'Captures Chrome DevTools timeline traces (Perfetto JSON) and V8 CPU profiles (.cpuprofile).',
    inputSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['trace_start', 'trace_stop', 'cpu_start', 'cpu_stop'],
          description: 'Profiler lifecycle command.'
        },
        categories: { type: 'string', description: 'Optional comma-separated Chrome trace categories.' },
        outputPath: { type: 'string', description: 'Destination file path for trace JSON or .cpuprofile.' },
        tabId: { type: 'number' }
      },
      required: ['operation']
    },
    example: { operation: 'trace_start' }
  },

  /* ========================================================================
     7. FLOWS, WEBMCP, VAULT, STANDALONE CDP & BATCH PIPELINES
     ======================================================================== */
  {
    name: 'browser_flow',
    action: 'FLOW_MANAGER',
    category: 'utility',
    profile: 'flow',
    description: 'Records UI tasks alongside first-party JSON API calls, saves parameterized secret-redacted flows, and replays over Direct HTTP -> In-Page Fetch -> UI Replay with schema drift verification.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['start', 'stop', 'save', 'run', 'list', 'delete'],
          description: 'Flow lifecycle action.'
        },
        name: { type: 'string', description: 'Flow identifier for save, run, or delete.' },
        description: { type: 'string' },
        params: { type: 'object', description: 'Parameter map for parameterization on save or substitution on run.' },
        allowWrite: {
          type: ['string', 'array'],
          description: 'Explicitly authorize mutating POST/PUT/DELETE steps ("all" or array of step IDs).'
        },
        where: { type: 'string', description: 'Optional output filter "field=value" on run.' },
        fields: { type: 'array', items: { type: 'string' }, description: 'Dot-path fields projection on run.' },
        limit: { type: 'number', description: 'Max items to return on run.' },
        origin: { type: 'string', description: 'Optional origin filter.' }
      },
      required: ['operation']
    },
    example: { operation: 'list' }
  },
  {
    name: 'browser_webmcp',
    action: 'WEBMCP_TOOLS',
    category: 'utility',
    profile: 'flow',
    description: 'Discovers and invokes page-announced WebMCP tools (navigator.modelContext / application/mcp+json), tagging page metadata as untrusted with origin checks.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: ['list', 'invoke'], description: 'List announced tools or invoke a tool.' },
        toolName: { type: 'string', description: 'Tool name when operation="invoke".' },
        toolArgs: { type: 'object', description: 'Arguments payload when operation="invoke".' },
        tabId: { type: 'number' }
      },
      required: ['operation']
    },
    example: { operation: 'list' }
  },
  {
    name: 'browser_session_vault',
    action: 'SESSION_VAULT',
    category: 'state',
    profile: 'state',
    description: 'Manages the AES-256-GCM encrypted Auth Vault (zero-leak login), encrypted session state snapshots, standalone headless/CDP browser lifecycle, confirmation tokens, MCP profiles, and system doctor checks.',
    inputSchema: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: [
            'auth_save',
            'auth_login',
            'auth_list',
            'auth_show',
            'auth_delete',
            'state_save',
            'state_load',
            'state_list',
            'state_delete',
            'launch_standalone',
            'connect_cdp',
            'auto_connect',
            'close_standalone',
            'set_backend',
            'confirm',
            'deny',
            'pending_confirmations',
            'set_allowed_domains',
            'doctor',
            'profiles'
          ],
          description: 'Vault, session state, standalone CDP, security policy, or doctor command.'
        },
        name: { type: 'string', description: 'Auth profile name or saved state name/path.' },
        url: { type: 'string', description: 'Login URL for auth_save or expected origin override for auth_login.' },
        username: { type: 'string', description: 'Username for auth_save.' },
        password: { type: 'string', description: 'Password for auth_save (stored AES-256-GCM encrypted, never echoed).' },
        noNavigate: { type: 'boolean', description: 'Skip initial navigation on auth_login after verifying active origin.' },
        headed: { type: 'boolean', description: 'Show visible browser window when operation="launch_standalone".' },
        cdpEndpoint: { type: ['string', 'number'], description: 'CDP port (e.g. 9222) or WebSocket URL when operation="connect_cdp".' },
        profileDir: { type: 'string', description: 'Optional persistent Chrome user-data-dir for launch_standalone.' },
        backend: { type: 'string', enum: ['auto', 'extension', 'standalone'], description: 'Default routing mode when operation="set_backend".' },
        token: { type: 'string', description: 'Confirmation token (c_...) for confirm or deny.' },
        domains: { type: 'array', items: { type: 'string' }, description: 'Allowed domain patterns for set_allowed_domains.' }
      },
      required: ['operation']
    },
    example: { operation: 'doctor' }
  },
  {
    name: 'browser_batch_execute',
    action: 'BATCH_EXECUTE',
    category: 'utility',
    profile: 'core',
    description: 'Executes an ordered pipeline of multiple browser actions in a single round-trip, stopping automatically on the first failed step when stopOnError=true.',
    inputSchema: {
      type: 'object',
      properties: {
        stopOnError: { type: 'boolean', description: 'Abort remaining steps if a step fails (default: true).' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string' },
              params: { type: 'object' }
            },
            required: ['action']
          }
        }
      },
      required: ['steps']
    },
    example: {
      stopOnError: true,
      steps: [
        { action: 'TYPE_TEXT', params: { elementId: '@e1', text: 'OpenGravity' } },
        { action: 'PRESS_KEY', params: { key: 'Enter' } }
      ]
    }
  },
  {
    name: 'browser_get_recorded_workflow',
    action: 'GET_RECORDED_WORKFLOW',
    category: 'utility',
    profile: 'flow',
    description: 'Retrieves or controls the human demonstration workflow & API recorder (mode: "get", "start", or "stop").',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['get', 'start', 'stop', 'test_start', 'test_stop'] }
      }
    },
    example: { mode: 'get' }
  },
  {
    name: 'browser_execute_script',
    action: 'EXECUTE_SCRIPT',
    category: 'utility',
    profile: 'core',
    description: 'Executes JavaScript code in the target tab/frame context and returns the evaluated result (blocked on password-manager domains).',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'JavaScript function body (use return to return a value).' },
        tabId: { type: 'number' }
      },
      required: ['script']
    },
    example: { script: 'return document.title;' }
  }
];

export function filterToolsByProfiles(profileSpec?: string): ToolDefinition[] {
  if (!profileSpec || profileSpec.trim() === '' || profileSpec.trim().toLowerCase() === 'all') {
    return OPENGRAVITY_TOOLS;
  }
  const requested = new Set(
    profileSpec
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  if (requested.has('all')) return OPENGRAVITY_TOOLS;
  // Always include browser_session_vault so the agent can inspect profiles / run doctor / confirm actions
  return OPENGRAVITY_TOOLS.filter((t) => requested.has(t.profile) || t.name === 'browser_session_vault');
}
