// Écarts en cents et noms de notes.

/** Écart en cents de f par rapport à la cible : 1200 · log2(f / cible). */
export function cents(f: number, target: number): number {
  return 1200 * Math.log2(f / target);
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export interface NoteInfo {
  /** Nom avec octave, notation anglo-saxonne (A4 = 440 Hz), ex. "G3". */
  name: string;
  /** Écart à la note tempérée la plus proche, en cents (−50..+50). */
  cents: number;
  midi: number;
}

export function noteOf(f: number, a4 = 440): NoteInfo {
  const m = 69 + 12 * Math.log2(f / a4);
  const midi = Math.round(m);
  const name = NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
  return { name, cents: (m - midi) * 100, midi };
}

/** "+12c", "−3c", "0c" (vrai signe moins, lisible de loin). */
export function formatCents(c: number): string {
  const r = Math.round(c);
  if (r === 0) return "0c";
  return (r > 0 ? "+" : "−") + Math.abs(r) + "c";
}

/** "G3 +12c" */
export function formatNote(f: number): string {
  const n = noteOf(f);
  return `${n.name} ${formatCents(n.cents)}`;
}
