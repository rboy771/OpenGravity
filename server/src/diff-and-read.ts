/**
 * OpenGravity v4.0 Diffing (Snapshot + Pixel PNG) & Zero-Browser Markdown/llms.txt Reader
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { PNG } from 'pngjs';
import { isDomainAllowed } from './security.js';

/* --------------------------------------------------------------------------
   1. Accessibility / Semantic Tree Diff & Delta Store
   -------------------------------------------------------------------------- */

export interface SnapshotDiffResult {
  changed: boolean;
  additions: number;
  removals: number;
  unchanged: number;
  revision: number;
  diffText: string;
}

export class SnapshotDiffManager {
  private baselines = new Map<string, { tree: string; revision: number; url?: string }>();

  public recordBaseline(scopeKey: string, tree: string, url?: string): number {
    const prev = this.baselines.get(scopeKey);
    const revision = (prev?.revision || 0) + 1;
    this.baselines.set(scopeKey, { tree, revision, url });
    return revision;
  }

  public computeDelta(scopeKey: string, currentTree: string, url?: string, forceFull = false) {
    const prev = this.baselines.get(scopeKey);
    if (!prev || forceFull || (url && prev.url && url !== prev.url)) {
      const revision = this.recordBaseline(scopeKey, currentTree, url);
      return {
        mode: 'full' as const,
        changed: true,
        revision,
        tree: currentTree
      };
    }

    if (prev.tree === currentTree) {
      return {
        mode: 'unchanged' as const,
        changed: false,
        revision: prev.revision,
        tree: '(unchanged since revision ' + prev.revision + ')'
      };
    }

    const diff = computeUnifiedLineDiff(prev.tree, currentTree);
    const revision = this.recordBaseline(scopeKey, currentTree, url);
    return {
      mode: 'delta' as const,
      changed: true,
      baseRevision: prev.revision,
      revision,
      additions: diff.additions,
      removals: diff.removals,
      unchanged: diff.unchanged,
      tree: diff.diffText
    };
  }

  public diffAgainstBaseline(scopeKey: string, currentTree: string, baselinePath?: string): SnapshotDiffResult {
    let beforeTree: string | undefined;
    if (baselinePath) {
      const resolved = path.resolve(baselinePath);
      if (!fs.existsSync(resolved)) {
        throw new Error(`file_not_found: Snapshot baseline file does not exist at ${resolved}`);
      }
      beforeTree = fs.readFileSync(resolved, 'utf8');
    } else {
      beforeTree = this.baselines.get(scopeKey)?.tree;
      if (beforeTree === undefined) {
        throw new Error('no_baseline: Take at least one snapshot on this tab or pass baselinePath before running diff.');
      }
    }

    const diff = computeUnifiedLineDiff(beforeTree, currentTree);
    const revision = this.recordBaseline(scopeKey, currentTree);
    return {
      ...diff,
      revision
    };
  }
}

export function computeUnifiedLineDiff(beforeText: string, afterText: string) {
  const a = beforeText.split(/\r?\n/);
  const b = afterText.split(/\r?\n/);

  // Bounded LCS table for fast exact diffs; fallback to set-anchored streaming for huge trees
  if (a.length * b.length > 400_000) {
    const setA = new Set(a);
    const setB = new Set(b);
    const out: string[] = [];
    let additions = 0;
    let removals = 0;
    let unchanged = 0;
    for (const line of a) {
      if (!setB.has(line)) {
        out.push(`- ${line}`);
        removals++;
      } else {
        unchanged++;
      }
    }
    for (const line of b) {
      if (!setA.has(line)) {
        out.push(`+ ${line}`);
        additions++;
      }
    }
    const summary = `  ${additions} additions, ${removals} removals, ${unchanged} unchanged`;
    return {
      changed: additions > 0 || removals > 0,
      additions,
      removals,
      unchanged,
      diffText: out.length > 0 ? `${out.join('\n')}\n${summary}` : summary
    };
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const diffLines: string[] = [];
  let additions = 0;
  let removals = 0;
  let unchanged = 0;
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      unchanged++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diffLines.push(`- ${a[i]}`);
      removals++;
      i++;
    } else {
      diffLines.push(`+ ${b[j]}`);
      additions++;
      j++;
    }
  }
  while (i < m) {
    diffLines.push(`- ${a[i++]}`);
    removals++;
  }
  while (j < n) {
    diffLines.push(`+ ${b[j++]}`);
    additions++;
  }

  const summary = `  ${additions} additions, ${removals} removals, ${unchanged} unchanged`;
  return {
    changed: additions > 0 || removals > 0,
    additions,
    removals,
    unchanged,
    diffText: diffLines.length > 0 ? `${diffLines.join('\n')}\n${summary}` : summary
  };
}

