import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FolderOpen, LoaderCircle, Play, Plus, RefreshCw, Search, Square, Volume2 } from 'lucide-react';
import {
  parseAudioPadResult,
  readAudioPadSoundboards,
  setAudioPadSoundboardPitch,
} from '../lib/audioPad';

function Soundboard({ active = true }) {
  const embedded = typeof window.getTabs === 'function';
  const [tabs, setTabs] = useState([]);
  const [activeTabId, setActiveTabId] = useState(null);
  const [playing, setPlaying] = useState([]);
  const [query, setQuery] = useState('');
  const [myinstantsQuery, setMyinstantsQuery] = useState('');
  const [myinstantsResults, setMyinstantsResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const [activeSound, setActiveSound] = useState(null);
  const [error, setError] = useState(null);
  const [settings, setSettings] = useState(null);

  const refresh = useCallback(async () => {
    if (!embedded) return;
    try {
      const [nextTabs, nextSettings, nextPlaying] = await Promise.all([
        readAudioPadSoundboards(),
        window.getSettings(),
        window.getPlayingSounds?.() ?? [],
      ]);
      setTabs(nextTabs);
      setSettings(nextSettings);
      setPlaying(nextPlaying || []);
      setActiveTabId((current) => (nextTabs.some((tab) => tab.id === current)
        ? current
        : nextTabs[0]?.id ?? null));
    } catch (err) {
      setError(err.message || 'Could not load soundboards.');
    }
  }, [embedded]);

  useEffect(() => {
    if (!embedded || !active) return undefined;
    refresh();
    const refreshInterval = window.setInterval(refresh, 1200);
    return () => window.clearInterval(refreshInterval);
  }, [active, embedded, refresh]);

  useEffect(() => {
    const update = (event) => {
      const next = event.detail;
      if (!next) return;
      setPlaying((current) => {
        const index = current.findIndex((item) => item.id === next.id || item.sound?.id === next.sound?.id);
        if (index < 0) return [...current, next];
        const copy = [...current];
        copy[index] = next;
        return copy;
      });
    };
    const finish = (event) => {
      const finished = event.detail;
      setPlaying((current) => current.filter((item) => item.id !== finished?.id));
    };
    window.addEventListener('voicepad:sound-played', update);
    window.addEventListener('voicepad:sound-progress', update);
    window.addEventListener('voicepad:sound-finished', finish);
    return () => {
      window.removeEventListener('voicepad:sound-played', update);
      window.removeEventListener('voicepad:sound-progress', update);
      window.removeEventListener('voicepad:sound-finished', finish);
    };
  }, []);

  const activeTab = tabs.find((tab) => tab.id === activeTabId) || null;
  const sounds = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return (activeTab?.sounds || []).filter((sound) => !needle || sound.name.toLocaleLowerCase().includes(needle));
  }, [activeTab, query]);

  const updatePitch = async (value) => {
    const pitch = Math.max(-12, Math.min(12, Number(value) || 0));
    try {
      await setAudioPadSoundboardPitch(pitch);
      setSettings((current) => ({ ...current, soundboardPitchSemitones: pitch }));
    } catch (err) {
      setError(err.message || 'Could not update soundboard pitch.');
    }
  };

  const addFolder = async () => {
    setError(null);
    try {
      await window.addTab?.();
      await refresh();
    } catch (err) {
      setError(err.message || 'Could not add the sound folder.');
    }
  };

  const play = async (sound) => {
    setError(null);
    try {
      const next = await window.playSound?.(sound.id);
      if (next) setPlaying((current) => [...current.filter((item) => item.id !== next.id), next]);
    } catch (err) {
      setError(err.message || `Could not play ${sound.name}.`);
    }
  };

  const stopAll = async () => {
    try {
      await window.stopSounds?.();
      setPlaying([]);
    } catch (err) {
      setError(err.message || 'Could not stop the soundboard.');
    }
  };

  const searchMyinstants = async (event) => {
    event.preventDefault();
    if (!myinstantsQuery.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = parseAudioPadResult(await window.searchMyinstants?.(myinstantsQuery.trim()));
      if (result?.error) throw new Error(result.error);
      setMyinstantsResults(result?.results || []);
    } catch (err) {
      setError(err.message || 'Myinstants search failed.');
    } finally {
      setBusy(false);
    }
  };

  const importMyinstants = async (item) => {
    if (!activeTab) return;
    setBusy(true);
    setError(null);
    try {
      const result = parseAudioPadResult(await window.downloadMyinstantsSound?.(
        item.audioUrl, item.pageUrl, item.title, activeTab.id,
      ));
      if (result?.error) throw new Error(result.error);
      await window.refreshTab?.(activeTab.id);
      await refresh();
    } catch (err) {
      setError(err.message || 'Could not add that sound.');
    } finally {
      setBusy(false);
    }
  };

  const previewMyinstants = async (item) => {
    try {
      activeSound?.pause();
      const audio = new Audio(item.audioUrl);
      setActiveSound(audio);
      await audio.play();
    } catch {
      setError('Preview could not start.');
    }
  };

  const changePitchTarget = async (value) => {
    if (!settings || typeof window.changeSettings !== 'function') return;
    const next = await window.changeSettings({ ...settings, pitchTargetVoice: value === 'voice' });
    setSettings(next || { ...settings, pitchTargetVoice: value === 'voice' });
  };

  if (!embedded) {
    return (
      <section className="panel mx-auto max-w-3xl p-6">
        <h2 className="panel-title">Soundboard runs in VoicePad</h2>
        <p className="mt-2 text-sm text-fg-subtle">Open the VoicePad desktop app to play clips into your chat microphone.</p>
      </section>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in-up">
      <section className="panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="panel-kicker">Soundboard</p>
            <h2 className="panel-title">Play a sound into chat</h2>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={refresh} className="chip-button inline-flex items-center gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
            </button>
            <button
              type="button"
              onClick={stopAll}
              disabled={playing.length === 0}
              data-tone="danger"
              className="frost-control inline-flex min-h-9 items-center gap-1.5 px-3 text-xs font-medium disabled:opacity-50"
            >
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" /> Stop all
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTabId(tab.id)}
              aria-pressed={tab.id === activeTabId}
              className={`frost-control min-h-9 px-3 text-xs font-medium ${tab.id === activeTabId ? 'text-fg' : 'text-fg-muted'}`}
            >
              {tab.name}
            </button>
          ))}
          <button type="button" onClick={addFolder} className="chip-button inline-flex items-center gap-1.5">
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" /> Add sound folder
          </button>
        </div>

        {activeTab ? (
          <>
            <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-line pt-4">
              <label className="min-w-52 flex-1 text-xs font-medium text-fg-muted">
                Find a sound
                <span className="relative mt-2 block">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint" aria-hidden="true" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search this board"
                    className="w-full rounded-lg border border-line-strong bg-input py-2.5 pl-9 pr-3 text-sm text-fg placeholder:text-fg-faint"
                  />
                </span>
              </label>
              <label className="w-52 text-xs font-medium text-fg-muted">
                Soundboard pitch <span className="ml-1 font-mono text-fg-secondary">{settings?.soundboardPitchSemitones ?? 0} st</span>
                <input
                  type="range" min="-12" max="12" step="1"
                  value={settings?.soundboardPitchSemitones ?? 0}
                  onChange={(event) => updatePitch(event.target.value)}
                  className="mt-2 w-full"
                />
              </label>
              <label className="flex items-center gap-2 text-xs text-fg-muted">
                Numpad controls affect
                <select
                  value={settings?.pitchTargetVoice ? 'voice' : 'soundboard'}
                  onChange={(event) => changePitchTarget(event.target.value)}
                  className="rounded-lg border border-line-strong bg-input px-2 py-2 text-xs text-fg"
                >
                  <option value="soundboard">Soundboard</option>
                  <option value="voice">Voice</option>
                </select>
              </label>
            </div>
            <p className="mt-2 text-[11px] text-fg-faint">Numpad − / + changes one semitone. Numpad * resets. Numpad . stops all sounds.</p>

            {sounds.length > 0 ? (
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {sounds.map((sound) => {
                  const isPlaying = playing.some((item) => item.sound?.id === sound.id);
                  return (
                    <button
                      key={sound.id}
                      type="button"
                      onClick={() => play(sound)}
                      title={sound.name}
                      className={`frost-control group flex min-h-24 flex-col items-start justify-between gap-3 p-3 text-left ${isPlaying ? 'border-ok-line bg-ok-bg' : ''}`}
                    >
                      <span className="line-clamp-2 text-sm font-medium text-fg">{sound.name}</span>
                      <span className="flex w-full items-center justify-between text-xs text-fg-muted">
                        <span>{isPlaying ? 'Playing' : 'Play'}</span>
                        {isPlaying ? <Volume2 className="h-4 w-4 text-ok-fg" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mt-4 rounded-lg border border-dashed border-line-strong px-4 py-8 text-center">
                <p className="text-sm font-medium text-fg">No sounds found on this board.</p>
                <p className="mt-1 text-xs text-fg-subtle">Add a folder of MP3, WAV, or FLAC files, or search Myinstants below.</p>
              </div>
            )}
          </>
        ) : (
          <div className="mt-4 rounded-lg border border-dashed border-line-strong px-4 py-8 text-center">
            <p className="text-sm font-medium text-fg">Add a sound folder to get started.</p>
            <p className="mt-1 text-xs text-fg-subtle">VoicePad watches that folder and shows its sounds here.</p>
            <button onClick={addFolder} type="button" className="frost-control mt-4 min-h-9 px-4 text-xs font-semibold">
              Choose sound folder
            </button>
          </div>
        )}
      </section>

      <section className="panel p-5">
        <div>
          <p className="panel-kicker">Sound library</p>
          <h2 className="panel-title">Find sounds on Myinstants</h2>
        </div>
        <form onSubmit={searchMyinstants} className="mt-3 flex flex-wrap gap-2">
          <input
            value={myinstantsQuery}
            onChange={(event) => setMyinstantsQuery(event.target.value)}
            placeholder="Search a sound (e.g. applause)"
            aria-label="Search Myinstants"
            className="min-w-56 flex-1 rounded-lg border border-line-strong bg-input px-3 py-2.5 text-sm text-fg placeholder:text-fg-faint"
          />
          <button type="submit" disabled={busy || !myinstantsQuery.trim()} className="frost-control inline-flex min-h-10 items-center gap-2 px-4 text-sm font-semibold disabled:opacity-50">
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
            Search
          </button>
        </form>
        {error && <p className="mt-3 text-xs text-danger-fg" role="alert">{error}</p>}
        {myinstantsResults.length > 0 && (
          <div className="mt-3 divide-y divide-line rounded-lg border border-line">
            {myinstantsResults.map((item) => (
              <div key={item.audioUrl} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="min-w-0 truncate text-sm text-fg">{item.title}</span>
                <div className="flex flex-shrink-0 items-center gap-2">
                  <button type="button" onClick={() => previewMyinstants(item)} className="chip-button inline-flex items-center gap-1.5">
                    <Play className="h-3.5 w-3.5" aria-hidden="true" /> Preview
                  </button>
                  <button type="button" onClick={() => importMyinstants(item)} disabled={busy || !activeTab} className="chip-button inline-flex items-center gap-1.5 disabled:opacity-50">
                    <Download className="h-3.5 w-3.5" aria-hidden="true" /> Add
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {myinstantsResults.length > 0 && !activeTab && (
          <p className="mt-2 text-xs text-warn-fg">Choose or add a sound folder before importing.</p>
        )}
      </section>
    </div>
  );
}

export default Soundboard;
