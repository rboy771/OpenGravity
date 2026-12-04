/**
 * OpenGravity Server v4.0 - DOM Formatting Utilities
 */

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InteractiveElement {
  elementId: string;
  ref?: string;
  index?: number;
  tagName: string;
  type: string;
  role?: string;
  placeholder?: string;
  name?: string;
  id?: string;
  value?: string;
  innerText?: string;
  labelText?: string;
  ariaLabel?: string;
  inViewport?: boolean;
  frameId?: number;
  bounds: BoundingBox;
}

export function formatDomSummary(elements: InteractiveElement[]): string {
  if (!elements || elements.length === 0) {
    return 'No interactive elements found matching query.';
  }

  return elements
    .map((el) => {
      const shortRef = el.ref || el.elementId.replace(/^og_(?:f\d+_)?el_/, '@e');
      const attrs: string[] = [];
      if (el.id) attrs.push(`id="#${el.id}"`);
      if (el.name) attrs.push(`name="${el.name}"`);
      if (el.labelText) attrs.push(`label="${el.labelText}"`);
      else if (el.ariaLabel) attrs.push(`aria="${el.ariaLabel}"`);
      if (el.placeholder) attrs.push(`placeholder="${el.placeholder}"`);
      if (el.value) attrs.push(`val="${el.value}"`);
      if (el.bounds) attrs.push(`pos=(${el.bounds.x},${el.bounds.y} ${el.bounds.width}x${el.bounds.height})`);
      if (el.frameId && el.frameId !== 0) attrs.push(`frame=${el.frameId}`);

      const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
      return `${shortRef} [${el.elementId}] <${el.tagName} type="${el.type}"${attrStr}>`;
    })
    .join('\n');
}
