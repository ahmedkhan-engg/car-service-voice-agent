"""Speaks every line with Kokoro (open voice model) and builds the master timeline from the real durations."""
import json, os, sys
import numpy as np, soundfile as sf
from kokoro_onnx import Kokoro
import kokoro_onnx
B = os.environ.get('BUILD', 'build'); VOICES = os.environ['KOKORO_VOICES']
os.makedirs(f'{B}/vo', exist_ok=True)
names = {'sara': 'af_heart', 'narrator': 'bm_george', 'fatima': 'bf_emma', 'caller': 'am_fenrir'}
np.savez(f'{B}/voices.npz', **{v: np.fromfile(f'{VOICES}/{v}.bin', np.float32).reshape(-1, 1, 256) for v in names.values()})
cfg = os.path.join(os.path.dirname(kokoro_onnx.__file__), 'config.json')
K = Kokoro(f'{B}/kokoro.onnx', f'{B}/voices.npz', vocab_config=cfg)
d = json.load(open(f'{B}/dialog.json')); bk = d['booking']; cp = d['complaint'][0]
ref = ' '.join(bk[3]['event']['ref'].replace('-', ''))
# (id, scene, who, words, silence before, speed)
L = [
 ('n1', 'miss', 'narrator', "Ten to eight. The workshop is packing up.", 2.3, 1.0),
 ('n2', 'miss', 'narrator', "And every missed call is a customer, driving somewhere else.", 1.5, 1.0),
 ('s0', 'pick', 'sara', d['greeting'], 2.0, 1.02),
 ('u1', 'book', 'fatima', bk[0]['say'], 1.6, 1.0),
 ('s1', 'book', 'sara', bk[0]['reply'], .55, 1.05),
 ('u2', 'book', 'fatima', bk[1]['say'] + '.', .4, .95),
 ('s2', 'book', 'sara', bk[1]['reply'], .45, 1.08),
 ('u3', 'book', 'fatima', "My number is zero five zero, one two three, four five six seven.", .4, 1.08),
 ('s3', 'book', 'sara', bk[2]['reply'].replace('0 5 0 1 2 3 4 5 6 7', 'zero five zero, one two three, four five six seven').replace('AC', 'A C'), .5, 1.1),
 ('u4', 'book', 'fatima', bk[3]['say'] + '.', .35, 1.0),
 ('s4', 'book', 'sara', bk[3]['reply'].split(' Is there')[0].replace(bk[3]['event']['ref'].replace('AP-', 'A P ').replace('', ''), '')
                          .replace('within 2', 'within two'), .7, 1.1),
 ('n3', 'road', 'narrator', "Her voice is the road. Speech becomes text. The A I decides what to say.", 1.5, 1.02),
 ('n4', 'road', 'narrator', "Then plain code checks every detail, so Sara only says saved, when it really is.", .45, 1.02),
 ('u5', 'angry', 'caller', cp['say'], 1.1, 1.08),
 ('s5', 'angry', 'sara', cp['reply'].split(' If you')[0], .6, 1.0),
 ('n5', 'angry', 'narrator', "She knows when to hand over to a human.", .5, 1.0),
 ('n6', 'tests', 'narrator', "Twenty test conversations. Twenty passed.", 1.0, 1.0),
 ('s6', 'twist', 'sara', "Oh, one more thing. Nobody filmed this.", 1.9, 1.0),
 ('s7', 'twist', 'sara', "There was no camera. No microphone. No musician.", .5, .98),
 ('s8', 'twist', 'sara', "Every frame, every note, even my voice, is code.", .5, .97),
 ('s9', 'end', 'sara', "Sorry, I have to take this.", 3.4, 1.02),
]
t = 0; out = []; scenes = {}
for id, sc, who, txt, gap, sp in L:
    a, sr = K.create(txt, voice=names[who], speed=sp, lang='en-gb' if names[who][0] == 'b' else 'en-us')
    a = np.asarray(a, np.float32); nz = np.where(np.abs(a) > .008)[0]; a = a[max(0, nz[0] - 400):nz[-1] + 1800]
    a *= .1 / np.sqrt(np.mean(a[np.abs(a) > .01] ** 2))
    sf.write(f'{B}/vo/{id}.wav', a, sr)
    if sc not in scenes: scenes[sc] = t + gap * .45 if t else 0
    t += gap; dur = len(a) / sr
    hop = sr // 60; env = [round(float(np.sqrt(np.mean(a[i:i + hop] ** 2))) * 5, 3) for i in range(0, len(a), hop)]
    out.append(dict(id=id, scene=sc, who=who, text=txt, start=round(t, 3), end=round(t + dur, 3), env=env)); t += dur
    print(f'{out[-1]["start"]:6.2f} {dur:5.2f} {id} {who:9s}{txt}')
json.dump(dict(lines=out, scenes=scenes, total=round(t + 2.6, 2), dialog=d), open(f'{B}/timeline.json', 'w'))
print(scenes, t + 2.6)
