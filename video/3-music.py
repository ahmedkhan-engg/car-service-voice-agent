"""Synthesizes the whole soundtrack from sine waves and noise, then mixes it under the voices."""
import json, os
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, resample_poly
B = os.environ.get('BUILD', 'build'); SR = 48000; T = json.load(open(f'{B}/timeline.json')); S = T['scenes']; L = {**{l['id']: l for l in T['lines']}, **T.get('skipped', {})}; RINGS = T.get('rings', [.5, 5.15, 10.3])
N = int(T['total'] * SR); rng = np.random.default_rng(7); mus = np.zeros((N, 2)); fx = np.zeros((N, 2)); vo = np.zeros(N)
def put(bus, t, x, g=1, pan=0):
    i = int(t * SR); x = x[:max(0, N - i)]
    if i >= 0 and len(x): bus[i:i + len(x), 0] += x * g * min(1, 1 - pan); bus[i:i + len(x), 1] += x * g * min(1, 1 + pan)
tt = lambda d: np.arange(int(d * SR)) / SR
def filt(x, f, k): return sosfilt(butter(2, f, k, fs=SR, output='sos'), x)
def edge(x, a=.004, r=.02): n, m = int(a * SR), int(r * SR); x = x.copy(); x[:n] *= np.linspace(0, 1, n); x[-m:] *= np.linspace(1, 0, m); return x
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
def keys(m, d): t = tt(d); f = hz(m); return edge(np.sin(2*np.pi*f*t + 1.4*np.exp(-t*5)*np.sin(2*np.pi*f*2*t)) * np.exp(-t*1.7) * (1 + .12*np.sin(2*np.pi*4.5*t)))
def bass(m, d): t = tt(d); f = hz(m); return edge(np.tanh(1.8*(np.sin(2*np.pi*f*t) + .35*np.sin(4*np.pi*f*t)*np.exp(-t*8))) * np.exp(-t*2.2))
def kick(): t = tt(.32); return edge(np.sin(2*np.pi*(46*t + 9*(1 - np.exp(-t*28)))) * np.exp(-t*11))
def clap(): t = tt(.2); return filt(rng.normal(size=len(t)), [900, 5200], 'band') * np.exp(-t*26)
def hat(o=0): t = tt(.12 if o else .05); return filt(rng.normal(size=len(t)), 8000, 'high') * np.exp(-t*(30 if o else 90))
def ring(): t = tt(1.1); return edge((np.sin(2*np.pi*880*t) + np.sin(2*np.pi*1109*t)) * (np.sin(2*np.pi*20*t) > 0) * np.sin(np.pi*t/1.1)**.4) * .5
def whoosh(d=.7): t = tt(d); n = filt(rng.normal(size=len(t)), [300, 3000], 'band'); return n * np.sin(np.pi*t/d)**3
def thud(f=60): t = tt(.4); return edge(np.sin(2*np.pi*(f*t + 5*(1 - np.exp(-t*30)))) * np.exp(-t*9) + .25*rng.normal(size=len(t))*np.exp(-t*60))
def blip(m): t = tt(.16); return edge(np.sin(2*np.pi*hz(m)*t) * np.exp(-t*24))
def pad(ms, d): t = tt(d); x = sum(np.sin(2*np.pi*hz(m)*t*(1 + c)) for m in ms for c in (-.002, .002)); return edge(x, min(1, d/3), min(1.5, d/3)) / len(ms)
BEAT = .6; CH = [(38, [60, 65, 69, 76]), (43, [59, 65, 69, 76]), (36, [59, 64, 67, 74]), (45, [60, 64, 67, 71])]
def groove(a, z, lvl):  # lvl 1 = bass + keys + hats, 2 = everything
    k = 0; t = a
    while t < z - .05:
        root, ch = CH[(k // 4) % 4]; b = k % 4
        if b == 0:
            for i, m in enumerate(ch): put(mus, t + i*.012, keys(m, 1.6), .075, (i - 1.5)*.3)
            put(mus, t, bass(root, .5), .3)
        if b == 1 and t + .3 < z:
            for i, m in enumerate(ch): put(mus, t + .3, keys(m, .5), .05, (i - 1.5)*.3)
            put(mus, t + .3, bass(root + 12, .25), .2)
        if b == 2: put(mus, t + .3 if t + .3 < z else t, bass(root + 7, .3), .24)
        if b == 3: put(mus, t, bass(root + 10, .25), .2)
        for h in (0, .3 + .03, .45): 
            if t + h < z: put(mus, t + h, hat(h == .33), .05 if h else .03, .25)
        if lvl > 1:
            put(mus, t, kick(), .5)
            if b in (1, 3): put(mus, t, clap(), .16)
        k += 1; t += BEAT
# cold open: drone, clock ticks, a phone nobody answers
put(mus, 0, pad([38, 45, 50, 53], S['pick']), .16)
for i in range(int(S['pick'] / .5)): put(fx, i*.5, filt(blip(96 if i % 2 else 91), 1500, 'high'), .035)
for r in RINGS: put(fx, r, ring()[: int((S['pick'] - r) * SR)], .16, .4)
put(fx, L['n2']['end'] - 1.3, whoosh(1.8), .22, .5)
# Sara answers, everything wakes up
put(fx, S['pick'], thud(80), .5); put(fx, S['pick'] - .1, whoosh(), .3)
groove(S['pick'], S['book'], 2); groove(S['book'], S.get('road', S['angry'] - .3), 1)
if 'road' in S: groove(S['road'], S['angry'] - .3, 2)
for k in ('book', 'road', 'tests'):
    if k in S: put(fx, S[k] - .35, whoosh(), .28)
for id, n in (('u1', 3), ('u2', 1), ('u3', 1)):
    for i in range(n): put(fx, L[id]['end'] + .1 + i*.16, blip(76 + i*3), .13)
put(fx, L['s4']['start'] - .05, thud(70), .8)
for i, m in enumerate((72, 76, 79, 84)): put(fx, L['s4']['start'] + .1 + i*.07, keys(m, .9), .08)
# complaint: groove stops dead
put(mus, S['angry'], pad([37, 38, 44], L['s5']['start'] - S['angry']), .22); put(fx, S['angry'], thud(45), .7)
put(mus, L['s5']['start'] - .2, pad([50, 57, 60, 64, 69], S['tests'] - L['s5']['start'] + .6), .17)
put(fx, L['n5']['start'] + .5, whoosh(1.1), .2); put(fx, L['n5']['start'] + 1.65, thud(90), .4)
for i in range(20): put(fx, S['tests'] + .35 + i*.12, blip(62 + [0, 2, 4, 7, 9][i % 5] + 12*(i // 5)), .1, (i % 4 - 1.5)*.3)
groove(S['tests'], S['twist'], 1)
# twist: "No musician." and the music obeys
put(fx, S['twist'] + .1, whoosh(1), .3); cut = L['s7']['end'] - .75
groove(S['twist'] + .9, cut, 1); mus[int(cut*SR):] = 0
put(fx, cut, thud(50), .35)
groove(L['s8']['start'] + 1.9, S['end'], 1); groove(S['end'], S['end'] + 1.05, 2); put(fx, S['end'], thud(80), .6)
put(fx, S['end'] + 1.0, ring()[: int(.85*SR)], .16, .4); put(fx, L['s9']['start'] - .12, thud(140), .25)
mus[int((S['end'] + 1.9)*SR):] = 0
for i, m in enumerate((50, 57, 60, 64, 69, 76)): put(fx, L['s9']['end'] + .4 + i*.03, keys(m, 1.7), .09, (i - 2.5)*.2)
for l in T['lines']:
    a, sr = sf.read(f"{B}/vo/{l['id']}.wav"); a = resample_poly(a, SR, sr); i = int(l['start']*SR); a = a[:N - i]; vo[i:i + len(a)] += filt(a, 70, 'high')
w = int(.12*SR); e = np.convolve(np.abs(vo), np.ones(w)/w, 'same'); w2 = int(.25*SR); duck = 1 - .62*np.convolve(np.clip(e*25, 0, 1), np.ones(w2)/w2, 'same')
d = int(.019*SR); echo = np.zeros((N, 2)); src = (mus + .5*fx).mean(1)
for k, g in ((d*7, .12), (d*11, .09), (d*17, .06), (d*23, .04)): echo[k:, k // d % 2] += src[:-k]*g
if True: echo[int(cut*SR):int(L['s8']['start']*SR)] *= .3
out = (mus + echo)*duck[:, None]*.9 + fx*(.45 + .55*duck[:, None]) + vo[:, None]*1.25
out = np.tanh(out*1.1); out /= np.abs(out).max()*1.12; f = int(.3*SR); out[-f:] *= np.linspace(1, 0, f)[:, None]
sf.write(f'{B}/raw.wav', out, SR)
import re, subprocess  # one fixed gain + a limiter, so quiet moments stay quiet
r = subprocess.run(['ffmpeg', '-hide_banner', '-i', f'{B}/raw.wav', '-af', 'ebur128', '-f', 'null', '-'], capture_output=True, text=True).stderr
gain = -15.5 - float(re.findall(r'I:\s+(-[\d.]+) LUFS', r)[-1])
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', f'{B}/raw.wav', '-af', f'volume={gain}dB,alimiter=limit=0.8:level=0', f'{B}/mix.wav'], check=True)
