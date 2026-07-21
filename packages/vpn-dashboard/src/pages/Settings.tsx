import { useState } from 'react';
import { motion } from 'framer-motion';
import { useVeilStore } from '../store';

export function Settings() {
  const {
    apiUrl, registryUrl, apiKey, killSwitch, dnsServer, updateSettings,
  } = useVeilStore();

  const [saved, setSaved] = useState(false);

  function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    updateSettings({
      apiUrl: (fd.get('apiUrl') as string).trim(),
      registryUrl: (fd.get('registryUrl') as string).trim(),
      apiKey: (fd.get('apiKey') as string).trim(),
      dnsServer: (fd.get('dnsServer') as string).trim(),
      killSwitch: fd.get('killSwitch') === 'on',
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18 }}
      className="p-6 max-w-lg"
    >
      <h1 className="text-lg font-semibold text-ctp-text mb-1">Settings</h1>
      <p className="text-xs text-ctp-subtext0 mb-6">Node daemon and network configuration</p>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Local daemon */}
        <Section title="Local Node Daemon">
          <Field label="API URL" hint="Address of your local vpn-node daemon">
            <input
              name="apiUrl"
              defaultValue={apiUrl}
              placeholder="http://localhost:51821"
              className="w-full"
            />
          </Field>
        </Section>

        {/* Registry */}
        <Section title="Node Registry">
          <Field label="Registry URL" hint="URL of the public Veil node registry">
            <input
              name="registryUrl"
              defaultValue={registryUrl}
              placeholder="https://registry.example.com"
              className="w-full"
            />
          </Field>
          <Field label="API Key" hint="Bearer token for registry authentication (optional)">
            <input
              name="apiKey"
              type="password"
              defaultValue={apiKey}
              placeholder="veil_key_…"
              className="w-full"
            />
          </Field>
        </Section>

        {/* Network */}
        <Section title="Network">
          <Field label="DNS Server" hint="DNS used when VPN is active">
            <input
              name="dnsServer"
              defaultValue={dnsServer}
              placeholder="1.1.1.1"
              className="w-full"
            />
          </Field>

          <div className="flex items-center justify-between py-2">
            <div>
              <div className="text-sm text-ctp-text">Kill Switch</div>
              <div className="text-xs text-ctp-subtext0">
                Block all traffic if the VPN connection drops
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                name="killSwitch"
                defaultChecked={killSwitch}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-ctp-surface1 rounded-full peer peer-checked:bg-ctp-green/70 peer-checked:border-ctp-green transition-all after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4" />
            </label>
          </div>
        </Section>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="submit"
            className="px-5 py-2.5 bg-ctp-green/20 text-ctp-green border border-ctp-green/40 rounded-lg text-sm font-medium hover:bg-ctp-green/30 transition-colors"
          >
            Save settings
          </button>
          {saved && (
            <span className="text-xs text-ctp-green">✓ Saved</span>
          )}
        </div>
      </form>
    </motion.div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-ctp-surface0 rounded-xl border border-ctp-surface1 p-5 space-y-4">
      <h2 className="text-xs font-semibold text-ctp-subtext0 uppercase tracking-widest">
        {title}
      </h2>
      {children}
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-sm text-ctp-text mb-1">{label}</label>
      {children}
      {hint && <p className="text-xs text-ctp-overlay0 mt-1">{hint}</p>}
    </div>
  );
}
