import { randomUUID } from 'crypto';
import { ToolDefinition } from './tools-schema.js';

export const AGENT_TOOLS = [
  { name: 'browser_tools', description: 'Search available browser tools by task. Returns short summaries. Pass name to load one full schema and example before calling it.', inputSchema: { type: 'object', properties: { query: { type: 'string' }, name: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, additionalProperties: false } },
  { name: 'browser_call', description: 'Execute a discovered tool by name with its arguments. Large text results are paged; use browser_result to read more without repeating the action.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, arguments: { type: 'object' } }, required: ['name'], additionalProperties: false } },
  { name: 'browser_result', description: 'Read the next page of a cached tool result using its resultId and nextOffset. Results expire after five minutes. Offsets count UTF-16 characters.', inputSchema: { type: 'object', properties: { resultId: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }, required: ['resultId'], additionalProperties: false } }
];

const SEARCH_TERMS: Record<string, string> = { GET_DOM_TREE: 'snapshot accessibility tree inspect page', SCREENSHOT: 'screenshot image picture visual', GET_PAGE_DIAGNOSTICS: 'errors console debugging failures', FIND_LOCATOR: 'find button input label selector', READ_URL_MARKDOWN: 'read documentation docs article fetch', BATCH_EXECUTE: 'batch pipeline workflow multiple actions', SESSION_VAULT: 'setup connect launch health doctor authentication' };

export function discoverTools(tools: ToolDefinition[], args: Record<string, any>) {
  if (args.name !== undefined) {
    const tool = tools.find(t => t.name === args.name);
    if (!tool) throw new Error('Tool unavailable in this profile. Use browser_tools to discover available tools.');
    return tool;
  }
  if (args.query !== undefined && typeof args.query !== 'string') throw new Error('query must be a string');
  const limit = args.limit ?? 8;
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error('limit must be an integer from 1 to 20');
  const terms = (args.query || '').toLowerCase().split(/\W+/).filter(Boolean);
  const matches = tools.map(tool => ({ tool, score: terms.reduce((score: number, term: string) => score + (tool.name.includes(term) ? 3 : 0) + (`${tool.description} ${tool.profile} ${tool.action} ${SEARCH_TERMS[tool.action] || ""}`.toLowerCase().includes(term) ? 1 : 0), 0) }))
    .filter(entry => !terms.length || entry.score > 0).sort((a, b) => b.score - a.score);
  return { total: matches.length, tools: matches.slice(0, limit).map(({ tool }) => ({ name: tool.name, description: tool.description, profile: tool.profile })), hint: 'Pass name to browser_tools for the input schema and example.' };
}

// Per MCP connection, memory only. Bound retention to prevent large responses accumulating.
export class ResultPages {
  private entries = new Map<string, { text: string; expires: number }>();
  constructor(private pageChars = 6000, private maxChars = 2_000_000, private ttlMs = 300_000, private now = Date.now) {}

  private prune() {
    for (const [id, entry] of this.entries) if (entry.expires <= this.now()) this.entries.delete(id);
  }

  capture(text: string): string {
    this.prune();
    if (text.length <= this.pageChars) return text;
    if (text.length > this.maxChars) return JSON.stringify({ text: text.slice(0, this.pageChars), truncated: true, totalChars: text.length, hint: 'Result exceeds cache capacity. Narrow the query or save output to a file.' });
    let size = [...this.entries.values()].reduce((n, entry) => n + entry.text.length, 0);
    while (size + text.length > this.maxChars || this.entries.size >= 32) {
      const id = this.entries.keys().next().value!;
      size -= this.entries.get(id)!.text.length;
      this.entries.delete(id);
    }
    const id = randomUUID();
    this.entries.set(id, { text, expires: this.now() + this.ttlMs });
    return this.read(id, 0);
  }

  read(id: string, offset = 0): string {
    this.prune();
    const entry = this.entries.get(id);
    if (!entry) throw new Error('Result expired or unavailable. Run a fresh read-only inspection; do not repeat a mutating action just to recover its output.');
    if (!Number.isInteger(offset) || offset < 0 || offset > entry.text.length) throw new Error('offset must be an integer within the result');
    const end = Math.min(offset + this.pageChars, entry.text.length);
    return JSON.stringify({ resultId: id, offset, nextOffset: end < entry.text.length ? end : null, totalChars: entry.text.length, text: entry.text.slice(offset, end) });
  }
}