/* --------------------------------------------------------------------------
   2. Pixel PNG Visual Diff & Conditional Screenshot Deduplicator
   -------------------------------------------------------------------------- */

function dataUrlToBuffer(dataUrlOrBase64: string): Buffer {
  const clean = dataUrlOrBase64.replace(/^data:image\/\w+;base64,/, '');
  return Buffer.from(clean, 'base64');
}

export class ScreenshotDiffManager {
  private lastCaptures = new Map<string, { pngBuffer: Buffer; revision: number }>();

  public evaluateCapture(scopeKey: string, currentDataUrl: string, ifChanged = false, threshold = 0.01) {
    const currentBuf = dataUrlToBuffer(currentDataUrl);
    const prev = this.lastCaptures.get(scopeKey);

    if (!prev) {
      this.lastCaptures.set(scopeKey, { pngBuffer: currentBuf, revision: 1 });
      return {
        changed: true,
        revision: 1,
        pixelChangeRatio: 1,
        threshold
      };
    }

    if (!ifChanged) {
      const nextRev = prev.revision + 1;
      this.lastCaptures.set(scopeKey, { pngBuffer: currentBuf, revision: nextRev });
      return {
        changed: true,
        revision: nextRev,
        pixelChangeRatio: null,
        threshold
      };
    }

    const cmp = comparePngBuffers(prev.pngBuffer, currentBuf, 0.05, false);
    if (cmp.dimensionMismatch || cmp.mismatchRatio > threshold) {
      const nextRev = prev.revision + 1;
      this.lastCaptures.set(scopeKey, { pngBuffer: currentBuf, revision: nextRev });
      return {
        changed: true,
        revision: nextRev,
        pixelChangeRatio: Number(cmp.mismatchRatio.toFixed(5)),
        threshold
      };
    }

    return {
      changed: false,
      revision: prev.revision,
      pixelChangeRatio: Number(cmp.mismatchRatio.toFixed(5)),
      threshold
    };
  }

  public diffAgainstBaseline(
    scopeKey: string,
    currentDataUrl: string,
    options: { baselinePath?: string; outputPath?: string; colorThreshold?: number } = {}
  ) {
    const currentBuf = dataUrlToBuffer(currentDataUrl);
    let baselineBuf: Buffer | undefined;

    if (options.baselinePath) {
      const resolved = path.resolve(options.baselinePath);
      if (!fs.existsSync(resolved)) {
        throw new Error(`file_not_found: Baseline screenshot not found at ${resolved}`);
      }
      baselineBuf = fs.readFileSync(resolved);
    } else {
      baselineBuf = this.lastCaptures.get(scopeKey)?.pngBuffer;
      if (!baselineBuf) {
        throw new Error('no_baseline: Capture a screenshot first or specify baselinePath.');
      }
    }

    const cmp = comparePngBuffers(baselineBuf, currentBuf, options.colorThreshold ?? 0.1, true);
    this.lastCaptures.set(scopeKey, { pngBuffer: currentBuf, revision: (this.lastCaptures.get(scopeKey)?.revision || 0) + 1 });

    if (cmp.dimensionMismatch) {
      return {
        changed: true,
        dimensionMismatch: true,
        baselineDimensions: cmp.baselineDimensions,
        currentDimensions: cmp.currentDimensions,
        changedPixels: cmp.totalPixels,
        totalPixels: cmp.totalPixels,
        mismatchPercentage: 100
      };
    }

    const outPath =
      options.outputPath
        ? path.resolve(options.outputPath)
        : path.join(os.tmpdir(), `opengravity-diff-${Date.now()}.png`);

    if (cmp.diffPngBuffer) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, cmp.diffPngBuffer);
    }

    return {
      changed: cmp.changedPixels > 0,
      dimensionMismatch: false,
      changedPixels: cmp.changedPixels,
      totalPixels: cmp.totalPixels,
      mismatchPercentage: Number((cmp.mismatchRatio * 100).toFixed(3)),
      outputPath: outPath,
      diffDataUrl: cmp.diffPngBuffer ? `data:image/png;base64,${cmp.diffPngBuffer.toString('base64')}` : undefined
    };
  }
}

