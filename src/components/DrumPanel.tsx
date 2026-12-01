// Panneau de sélection du fût : type, diamètre, tirants, peau, cibles, presets personnels.
import { useState } from "react";
import type { DrumType } from "../dsp/ranges";
import { LIMITS } from "../lib/prefs";
import { defaultAllTargets, defaultTargets, fmtHz, frequencyTable, harmonicsLabel, HEAD_LABEL, TYPE_LABEL, TYPES, type Drum, type Targets, type UserPreset } from "../lib/presets";
import { Stepper } from "./Stepper";

interface Props {
  drum: Drum;
  presets: UserPreset[];
  onChange: (d: Drum) => void;
  /** Changement de type : passe par la mémoire par type (même effet que les flèches). */
  onType: (t: DrumType) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  onClose: () => void;
}


export function DrumPanel({ drum, presets, onChange, onType, onSavePreset, onDeletePreset, onClose }: Props) {
  const [name, setName] = useState("");
  const head = drum.head;
  const t = drum.targets[head];
  const setTargets = (patch: Partial<Targets>) => onChange({ ...drum, targets: { ...drum.targets, [head]: { ...t, ...patch } } });

  return (
    <div className="dp-backdrop" role="dialog" aria-modal="true" aria-label="Choix du fût">
      <div className="dp-sheet">
        <div className="dp-head">
          <span className="dp-title">Réglages du fût</span>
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
                onClick={() => onType(t)}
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
          <Stepper label="Diamètre" value={drum.diameter} min={LIMITS.diameter[0]} max={LIMITS.diameter[1]} small={1} unit={'"'} onChange={(v) => onChange({ ...drum, diameter: v, targets: defaultAllTargets(drum.type, v) })} />
          <p className="set-note">Changer le diamètre repart des cibles par défaut, extrapolées hors des diamètres du guide.</p>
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
            <span className="set-label">Cible center pitch · {HEAD_LABEL[head].toLowerCase()}</span>
            <span className="set-value">{fmtHz(t.center)} Hz</span>
          </div>
          <Stepper label="Cible center" value={t.center} min={LIMITS.target[0]} max={LIMITS.target[1]} small={1} big={10} decimals={1} onChange={(v) => setTargets({ center: v })} />
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Cible lug pitch · {HEAD_LABEL[head].toLowerCase()}</span>
            <span className="set-value">{fmtHz(t.lug)} Hz</span>
          </div>
          <Stepper label="Cible lug" value={t.lug} min={LIMITS.target[0]} max={LIMITS.target[1]} small={1} big={10} decimals={1} onChange={(v) => setTargets({ lug: v })} />
          <p className="set-note">
            Cibles de la peau de {head === "batter" ? "frappe" : "résonance"} (basculez la peau sur l’écran principal pour régler l’autre). Par défaut : accordage
            rock du guide Tune-Bot (grosse caisse 22", caisse claire 14", toms 12" et 16") ; les autres diamètres sont extrapolés.
          </p>
          <button type="button" className="pill" onClick={() => setTargets(defaultTargets(drum.type, drum.diameter, head))}>
            Revenir aux cibles Tune-Bot
          </button>
        </div>

        <div className="set-block">
          <div className="set-row">
            <span className="set-label">Fréquences de référence</span>
            <span className="set-value">{harmonicsLabel(drum.harmonics)} actif</span>
          </div>
          <table className="dp-table" data-testid="freq-table">
            <thead>
              <tr>
                <th />
                <th>H1 ×1</th>
                <th>H2 ×2</th>
                <th>H3 ×3</th>
              </tr>
            </thead>
            <tbody>
              {frequencyTable(drum).map((r) => (
                <tr key={r.key}>
                  <th scope="row">{r.label}</th>
                  <td className={drum.harmonics.includes(1) ? "on" : ""}>{fmtHz(r.h1)}</td>
                  <td className={drum.harmonics.includes(2) ? "on" : ""}>{fmtHz(r.h2)}</td>
                  <td className={drum.harmonics.includes(3) ? "on" : ""}>{fmtHz(r.h3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="set-note">
            Références théoriques en Hz. Les modes d’une peau ne sont pas des multiples exacts du fondamental : sur H2 ou H3, l’appli mesure la composante réellement présente
            dans cette zone et affiche l’écart à la référence. Choisissez H2 ou H3 sur l’écran principal quand le micro n’entend pas les graves. Les combinaisons (H1 & H2, H2 & H3, H1 & H2 & H3) mesurent plusieurs harmoniques sur chaque frappe et
            retiennent l’écart médian : si une harmonique manque ou s’écarte, les autres tiennent la mesure.
          </p>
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
                    {TYPE_LABEL[p.drum.type]} {p.drum.diameter}" · {p.drum.lugs} tirants · center {fmtHz(p.drum.targets.batter.center)} · lug frappe {fmtHz(p.drum.targets.batter.lug)} · lug réso {fmtHz(p.drum.targets.reso.lug)} Hz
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
