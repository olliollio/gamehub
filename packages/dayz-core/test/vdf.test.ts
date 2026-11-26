import { describe, expect, it } from 'vitest';
import { parseVdf } from '../src/vdf.js';

describe('parseVdf', () => {
  it('handles inline braces, escapes, comments and keeps numbers as strings', () => {
    const parsed = parseVdf(`// comment
"libraryfolders"
{
  "0" { "path" "D:\\\\Steam" "contentid" "-5736723216642883627" "apps" { "221100" "33337688237" } }
  unquoted value [$WIN32]
}`);
    expect(parsed).toEqual({
      libraryfolders: {
        '0': { path: 'D:\\Steam', contentid: '-5736723216642883627', apps: { '221100': '33337688237' } },
        unquoted: 'value',
      },
    });
  });

  it('returns null for truncated files', () => {
    expect(parseVdf('"a" { "b" { "c" "d" }')).toBeNull();
    expect(parseVdf('"a" "b" }')).toBeNull();
  });
});
