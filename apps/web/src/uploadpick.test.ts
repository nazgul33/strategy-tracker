import { describe, expect, test } from 'bun:test';

import { CAPTURE_MIMES, MAX_IMAGE_BYTES } from '@st/core';
import { fileSizeText, pickRefusal, refusalId } from './uploadpick';

describe('pickRefusal', () => {
  test('accepts the four image types up to 8 MB', () => {
    for (const type of CAPTURE_MIMES) expect(pickRefusal({ type, size: MAX_IMAGE_BYTES })).toBeNull();
  });

  test('refuses other types first', () => {
    for (const type of ['', 'image/heic', 'application/pdf']) {
      expect(pickRefusal({ type, size: 10 })).toBe('unsupported-image');
      expect(pickRefusal({ type, size: MAX_IMAGE_BYTES + 1 })).toBe('unsupported-image');
    }
  });

  test('refuses above 8 MB', () => {
    expect(pickRefusal({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 })).toBe('image-too-large');
  });
});

describe('fileSizeText', () => {
  test('KB below 1000 KB (rounded), one-decimal MB from there', () => {
    expect(fileSizeText(1023487)).toBe('999 KB');
    expect(fileSizeText(1023488)).toBe('1.0 MB');
    expect(fileSizeText(1048064)).toBe('1.0 MB');
    expect(fileSizeText(1048576)).toBe('1.0 MB');
  });

  test('KB below 1 MiB, one-decimal MB above', () => {
    expect(fileSizeText(412 * 1024)).toBe('412 KB');
    expect(fileSizeText(10)).toBe('1 KB');
    expect(fileSizeText(3 * 1048576 + 104858)).toBe('3.1 MB');
  });
});

describe('refusalId', () => {
  const file = (name: string, size: number, lastModified: number) => ({ name, size, lastModified });

  test('is the same for the same name, size and last-modified time', () => {
    expect(refusalId(file('a.pdf', 10, 5))).toBe(refusalId(file('a.pdf', 10, 5)));
  });

  test('differs when any of the three differs', () => {
    const base = refusalId(file('a.pdf', 10, 5));
    expect(refusalId(file('b.pdf', 10, 5))).not.toBe(base);
    expect(refusalId(file('a.pdf', 11, 5))).not.toBe(base);
    expect(refusalId(file('a.pdf', 10, 6))).not.toBe(base);
  });
});
