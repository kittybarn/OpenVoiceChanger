import React, { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, LoaderCircle, Mic2, RefreshCw } from 'lucide-react';
import { configureAudioPadRoute, readAudioPadRoute } from '../lib/audioPad';

function AudioPadSetup({ onRouteChange }) {
  const [route, setRoute] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const next = await readAudioPadRoute();
      setRoute(next);
      onRouteChange?.(next);
    } catch (err) {
      setError(err.message || 'Could not read the Windows microphone.');
    }
  }, [onRouteChange]);

  useEffect(() => { refresh(); }, [refresh]);

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const elevated = await window.isElevated?.();
      if (elevated === false) {
        await window.restartAsAdmin?.();
        return;
      }
      const next = await configureAudioPadRoute();
      setRoute(next);
      onRouteChange?.(next);
    } catch (err) {
      setError(err.message || 'Could not connect the microphone.');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  if (!route?.available) return null;

  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-control">
            <Mic2 className="h-4 w-4 text-fg-secondary" aria-hidden="true" />
          </span>
          <div>
            <p className="panel-kicker">One-time setup</p>
            <h2 className="panel-title">Microphone connection</h2>
            <p className="mt-1 text-xs text-fg-subtle">
              VoicePad uses your Windows default microphone and keeps your speaker output unchanged.
            </p>
          </div>
        </div>
        <span className={`rounded border px-2.5 py-1 text-[11px] font-medium ${route.ready
          ? 'border-ok-line bg-ok-bg text-ok-fg'
          : 'border-warn-line bg-warn-bg text-warn-fg'}`}
        >
          {route.ready ? 'Connected' : route.cableInstalled ? 'Setup needed' : 'Cable needed'}
        </span>
      </div>

      <div className="mt-4 rounded-lg border border-line bg-raised px-3.5 py-3">
        <p className="text-xs font-medium text-fg">Windows default mic</p>
        <p className="mt-1 text-xs text-fg-subtle">{route.micName || 'No default microphone detected'}</p>
      </div>

      {!route.ready && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {route.cableInstalled ? (
            <button
              type="button"
              onClick={connect}
              disabled={busy || !route.micGuid}
              data-tone="primary"
              className="frost-control inline-flex min-h-10 items-center gap-2 px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
              {busy ? 'Connecting microphone…' : 'Connect my default mic'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => window.openUrl?.('https://vb-audio.com/Cable/')}
              className="frost-control inline-flex min-h-10 items-center gap-2 px-4 py-2 text-sm font-semibold"
            >
              Install one VB-Audio Cable
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={refresh} className="chip-button inline-flex items-center gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </button>
        </div>
      )}

      {route.ready && (
        <p className="mt-3 text-xs text-fg-subtle">
          In Discord or your game, choose <strong className="font-semibold text-fg">CABLE Output (VB-Audio Virtual Cable)</strong> as the microphone.
        </p>
      )}
      {error && <p className="mt-3 text-xs text-danger-fg" role="alert">{error}</p>}
    </section>
  );
}

export default AudioPadSetup;
