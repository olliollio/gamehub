import { readFileSync } from 'node:fs';

/**
 * Valve KeyValues (VDF/ACF) reader. Own tokenizer instead of a library because
 * Steam's files need tolerant parsing (inline braces, comments, `[$WIN32]`
 * conditionals) and every value must stay a string: ids and sizes exceed 2^53.
 */
export type VdfObject = { [key: string]: VdfValue };
export type VdfValue = string | VdfObject;

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"' };

function* tokenize(src: string): Generator<string | { brace: '{' | '}' }> {
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      i++;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '{' || c === '}') {
      yield { brace: c };
      i++;
    } else if (c === '[') {
      // platform conditional like [$WIN32] – ignored
      while (i < src.length && src[i] !== ']') i++;
      i++;
    } else if (c === '"') {
      let out = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length) {
          const next = src[i + 1]!;
          out += ESCAPES[next] ?? `\\${next}`;
          i += 2;
        } else {
          out += src[i++];
        }
      }
      i++;
      yield out;
    } else {
      let out = '';
      while (i < src.length && !/[\s{}"]/.test(src[i]!)) out += src[i++];
      yield out;
    }
  }
}

/** Parses a VDF document. Returns null for malformed input instead of throwing (Steam rewrites these files while running). */
export function parseVdf(content: string): VdfObject | null {
  const root: VdfObject = {};
  const stack: VdfObject[] = [root];
  let pendingKey: string | null = null;

  for (const token of tokenize(content)) {
    const current = stack[stack.length - 1]!;
    if (typeof token === 'string') {
      if (pendingKey === null) {
        pendingKey = token;
      } else {
        current[pendingKey] = token;
        pendingKey = null;
      }
    } else if (token.brace === '{') {
      if (pendingKey === null) return null;
      const child: VdfObject = {};
      current[pendingKey] = child;
      stack.push(child);
      pendingKey = null;
    } else {
      if (stack.length === 1 || pendingKey !== null) return null;
      stack.pop();
    }
  }
  return stack.length === 1 && pendingKey === null ? root : null;
}

export function readVdf(filePath: string): VdfObject | null {
  try {
    return parseVdf(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function isVdfObject(value: unknown): value is VdfObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Case-insensitive child lookup; Steam is inconsistent about key casing. */
export function vdfChild(obj: VdfObject | undefined, key: string): VdfValue | undefined {
  if (!obj) return undefined;
  if (key in obj) return obj[key];
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(obj)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

export function vdfObject(obj: VdfObject | undefined, key: string): VdfObject | undefined {
  const child = vdfChild(obj, key);
  return isVdfObject(child) ? child : undefined;
}

export function vdfString(obj: VdfObject | undefined, key: string): string | undefined {
  const child = vdfChild(obj, key);
  return typeof child === 'string' ? child : undefined;
}

export function vdfInt(obj: VdfObject | undefined, key: string): number {
  const raw = vdfString(obj, key);
  const n = raw === undefined ? NaN : Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : 0;
}
