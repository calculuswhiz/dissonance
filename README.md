# Dissonance

A 3D sensory-dissonance visualizer with an additive instrument builder. It uses WebGL2 and plain ES modules, so there's no build step.

**Try it: https://calculuswhiz.github.io/dissonance/**

It needs a browser with WebGL2 (any current desktop or mobile browser). To run it locally:

```bash
python3 serve.py
```
Then open http://localhost:8765. Add `--lan` to open it from a phone on the same network.

- **Triad landscape**: height = roughness of {root, root+lower, root+lower+upper}. Valleys are consonant chords, labelled with their nearest small-integer ratio (4:5:6 …).
- **Dyad × register**: roughness of an interval as the lower note moves through five octaves, which shows the critical band widening in the bass.
- **Instrument**: paint partial amplitudes, drag partials in frequency, stretch the octave, add piano-style stiffness, or type ratios directly. The landscape and the synth both use exactly this spectrum.

The model is Plomp–Levelt in Sethares' parameterisation, summed over every pair of partials from different notes. It's evaluated per texel in a fragment shader (`src/shaders/compute.frag`), with a CPU mirror in `src/dissonance.js`.

## Tests

The tests run in the browser with no dependencies. With `python3 serve.py` running, open http://localhost:8765/tests/ and press **Run all**.

- `?run` runs them on load, and `?run&filter=audio` runs only the tests whose name contains "audio". Each test's name links to a run of just that test.
- UI tests open the app in a small iframe sized to a desktop, tablet or phone, so the layout tests see real media queries. Audio tests render offline, so nothing plays. The app's saved settings are put back when the run ends.
- A test also fails if the app logs an error while it runs.
- When the run ends, `body[data-status]` is `pass` or `fail` and `window.testResults` lists each result, for scripts.

The suites are `tests/*.test.js`, and the small runner is `tests/runner.js`.

## License

GPL-3.0. See [LICENSE](LICENSE).
