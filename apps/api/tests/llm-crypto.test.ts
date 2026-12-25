import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '../src/services/llm/crypto';

describe('BYOK AES-256-GCM', () => {
  it('round trips with authenticated ciphertext', () => {
    const encrypted = encryptSecret('sk-private-secret', '12345678901234567890123456789012');
    expect(encrypted).not.toContain('sk-private-secret');
    expect(decryptSecret(encrypted, '12345678901234567890123456789012')).toBe('sk-private-secret');
    expect(() => decryptSecret(encrypted, 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')).toThrow();
  });
});
