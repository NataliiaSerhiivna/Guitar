// Друкує такти .gp як «струна:лад» (струна 1 — найтонша), щоб звірити нумерацію alphaTab з PDF.
import * as alphaTab from '@coderline/alphatab';
import { readFile } from 'node:fs/promises';
const [file, show = '4'] = process.argv.slice(2);
const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(await readFile(file)), new alphaTab.Settings());
const staff = score.tracks[0].staves[0];
console.log('tracks', score.tracks.length, 'tuning', staff.stringTuning?.tunings ?? staff.tuning, 'bars', staff.bars.length, 'tempo', score.tempo);
for (const bar of staff.bars.slice(0, +show)) {
  const evs = bar.voices.flatMap((v, vi) => v.beats.filter((b) => b.notes.length).map((b) => `${vi}|` + b.notes.map((n) =>
    `${n.string}:${n.fret}${n.isTieDestination ? 'T' : ''}${n.isGhost ? 'G' : ''}${n.isDead ? 'X' : ''}${n.isHammerPullOrigin ? 'HP' : ''}${n.slideOutType ? 'S' + n.slideOutType : ''}${n.harmonicType ? 'H' + n.harmonicType : ''}${n.hasBend ? 'B' : ''}`).join('+')));
  console.log(`такт ${bar.index + 1}: голосів ${bar.voices.length}  ${evs.join('  ')}`);
}
