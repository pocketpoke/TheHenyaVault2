export const sampleMode = process.env.VAULT_SAMPLE_MODE === '1' ||
  (process.env.VAULT_SAMPLE_MODE !== '0' && process.env.NODE_ENV === 'development');
