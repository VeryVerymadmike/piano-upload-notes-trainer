# Piano Guide

A piano trainer that turns a recording into a lesson: every note on the keyboard, with the hand and the finger that plays it, and short parts to practice in a loop.

[![Piano Guide playing Ode to Joy](docs/piano-guide.png)](https://veryverymadmike.github.io/piano-upload-notes-trainer/)

**[Try it live](https://veryverymadmike.github.io/piano-upload-notes-trainer/)**

- **Practice in parts.** Training plays a short part round and round, then adds the next one.
- **Voice commands in English and Hebrew.** Both hands stay on the piano: say "slow", "again" or "next".
- **From a recording to a lesson.** `add-song` separates the piano, finds the notes, the beat and the bars, and works out hands and fingers.
- **Works offline.** It installs on a phone or tablet, in plain JavaScript with no build step.

Designed by [Michael Livshiz](https://www.michael-livshiz.com/), built with Claude Code.

## Run it

`npx serve -l 8080`, then open http://localhost:8080/.

To make lessons from your own recordings, see [tools/README.md](tools/README.md).

## Credits

- Piano sound: [Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Changes are listed in [piano/README.txt](piano/README.txt).
- Song: "Ode to Joy" by Ludwig van Beethoven, public domain.
