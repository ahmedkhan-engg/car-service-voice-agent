"""Cuts the finished voice recordings into a timeline of about a minute for social media. Reads BUILD, writes BUILD/short."""
import json, os, numpy as np, soundfile as sf
B = os.environ.get('BUILD', 'build'); O = f'{B}/short'; os.makedirs(f'{O}/vo', exist_ok=True)
T = json.load(open(f'{B}/timeline.json')); L = {l['id']: l for l in T['lines']}
ref = T['dialog']['booking'][3]['event']['ref']
# id, silence before, optional (rough cut point in seconds, spoken words, words on screen)
CUT = [('n2', 1.3), ('s0', 1.4, 4.9, 'Hello, thank you for calling AutoPro Service Center. I am Sara, your virtual assistant.', None),
       ('u1', 1.0), ('s1', .4), ('u2', .3), ('s2', .35), ('u3', .3),
       ('s4', 1.3, 5.6, 'Thank you, Fatima. Your appointment request is recorded with reference ' + ref, f'Thank you, Fatima. Your appointment request is recorded with reference {ref}'),
       ('u5', .9), ('s5', .5), ('n6', .6), ('s6', 1.3), ('s7', .3), ('s8', .35), ('s9', 2.6)]
t = 0; out = []; sc = {}
for id, gap, *c in CUT:
    l = dict(L[id]); a, sr = sf.read(f'{B}/vo/{id}.wav')
    if c:  # cut in the middle of the longest pause near the wanted point
        e = np.array(l['env']); q = e < .06; best = (0, 0); i = 0
        while i < len(e):
            k = i
            while k < len(e) and q[k]: k += 1
            if k > i and abs((i + k) / 120 - c[0]) < 1.1: best = max(best, (k - i, (i + k) // 2))
            i = max(k, i + 1)
        n = best[1]; print(id, 'cut at', round(n / 60, 2), 'pause', round(best[0] / 60, 2)); assert best[0] > 5
        l['env'] = l['env'][:n]; a = a[:n * (sr // 60)]; a[-240:] *= np.linspace(1, 0, 240); l['text'] = c[1]
        if c[2]: l['show'] = c[2]
    sf.write(f'{O}/vo/{id}.wav', a, sr)
    if l['scene'] not in sc: sc[l['scene']] = round(t + gap * (.2 if id == 's9' else .45), 3) if t else 0
    t += gap; l['start'] = round(t, 3); t += len(a) / sr; l['end'] = round(t, 3); out.append(l)
P = {l['id']: l for l in out}; s4 = P['s4']['start']; far = dict(start=1e6, end=1e6, text='', env=[])
# the read-back and the "yes" are not spoken here, but still flash by in the app
sk = dict(s3=dict(far, start=s4 - 1.15, end=s4 - .6), u4=dict(far, start=s4 - .6, end=s4 - .45), n1=far, n3=far, n4=far, n5=far)
json.dump(dict(lines=out, scenes=sc, total=round(t + 1.3, 2), dialog=T['dialog'], skipped=sk, rings=[.15, round(sc['pick'] - .8, 2)]), open(f'{O}/timeline.json', 'w'))
print(sc, t + 2)
