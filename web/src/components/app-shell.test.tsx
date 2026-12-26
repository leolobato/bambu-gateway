import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, test } from 'vitest';
import { AppShell } from './app-shell';

test('all five destinations stay keyboard reachable with one current page', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/settings']}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="*" element={<p>Page content</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

  const nav = within(screen.getByRole('navigation', { name: 'Main' }));
  const links = nav.getAllByRole('link');
  expect(links.map((link) => link.getAttribute('href'))).toEqual([
    '/', '/camera', '/print', '/jobs', '/settings',
  ]);
  expect(nav.getByRole('link', { current: 'page' })).toBe(links[4]);

  for (const link of links) {
    await user.tab();
    expect(link).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(nav.getByRole('link', { current: 'page' })).toBe(link);
  }
});
