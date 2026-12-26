import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { SettingsDetails } from './settings-details';

test('opens for custom settings and stays open when the last one is reset', () => {
  const ui = (custom: boolean) => (
    <SettingsDetails hasCustomSettings={custom}><summary>Settings</summary></SettingsDetails>
  );
  const { rerender } = render(ui(false));
  const details = screen.getByRole('group');
  expect(details).not.toHaveAttribute('open');
  rerender(ui(true));
  expect(details).toHaveAttribute('open');
  rerender(ui(false));
  expect(details).toHaveAttribute('open');
});
