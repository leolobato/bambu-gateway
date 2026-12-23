import { CloudSection } from '@/components/settings/cloud-section';
import { PrintersSection } from '@/components/settings/printers-section';
import { PushSection } from '@/components/settings/push-section';
import { AdvancedSection } from '@/components/settings/advanced-section';
import { AboutSection } from '@/components/settings/about-section';

export default function SettingsRoute() {
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-[28px] font-extrabold tracking-tight text-white">Settings</h1>
      </header>
      <CloudSection />
      <PrintersSection />
      <PushSection />
      <AdvancedSection />
      <AboutSection />
    </div>
  );
}