export function comparePngBuffers(
  baseBuf: Buffer,
  currBuf: Buffer,
  colorThreshold = 0.1,
  buildDiffImage = true
) {
  const imgA = PNG.sync.read(baseBuf);
  const imgB = PNG.sync.read(currBuf);

  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    return {
      dimensionMismatch: true,
      baselineDimensions: { width: imgA.width, height: imgA.height },
      currentDimensions: { width: imgB.width, height: imgB.height },
      changedPixels: imgB.width * imgB.height,
      totalPixels: imgB.width * imgB.height,
      mismatchRatio: 1,
      diffPngBuffer: undefined
    };
  }

  const totalPixels = imgA.width * imgA.height;
  const maxDist = 255 * Math.sqrt(3) * Math.max(0.001, Math.min(1, colorThreshold));
  const diffImg = buildDiffImage ? new PNG({ width: imgA.width, height: imgA.height }) : null;
  let changedPixels = 0;

  for (let i = 0; i < imgA.data.length; i += 4) {
    const rA = imgA.data[i];
    const gA = imgA.data[i + 1];
    const bA = imgA.data[i + 2];
    const aA = imgA.data[i + 3];

    const rB = imgB.data[i];
    const gB = imgB.data[i + 1];
    const bB = imgB.data[i + 2];
    const aB = imgB.data[i + 3];

    const dr = rA - rB;
    const dg = gA - gB;
    const db = bA - bB;
    const da = aA - aB;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db + da * da);

    if (dist > maxDist) {
      changedPixels++;
      if (diffImg) {
        diffImg.data[i] = 244;
        diffImg.data[i + 1] = 63;
        diffImg.data[i + 2] = 94;
        diffImg.data[i + 3] = 255;
      }
    } else if (diffImg) {
      const luma = Math.round(0.299 * rB + 0.587 * gB + 0.114 * bB);
      diffImg.data[i] = luma;
      diffImg.data[i + 1] = luma;
      diffImg.data[i + 2] = luma;
      diffImg.data[i + 3] = 95;
    }
  }

  return {
    dimensionMismatch: false,
    changedPixels,
    totalPixels,
    mismatchRatio: totalPixels > 0 ? changedPixels / totalPixels : 0,
    diffPngBuffer: diffImg ? PNG.sync.write(diffImg) : undefined
  };
}

/* --------------------------------------------------------------------------
   3. Zero-Browser HTTP Markdown & llms.txt Fast Reader
   -------------------------------------------------------------------------- */

