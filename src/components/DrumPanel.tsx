// Panneau de sélection du fût : type, diamètre, tirants, peau, cibles, presets personnels.
import { useState } from "react";
import type { DrumType } from "../dsp/ranges";
import { LIMITS } from "../lib/prefs";
import { DEFAULT_DIAMETER, defaultLugs, defaultTargets, HEAD_LABEL, TYPE_LABEL, type Drum, type Head, type UserPreset } from "../lib/presets";
import { Stepper } from "./Stepper";

interface Props {
  drum: Drum;
  presets: UserPreset[];
  onChange: (d: Drum) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  onClose: () => void;
}

const TYPES: DrumType[] = ["snare", "tom", "floor", "kick"];
const HEADS: Head[] = ["batter", "reso"];

export function DrumPanel({ drum, presets, onChange, onSavePreset, onDeletePreset, onClose }: Props) {
  const [name, setName] = useState("");
  // Changer le type, le diamètre ou la peau repart des cibles par défaut (préremplissage par preset).
  const withDefaults = (d: Drum): Drum => ({ ...d, ...defaultTargets(d.type, d.diameter, d.head) });

  return (
    <div className="dp-backdrop" role="dialog" aria-modal="true" aria-label="Choix du fût">
      <div className="dp-sheet">
        <div className="dp-head">
          <span className="dp-title">Fût</span>
          <button type="button" className="dp-ok" onClick={onClose}>
            OK
          </button>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Type</span>
          </div>
          <div className="pills">
            {TYPES.map((t) => (
              <button
                key={t}
                type="button"
                className={"pill" + (drum.type === t ? " on" : "")}
                aria-pressed={drum.type === t}
                onClick={() => {
                  const diameter = DEFAULT_DIAMETER[t];
                  onChange(withDefaults({ ...drum, type: t, diameter, lugs: defaultLugs(t, diameter) }));
                }}
              >
                {TYPE_LABEL[t]}
              </button>
            ))}
          </div>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Diamètre</span>
            <span className="set-value">{drum.diameter}"</span>
          </div>
          <Stepper label="Diamètre" value={drum.diameter} min={LIMITS.diameter[0]} max={LIMITS.diameter[1]} small={1} unit={'"'} onChange={(v) => onChange(withDefaults({ ...drum, diameter: v }))} />
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Nombre de tirants</span>
            <span className="set-value">{drum.lugs}</span>
          </div>
          <Stepper label="Tirants" value={drum.lugs} min={LIMITS.lugs[0]} max={LIMITS.lugs[1]} small={1} big={2} onChange={(v) => onChange({ ...drum, lugs: v })} />
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Peau</span>
          </div>
          <div className="pills">
            {HEADS.map((h) => (
              <button key={h} type="button" className={"pill" + (drum.head === h ? " on" : "")} aria-pressed={drum.head === h} onClick={() => onChange(withDefaults({ ...drum, head: h }))}>
                {HEAD_LABEL[h]}
              </button>
            ))}
          </div>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Cible center pitch</span>
            <span className="set-value">{drum.targetCenter.toFixed(0)} Hz</span>
          </div>
          <Stepper label="Cible center" value={drum.targetCenter} min={LIMITS.target[0]} max={LIMITS.target[1]} small={1} big={10} onChange={(v) => onChange({ ...drum, targetCenter: v })} />
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Cible lug pitch</span>
            <span className="set-value">{drum.targetLug.toFixed(0)} Hz</span>
          </div>
          <Stepper label="Cible lug" value={drum.targetLug} min={LIMITS.target[0]} max={LIMITS.target[1]} small={1} big={10} onChange={(v) => onChange({ ...drum, targetLug: v })} />
          <p className="set-note">Valeurs par défaut indicatives, à ajuster à votre son.</p>
          <button type="button" className="pill" onClick={() => onChange(withDefaults(drum))}>
            Revenir aux cibles par défaut
          </button>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Mes presets</span>
            <span className="set-value">{presets.length}</span>
          </div>
          {presets.length === 0 && <p className="set-note">Aucun preset enregistré.</p>}
          <ul className="dp-presets">
            {presets.map((p) => (
              <li key={p.id} className="dp-preset">
                <button type="button" className="dp-preset-load" onClick={() => onChange(p.drum)}>
                  <span className="dp-preset-name">{p.name}</span>
                  <span className="dp-preset-sub">
                    {TYPE_LABEL[p.drum.type]} {p.drum.diameter}" · {p.drum.lugs} tirants · {p.drum.targetCenter} Hz center · {p.drum.targetLug} Hz lug
                  </span>
                </button>
                <button type="button" className="dp-preset-del" aria-label={`Supprimer ${p.name}`} onClick={() => onDeletePreset(p.id)}>
                  Suppr.
                </button>
              </li>
            ))}
          </ul>
          <div className="dp-save">
            <input
              className="dp-save-input"
              value={name}
              maxLength={60}
              placeholder="ex. Snare 14 Ludwig"
              aria-label="Nom du preset"
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="button"
              className="pill on"
              disabled={!name.trim()}
              onClick={() => {
                onSavePreset(name.trim());
                setName("");
              }}
            >
              Enregistrer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
