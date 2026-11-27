import { describe, expect, it } from 'vitest';
import { parseTasklistCsv } from '../src/process.js';

describe('parseTasklistCsv', () => {
  it('extracts image names', () => {
    const out = '"System Idle Process","0","Services","0","8 K"\r\n"DayZ_x64.exe","4242","Console","1","6.123.456 K"\r\n';
    expect(parseTasklistCsv(out)).toEqual(['system idle process', 'dayz_x64.exe']);
  });
});
