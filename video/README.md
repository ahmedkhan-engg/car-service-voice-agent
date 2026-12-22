# The AutoPro film

- `autopro-film.mp4`: 16:9, 1:43
- `autopro-film-vertical.mp4`: 9:16, 1:43
- `autopro-film-vertical-short.mp4`: 9:16, under a minute. It skips the road scene, and the read-back flashes by without being spoken.

`autopro-film.mp4` is a 1080p video about the voice agent, made entirely with code: no camera, microphone, stock footage or music files.

| Step | File | What it does |
|---|---|---|
| 1 | `1-capture.js` | Runs the real server in offline demo mode, has two conversations with it and stores the real replies |
| 2 | `2-voices.py` | Speaks every line with Kokoro (open voice model) and builds the timeline from the real durations |
| 3 | `3-music.py` | Synthesizes music and sound effects from sine waves and noise, and mixes them under the voices |
| 2b | `2b-short.py` | Optional: cuts the voices into a version under a minute |
| 4 | `4-render.js` | Opens `film.html` in headless Chromium, takes one picture per frame and pipes them into FFmpeg |

`film.html` has one main function, `draw(t)`, which paints the film at any second `t`. The hills on the road are the loudness of the voice you are hearing.

## What is real and what is staged

- Sara's replies during the calls come from the real agent. Some are shortened when spoken. The rest of the script (narrator, ending) was written for the film.
- The app on screen is the real `public/index.html` and `style.css`, replayed in time with the voices.
- The calls ran in offline demo mode, not with Gemini, and were saved to a local file, not Google Sheets.
- "20 of 20" is the `npm test` result in offline demo mode. The renderer stops if the latest result is different.
- All voices are synthetic. The live app uses the browser's own voice, so it sounds different.

## Rebuild

Needs Node, Playwright with Chromium, FFmpeg and Python 3.

```bash
export BUILD=$PWD/video/build
npm install --prefix "$BUILD" --ignore-scripts kokoro-js kokoro-q8-shards @fontsource-variable/archivo @fontsource-variable/jetbrains-mono
pip install kokoro-onnx soundfile scipy
export KOKORO_VOICES=$BUILD/node_modules/kokoro-js/voices FONTS=$BUILD/node_modules/@fontsource-variable
cat "$BUILD"/node_modules/kokoro-q8-shards/kokoro-q8.part{0,1,2,3,4,5}.bin > "$BUILD/kokoro.onnx"

LLM_PROVIDER=mock npm test
node video/1-capture.js
python video/2-voices.py
python video/3-music.py
node video/4-render.js          # full film
node video/4-render.js 12 50    # only test pictures at 12 s and 50 s

# 9:16, full and short
TALL=1 OUT=autopro-film-vertical.mp4 node video/4-render.js
python video/2b-short.py
BUILD=$BUILD/short python video/3-music.py
BUILD=$BUILD/short TALL=1 OUT=autopro-film-vertical-short.mp4 node video/4-render.js
```
