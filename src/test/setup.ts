import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// Lazy screens import their chunk on first use; under coverage, with every file running at once,
// that can pass the 1 s default of findBy* and waitFor.
configure({ asyncUtilTimeout: 3000 });

// Vitest globals are disabled, so Testing Library cannot register cleanup automatically.
afterEach(() => {
  cleanup();
});
