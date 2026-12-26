import { useEffect, useState, type ReactNode } from 'react';

// Opens when custom settings appear, but stays open when the last one is reset
// so the section doesn't collapse under the user.
export function SettingsDetails({
  hasCustomSettings,
  children,
}: {
  hasCustomSettings: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(hasCustomSettings);
  useEffect(() => {
    if (hasCustomSettings) setOpen(true);
  }, [hasCustomSettings]);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      {children}
    </details>
  );
}
