/**
 * Bundle entry for the Compose UI check.
 *
 * It mounts the real Compose page (not a copy) into a jsdom container with a
 * MemoryRouter, so the component's own effects and markup are what the check
 * asserts against.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { act } from 'react-dom/test-utils';
import Compose from '../client/src/pages/Compose.jsx';

export function mount(container, meta) {
  const root = createRoot(container);
  act(() => {
    root.render(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(Compose, { meta }),
      ),
    );
  });

  return {
    /** Let the 300ms preview debounce and its promise callbacks settle. */
    async settle(ms = 600) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
      });
    },
    unmount() {
      act(() => root.unmount());
    },
  };
}
