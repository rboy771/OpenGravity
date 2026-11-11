/**
 * OpenGravity Tool Schemas & Definitions v3.0.0
 * Canonical definitions used across MCP, HTTP OpenAPI, and Agent Guides.
 */

export interface ToolDefinition {
  name: string;
  action: string;
  description: string;
  category: 'tabs' | 'navigation' | 'vision' | 'interaction' | 'utility';
  inputSchema: {
    type: string;
    properties: Record<string, any>;
    required?: string[];
  };
  example: Record<string, any>;
}

export const OPENGRAVITY_TOOLS: ToolDefinition[] = [
  // 1. Tabs & Windows
  {
    name: 'browser_list_tabs',
    action: 'LIST_TABS',
    category: 'tabs',
    description: 'Lists all open browser tabs across windows with tabId, title, URL, and active status.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Optional target browser session ID when multiple browsers are connected.' }
      }
    },
    example: {}
  },
  {
    name: 'browser_get_active_tab',
    action: 'GET_ACTIVE_TAB',
    category: 'tabs',
    description: 'Retrieves metadata and an initial DOM summary of the currently focused browser tab.',
    inputSchema: {
      type: 'object',
      properties: {}
    },
    example: {}
  },
  {
    name: 'browser_switch_tab',
    action: 'SWITCH_TAB',
    category: 'tabs',
    description: 'Switches browser focus to a specific tab by its tabId.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number', description: 'The ID of the tab to activate.' }
      },
      required: ['tabId']
    },
    example: { tabId: 101 }
  },
  {
    name: 'browser_open_tab',
    action: 'OPEN_TAB',
    category: 'tabs',
    description: 'Opens a new browser tab with the specified URL and waits for initial load.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to open in the new tab.' },
        active: { type: 'boolean', description: 'Whether the new tab should be focused immediately (default: true).' }
      },
      required: ['url']
    },
    example: { url: 'https://news.ycombinator.com', active: true }
  },
  {
    name: 'browser_close_tab',
    action: 'CLOSE_TAB',
    category: 'tabs',
    description: 'Closes a browser tab by its tabId, or closes the active tab if omitted.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number', description: 'Optional ID of the tab to close.' }
      }
    },
    example: { tabId: 101 }
  },

  // 2. Navigation
  {
    name: 'browser_navigate',
    action: 'NAVIGATE',
    category: 'navigation',
    description: 'Navigates the active tab (or specified tabId) to a new URL and waits for page load.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full URL to navigate to (e.g. https://example.com).' },
        tabId: { type: 'number', description: 'Optional target tab ID.' }
      },
      required: ['url']
    },
    example: { url: 'https://github.com' }
  },
  {
    name: 'browser_reload_page',
    action: 'RELOAD_PAGE',
    category: 'navigation',
    description: 'Reloads the active tab or specified tabId.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number', description: 'Optional target tab ID.' },
        bypassCache: { type: 'boolean', description: 'Whether to bypass browser cache.' }
      }
    },
    example: { bypassCache: false }
  },
  {
    name: 'browser_history_back',
    action: 'HISTORY_BACK',
    category: 'navigation',
    description: 'Navigates backward in browser history for the active tab.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number', description: 'Optional target tab ID.' }
      }
    },
    example: {}
  },
  {
    name: 'browser_history_forward',
    action: 'HISTORY_FORWARD',
    category: 'navigation',
    description: 'Navigates forward in browser history for the active tab.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number', description: 'Optional target tab ID.' }
      }
    },
    example: {}
  },

  // 3. Vision, Extraction & DOM Discovery
  {
    name: 'browser_take_screenshot',
    action: 'SCREENSHOT',
    category: 'vision',
    description: 'Captures a PNG screenshot. Supports viewport capture, Set-of-Marks (annotate=true), CDP full-page scrollable capture (fullPage=true), or single-element cropped capture (elementId).',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: { type: 'number', description: 'Optional target tab ID.' },
        annotate: { type: 'boolean', description: 'Overlay numbered Set-of-Marks badges on interactive elements before capturing.' },
        fullPage: { type: 'boolean', description: 'Capture the entire scrollable document height via Chrome DevTools Protocol.' },
        elementId: { type: 'string', description: 'Crop screenshot strictly to the bounding box of a specific element ID (e.g. og_el_4).' }
      }
    },
    example: { annotate: true, fullPage: false }
  },
  {
    name: 'browser_find_elements',
    action: 'FIND_ELEMENTS',
    category: 'vision',
    description: 'Recursively scans the DOM, open Shadow DOM roots, and iframes for interactive controls, assigning each a frame-unique og_el_X identifier and storing a self-healing fingerprint.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional case-insensitive filter matching text, label, placeholder, name, role, or tag.' },
        annotate: { type: 'boolean', description: 'Whether to render Set-of-Marks numbered badges on the page.' },
        viewportOnly: { type: 'boolean', description: 'Only return elements currently intersecting the visible viewport.' }
      }
    },
    example: { query: 'search', annotate: false }
  },
  {
    name: 'browser_get_dom_tree',
    action: 'GET_DOM_TREE',
    category: 'vision',
    description: 'Returns a compact, token-efficient hierarchical semantic DOM & accessibility tree grouping interactive elements under their landmark containers (nav, main, form, dialog, section).',
    inputSchema: {
      type: 'object',
      properties: {
        maxDepth: { type: 'number', description: 'Maximum tree depth to traverse (default: 8).' }
      }
    },
    example: { maxDepth: 8 }
  },
  {
    name: 'browser_get_page_text',
    action: 'GET_PAGE_TEXT',
    category: 'vision',
    description: 'Extracts deduplicated structured markdown and readable text from the current page.',
    inputSchema: {
      type: 'object',
      properties: {
        maxLength: { type: 'number', description: 'Maximum character count to return (default: 8000).' }
      }
    },
    example: { maxLength: 6000 }
  },
  {
    name: 'browser_extract_structured_data',
    action: 'EXTRACT_STRUCTURED_DATA',
    category: 'vision',
    description: 'Extracts structured JSON data from the page including HTML tables (as row objects), forms with validation states, headings outline, and key links.',
    inputSchema: {
      type: 'object',
      properties: {
        maxTables: { type: 'number', description: 'Maximum number of tables to parse (default: 10).' },
        maxLinks: { type: 'number', description: 'Maximum number of links to return (default: 50).' }
      }
    },
    example: { maxTables: 5, maxLinks: 30 }
  },
  {
    name: 'browser_get_page_diagnostics',
    action: 'GET_PAGE_DIAGNOSTICS',
    category: 'vision',
    description: 'Returns uncaught JavaScript runtime errors, unhandled promise rejections, failed network resource requests (HTTP >= 400), and invalid form fields.',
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
    description: 'Polls the DOM until an interactive element matching the query or CSS selector becomes visible.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text, label, or CSS selector to wait for.' },
        timeoutMs: { type: 'number', description: 'Maximum wait time in milliseconds (default: 8000).' }
      },
      required: ['query']
    },
    example: { query: 'Submit', timeoutMs: 5000 }
  },
  {
    name: 'browser_wait_for_text',
    action: 'WAIT_FOR_TEXT',
    category: 'vision',
    description: 'Polls the page until the specified text string becomes visible (or hidden when state="hidden").',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text substring to wait for on the page.' },
        state: { type: 'string', enum: ['visible', 'hidden'], description: 'Whether to wait for text to appear ("visible") or disappear ("hidden").' },
        timeoutMs: { type: 'number', description: 'Maximum wait time in milliseconds (default: 8000).' }
      },
      required: ['text']
    },
    example: { text: 'Saved successfully', state: 'visible', timeoutMs: 5000 }
  },

  // 4. Screen Roaming & Interaction
  {
    name: 'browser_roam_screen',
    action: 'ROAM_SCREEN',
    category: 'interaction',
    description: 'Moves the in-page SVG cursor smoothly to viewport coordinates (x, y) and dispatches mousemove.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'Viewport X coordinate.' },
        y: { type: 'number', description: 'Viewport Y coordinate.' },
        label: { type: 'string', description: 'Optional short status label displayed next to the cursor.' }
      },
      required: ['x', 'y']
    },
    example: { x: 420, y: 280, label: 'SCAN' }
  },
  {
    name: 'browser_hover_element',
    action: 'HOVER_ELEMENT',
    category: 'interaction',
    description: 'Scrolls an element into view, moves the cursor over it, and dispatches pointerover/mouseover/mouseenter events.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target element ID (e.g. og_el_4).' }
      },
      required: ['elementId']
    },
    example: { elementId: 'og_el_4' }
  },
  {
    name: 'browser_click_element',
    action: 'CLICK_ELEMENT',
    category: 'interaction',
    description: 'Scrolls element into view and clicks it, returning automatic post-action DOM settle diffs. Set trusted=true for hardware-level Chrome Debugger (isTrusted: true) clicks.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target element ID to click (e.g. og_el_12).' },
        trusted: { type: 'boolean', description: 'Use Chrome DevTools Protocol Input.dispatchMouseEvent for hardware-trusted (isTrusted: true) click.' },
        confirmDestructive: { type: 'boolean', description: 'Prompt the human user with an in-page approval banner if the button matches destructive keywords (delete, purchase, pay, revoke).' }
      },
      required: ['elementId']
    },
    example: { elementId: 'og_el_12', trusted: false }
  },
  {
    name: 'browser_click_coordinates',
    action: 'CLICK_COORDINATES',
    category: 'interaction',
    description: 'Clicks directly at exact viewport coordinates (x, y). Set trusted=true for hardware-level CDP mouse dispatch.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'Viewport X coordinate.' },
        y: { type: 'number', description: 'Viewport Y coordinate.' },
        trusted: { type: 'boolean', description: 'Use Chrome DevTools Protocol Input.dispatchMouseEvent for hardware-trusted click.' }
      },
      required: ['x', 'y']
    },
    example: { x: 500, y: 300, trusted: false }
  },
  {
    name: 'browser_type_text',
    action: 'TYPE_TEXT',
    category: 'interaction',
    description: 'Focuses an input, textarea, or contenteditable element and types text, returning post-action DOM settle diffs. Set trusted=true for hardware CDP keyboard input.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target element ID (e.g. og_el_8).' },
        text: { type: 'string', description: 'Text string to enter.' },
        delayMs: { type: 'number', description: 'Per-character keystroke delay in ms (default: 25, set 0 for instant fill).' },
        clearBefore: { type: 'boolean', description: 'Whether to clear existing value before typing (default: true).' },
        submitAfter: { type: 'boolean', description: 'Whether to press Enter / submit after typing (default: false).' },
        trusted: { type: 'boolean', description: 'Use Chrome DevTools Protocol Input.insertText / dispatchKeyEvent for hardware-trusted typing.' }
      },
      required: ['elementId', 'text']
    },
    example: { elementId: 'og_el_8', text: 'opengravity', delayMs: 25, clearBefore: true }
  },
  {
    name: 'browser_press_key',
    action: 'PRESS_KEY',
    category: 'interaction',
    description: 'Dispatches keyboard events (Enter, Tab, Escape, ArrowDown, Backspace, etc.) to a target or focused element.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key name (e.g. Enter, Tab, Escape, ArrowDown).' },
        elementId: { type: 'string', description: 'Optional target element ID.' }
      },
      required: ['key']
    },
    example: { key: 'Enter', elementId: 'og_el_8' }
  },
  {
    name: 'browser_select_option',
    action: 'SELECT_OPTION',
    category: 'interaction',
    description: 'Selects an option in native <select> elements or custom ARIA/React comboboxes by text or value.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target dropdown element ID.' },
        value: { type: 'string', description: 'Option text or value to select.' }
      },
      required: ['elementId', 'value']
    },
    example: { elementId: 'og_el_15', value: 'Production' }
  },
  {
    name: 'browser_set_checkbox',
    action: 'SET_CHECKBOX',
    category: 'interaction',
    description: 'Deterministically sets a checkbox, radio button, or ARIA switch to checked=true or checked=false.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target checkbox/switch element ID.' },
        checked: { type: 'boolean', description: 'Desired checked state (true or false).' }
      },
      required: ['elementId', 'checked']
    },
    example: { elementId: 'og_el_16', checked: true }
  },
  {
    name: 'browser_upload_file',
    action: 'UPLOAD_FILE',
    category: 'interaction',
    description: 'Attaches a file to an <input type="file"> element either from a local disk filePath (via CDP DOM.setFileInputFiles) or via in-memory base64Data/textContent.',
    inputSchema: {
      type: 'object',
      properties: {
        elementId: { type: 'string', description: 'Target <input type="file"> element ID.' },
        filePath: { type: 'string', description: 'Absolute local file path on disk (uses CDP DOM.setFileInputFiles).' },
        fileName: { type: 'string', description: 'File name when using base64Data or textContent (e.g. "report.csv").' },
        mimeType: { type: 'string', description: 'MIME type (e.g. "text/csv", "application/pdf", "image/png").' },
        base64Data: { type: 'string', description: 'Base64-encoded file content.' },
        textContent: { type: 'string', description: 'Plain-text file content (alternative to base64Data).' }
      },
      required: ['elementId']
    },
    example: { elementId: 'og_el_18', fileName: 'notes.txt', mimeType: 'text/plain', textContent: 'Sample file content' }
  },
  {
    name: 'browser_drag_and_drop',
    action: 'DRAG_AND_DROP',
    category: 'interaction',
    description: 'Drags an element (or startX/startY coordinates) to a target element (or endX/endY coordinates) using HTML5 DragEvents and PointerEvents.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceElementId: { type: 'string', description: 'Element ID to drag from.' },
        targetElementId: { type: 'string', description: 'Element ID to drop onto.' },
        startX: { type: 'number', description: 'Optional starting X coordinate.' },
        startY: { type: 'number', description: 'Optional starting Y coordinate.' },
        endX: { type: 'number', description: 'Optional ending X coordinate.' },
        endY: { type: 'number', description: 'Optional ending Y coordinate.' }
      }
    },
    example: { sourceElementId: 'og_el_5', targetElementId: 'og_el_6' }
  },
  {
    name: 'browser_autofill_form',
    action: 'AUTOFILL_FORM',
    category: 'interaction',
    description: 'Populates multiple form fields at once by matching keys in the fields map against input labels, names, IDs, or placeholders.',
    inputSchema: {
      type: 'object',
      properties: {
        fields: {
          type: 'object',
          description: 'Key-value map of field labels/names to values (e.g. {"email": "dev@example.com", "organization": "Acme"}).'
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
    description: 'Scrolls the viewport (or a specific scrollable container elementId) up, down, to top, or to bottom.',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'], description: 'Scroll direction.' },
        distance: { type: 'number', description: 'Pixel distance to scroll (default: 500).' },
        elementId: { type: 'string', description: 'Optional scrollable container element ID.' }
      }
    },
    example: { direction: 'down', distance: 500 }
  },
  {
    name: 'browser_highlight_region',
    action: 'HIGHLIGHT_REGION',
    category: 'vision',
    description: 'Renders a temporary visual inspection box on the page at the specified coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'X coordinate.' },
        y: { type: 'number', description: 'Y coordinate.' },
        width: { type: 'number', description: 'Box width in pixels.' },
        height: { type: 'number', description: 'Box height in pixels.' },
        label: { type: 'string', description: 'Badge text displayed on the box.' }
      },
      required: ['x', 'y', 'width', 'height']
    },
    example: { x: 120, y: 160, width: 360, height: 180, label: 'TARGET AREA' }
  },

  // 5. Batch Pipeline, Workflow Recording & Scripting
  {
    name: 'browser_batch_execute',
    action: 'BATCH_EXECUTE',
    category: 'utility',
    description: 'Executes an ordered pipeline of multiple browser actions in a single round-trip, stopping automatically on the first failed step when stopOnError=true.',
    inputSchema: {
      type: 'object',
      properties: {
        stopOnError: { type: 'boolean', description: 'Abort remaining steps if a step fails (default: true).' },
        steps: {
          type: 'array',
          description: 'Ordered array of { action, params } command objects to execute sequentially.',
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
        { action: 'TYPE_TEXT', params: { elementId: 'og_el_1', text: 'OpenGravity' } },
        { action: 'PRESS_KEY', params: { key: 'Enter', elementId: 'og_el_1' } }
      ]
    }
  },
  {
    name: 'browser_get_recorded_workflow',
    action: 'GET_RECORDED_WORKFLOW',
    category: 'utility',
    description: 'Retrieves or controls the human demonstration workflow recorder (mode: "get", "start", or "stop"), returning recorded user interactions as replayable OpenGravity steps.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['get', 'start', 'stop'], description: 'Recorder operation ("get" default, "start" to begin recording, "stop" to finish).' }
      }
    },
    example: { mode: 'get' }
  },
  {
    name: 'browser_execute_script',
    action: 'EXECUTE_SCRIPT',
    category: 'utility',
    description: 'Executes JavaScript code in the target tab and returns the evaluated result (blocked on sensitive password-manager domains).',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'JavaScript function body to execute (use return to return a value).' },
        tabId: { type: 'number', description: 'Optional target tab ID.' }
      },
      required: ['script']
    },
    example: { script: 'return document.title;' }
  }
];
