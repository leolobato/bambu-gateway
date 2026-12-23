import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { SlicingProgressCard } from './slicing-progress-card';

test.each([null, 0, 46, 100])('exposes slicing progress of %s to Radix', (percent) => {
  render(
    <SlicingProgressCard
      title="Slicing…"
      statusLine="Generating walls"
      percent={percent}
      onCancel={() => {}}
    />,
  );

  const bar = screen.getByRole('progressbar', { name: 'Slicing…' });
  if (percent === null) {
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(bar).toHaveAttribute('data-state', 'indeterminate');
  } else {
    expect(bar).toHaveAttribute('aria-valuenow', String(percent));
    expect(bar).toHaveAttribute('data-state', percent === 100 ? 'complete' : 'loading');
    expect(bar.firstElementChild).toHaveStyle({ transform: `translateX(-${100 - percent}%)` });
  }
});