export async function readUrlMarkdown(params: {
  url: string;
  llms?: 'index' | 'full';
  outline?: boolean;
  filter?: string;
  timeoutMs?: number;
  allowedDomains?: string[];
}) {
  if (!params.url) {
    throw new Error('READ_URL_MARKDOWN requires a url parameter.');
  }

  const normalizedUrl = params.url.includes('://') ? params.url : `https://${params.url}`;
  if (!isDomainAllowed(normalizedUrl, params.allowedDomains)) {
    throw new Error(`URL blocked by allowedDomains containment: ${normalizedUrl}`);
  }

  const timeoutMs = params.timeoutMs || 12000;
  const parsedUrl = new URL(normalizedUrl);

  const fetchText = async (target: string, acceptMarkdown = true): Promise<{ ok: boolean; status: number; contentType: string; text: string; finalUrl: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(target, {
        headers: {
          Accept: acceptMarkdown
            ? 'text/markdown, text/plain;q=0.95, text/html;q=0.8'
            : 'text/plain, text/markdown, */*;q=0.5',
          'User-Agent': 'OpenGravity-Agent-Reader/4.0'
        },
        signal: controller.signal
      });
      const text = await res.text();
      return {
        ok: res.ok,
        status: res.status,
        contentType: (res.headers.get('content-type') || '').toLowerCase(),
        text,
        finalUrl: res.url || target
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let sourceType: 'llms.txt' | 'markdown' | 'html-converted' = 'html-converted';
  let markdown = '';
  let resolvedUrl = normalizedUrl;

  // 1. Explicit llms.txt mode or ancestor discovery
  if (params.llms === 'index' || params.llms === 'full') {
    const fileName = params.llms === 'full' ? 'llms-full.txt' : 'llms.txt';
    const candidate = `${parsedUrl.origin}/${fileName}`;
    const res = await fetchText(candidate, false).catch(() => null);
    if (res && res.ok && !res.contentType.includes('text/html')) {
      markdown = res.text;
      resolvedUrl = res.finalUrl;
      sourceType = 'llms.txt';
    }
  }

  // 2. Fetch primary URL preferring Markdown
  if (!markdown) {
    const primary = await fetchText(normalizedUrl, true);
    resolvedUrl = primary.finalUrl;
    if (primary.contentType.includes('markdown') || primary.contentType.includes('text/plain') || normalizedUrl.endsWith('.md')) {
      markdown = primary.text;
      sourceType = 'markdown';
    } else {
      // Probe .md companion URL (common on Next.js / Fumadocs / Mintlify / Docusaurus docs)
      if (!parsedUrl.pathname.endsWith('/') && !parsedUrl.pathname.endsWith('.html')) {
        const mdCompanion = await fetchText(`${parsedUrl.origin}${parsedUrl.pathname}.md`, false).catch(() => null);
        if (mdCompanion && mdCompanion.ok && !mdCompanion.contentType.includes('text/html') && mdCompanion.text.length > 40) {
          markdown = mdCompanion.text;
          resolvedUrl = mdCompanion.finalUrl;
          sourceType = 'markdown';
        }
      }
      if (!markdown) {
        markdown = htmlToCleanMarkdown(primary.text, resolvedUrl);
        sourceType = 'html-converted';
      }
    }
  }

  if (params.outline) {
    const headings = markdown
      .split(/\r?\n/)
      .filter((line) => /^#{1,6}\s+/.test(line));
    markdown = headings.join('\n');
  } else if (params.filter) {
    markdown = filterMarkdownSections(markdown, params.filter);
  }

  return {
    url: resolvedUrl,
    sourceType,
    characterCount: markdown.length,
    content: markdown
  };
}

export function htmlToCleanMarkdown(html: string, baseUrl?: string): string {
  let cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|iframe|template)[^>]*>[\s\S]*?<\/\1>/gi, '');

  const titleMatch = cleaned.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  // Prefer <main> or <article> if present to strip chrome/footer noise
  const mainMatch = cleaned.match(/<(main|article)[^>]*>([\s\S]*?)<\/\1>/i);
  if (mainMatch && mainMatch[2].length > 200) {
    cleaned = mainMatch[2];
  } else {
    cleaned = cleaned.replace(/<(nav|footer|aside)[^>]*>[\s\S]*?<\/\1>/gi, '');
  }

  cleaned = cleaned
    .replace(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_m, code) => `\n\`\`\`\n${decodeHtmlEntities(stripTags(code)).trim()}\n\`\`\`\n`)
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_m, code) => `\`${decodeHtmlEntities(stripTags(code)).trim()}\``)
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lvl, text) => `\n\n${'#'.repeat(Number(lvl))} ${decodeHtmlEntities(stripTags(text)).replace(/\s+/g, ' ').trim()}\n`)
    .replace(/<a[^>]*href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
      const cleanLabel = decodeHtmlEntities(stripTags(label)).replace(/\s+/g, ' ').trim();
      if (!cleanLabel) return '';
      let resolvedHref = href;
      if (baseUrl && !href.startsWith('http') && !href.startsWith('#') && !href.startsWith('mailto:')) {
        try {
          resolvedHref = new URL(href, baseUrl).href;
        } catch (_) {}
      }
      return `[${cleanLabel}](${resolvedHref})`;
    })
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, item) => `\n- ${decodeHtmlEntities(stripTags(item)).replace(/\s+/g, ' ').trim()}`)
    .replace(/<\/(p|div|section|tr|blockquote)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n');

  const plain = decodeHtmlEntities(stripTags(cleaned))
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return title && !plain.startsWith(`# ${title}`) ? `# ${title}\n\n${plain}` : plain;
}

function stripTags(s: string): string {
  return s.replace(/<[^>]+>/g, '');
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

function filterMarkdownSections(markdown: string, query: string): string {
  const q = query.toLowerCase();
  const lines = markdown.split(/\r?\n/);
  const sections: { heading: string; body: string[] }[] = [];
  let current = { heading: '', body: [] as string[] };

  for (const line of lines) {
    if (/^#{1,6}\s+/.test(line)) {
      if (current.heading || current.body.length > 0) {
        sections.push(current);
      }
      current = { heading: line, body: [] };
    } else {
      current.body.push(line);
    }
  }
  if (current.heading || current.body.length > 0) {
    sections.push(current);
  }

  const matched = sections.filter(
    (s) => s.heading.toLowerCase().includes(q) || s.body.join('\n').toLowerCase().includes(q)
  );
  return matched.map((s) => (s.heading ? `${s.heading}\n${s.body.join('\n')}` : s.body.join('\n'))).join('\n\n').trim();
}
