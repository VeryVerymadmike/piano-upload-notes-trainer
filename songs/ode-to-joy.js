// One song for Piano Guide. Its name in the dropdown is set in songs/list.js.
// "Ode to Joy" - Ludwig van Beethoven (1824, public domain), a simple arrangement: C major, 100 bpm, 8 bars.
// Each line is one note:
//   midi    - which key (60 = middle C, +1 per semitone)
//   note    - the key name, for reading only (optional)
//   startMs - when the note starts, in milliseconds from the beginning
//   endMs   - when the note ends, in milliseconds
//   vel     - how hard it is played, 1-127 (optional, default 80)
//   hand    - "R" or "L", which hand plays it (optional; guessed from the pitch if left out)
//   f       - which finger, 1-5 (optional; worked out automatically if left out)
// phrases: the short parts training mode loops, one after another (startMs to endMs)
addSong({
  phrases: [
    {"startMs":1000,"endMs":5800},
    {"startMs":5800,"endMs":10600},
    {"startMs":10600,"endMs":15400},
    {"startMs":15400,"endMs":20200}
  ],
  notes: [
    {"midi":60,"note":"C4","startMs":1000,"endMs":2176,"vel":54,"hand":"L","f":5},
    {"midi":76,"note":"E5","startMs":1000,"endMs":1576,"vel":72,"hand":"R","f":3},
    {"midi":76,"note":"E5","startMs":1600,"endMs":2176,"vel":72,"hand":"R","f":3},
    {"midi":67,"note":"G4","startMs":2200,"endMs":3376,"vel":50,"hand":"L","f":1},
    {"midi":77,"note":"F5","startMs":2200,"endMs":2776,"vel":72,"hand":"R","f":4},
    {"midi":79,"note":"G5","startMs":2800,"endMs":3376,"vel":72,"hand":"R","f":5},
    {"midi":55,"note":"G3","startMs":3400,"endMs":4576,"vel":54,"hand":"L","f":5},
    {"midi":79,"note":"G5","startMs":3400,"endMs":3976,"vel":72,"hand":"R","f":5},
    {"midi":77,"note":"F5","startMs":4000,"endMs":4576,"vel":72,"hand":"R","f":4},
    {"midi":67,"note":"G4","startMs":4600,"endMs":5776,"vel":50,"hand":"L","f":1},
    {"midi":76,"note":"E5","startMs":4600,"endMs":5176,"vel":72,"hand":"R","f":3},
    {"midi":74,"note":"D5","startMs":5200,"endMs":5776,"vel":72,"hand":"R","f":2},
    {"midi":60,"note":"C4","startMs":5800,"endMs":6976,"vel":54,"hand":"L","f":5},
    {"midi":72,"note":"C5","startMs":5800,"endMs":6376,"vel":72,"hand":"R","f":1},
    {"midi":72,"note":"C5","startMs":6400,"endMs":6976,"vel":72,"hand":"R","f":1},
    {"midi":67,"note":"G4","startMs":7000,"endMs":8176,"vel":50,"hand":"L","f":1},
    {"midi":74,"note":"D5","startMs":7000,"endMs":7576,"vel":72,"hand":"R","f":2},
    {"midi":76,"note":"E5","startMs":7600,"endMs":8176,"vel":72,"hand":"R","f":3},
    {"midi":55,"note":"G3","startMs":8200,"endMs":9376,"vel":54,"hand":"L","f":5},
    {"midi":76,"note":"E5","startMs":8200,"endMs":9076,"vel":72,"hand":"R","f":3},
    {"midi":74,"note":"D5","startMs":9100,"endMs":9376,"vel":72,"hand":"R","f":2},
    {"midi":67,"note":"G4","startMs":9400,"endMs":10576,"vel":50,"hand":"L","f":1},
    {"midi":74,"note":"D5","startMs":9400,"endMs":10576,"vel":72,"hand":"R","f":2},
    {"midi":60,"note":"C4","startMs":10600,"endMs":11776,"vel":54,"hand":"L","f":5},
    {"midi":76,"note":"E5","startMs":10600,"endMs":11176,"vel":72,"hand":"R","f":3},
    {"midi":76,"note":"E5","startMs":11200,"endMs":11776,"vel":72,"hand":"R","f":3},
    {"midi":67,"note":"G4","startMs":11800,"endMs":12976,"vel":50,"hand":"L","f":1},
    {"midi":77,"note":"F5","startMs":11800,"endMs":12376,"vel":72,"hand":"R","f":4},
    {"midi":79,"note":"G5","startMs":12400,"endMs":12976,"vel":72,"hand":"R","f":5},
    {"midi":55,"note":"G3","startMs":13000,"endMs":14176,"vel":54,"hand":"L","f":5},
    {"midi":79,"note":"G5","startMs":13000,"endMs":13576,"vel":72,"hand":"R","f":5},
    {"midi":77,"note":"F5","startMs":13600,"endMs":14176,"vel":72,"hand":"R","f":4},
    {"midi":67,"note":"G4","startMs":14200,"endMs":15376,"vel":50,"hand":"L","f":1},
    {"midi":76,"note":"E5","startMs":14200,"endMs":14776,"vel":72,"hand":"R","f":3},
    {"midi":74,"note":"D5","startMs":14800,"endMs":15376,"vel":72,"hand":"R","f":2},
    {"midi":60,"note":"C4","startMs":15400,"endMs":16576,"vel":54,"hand":"L","f":5},
    {"midi":72,"note":"C5","startMs":15400,"endMs":15976,"vel":72,"hand":"R","f":1},
    {"midi":72,"note":"C5","startMs":16000,"endMs":16576,"vel":72,"hand":"R","f":1},
    {"midi":67,"note":"G4","startMs":16600,"endMs":17776,"vel":50,"hand":"L","f":1},
    {"midi":74,"note":"D5","startMs":16600,"endMs":17176,"vel":72,"hand":"R","f":2},
    {"midi":76,"note":"E5","startMs":17200,"endMs":17776,"vel":72,"hand":"R","f":3},
    {"midi":60,"note":"C4","startMs":17800,"endMs":20176,"vel":54,"hand":"L","f":5},
    {"midi":67,"note":"G4","startMs":17800,"endMs":20176,"vel":54,"hand":"L","f":1},
    {"midi":74,"note":"D5","startMs":17800,"endMs":18676,"vel":72,"hand":"R","f":2},
    {"midi":72,"note":"C5","startMs":18700,"endMs":18976,"vel":72,"hand":"R","f":1},
    {"midi":72,"note":"C5","startMs":19000,"endMs":20176,"vel":72,"hand":"R","f":1}
  ],
});
