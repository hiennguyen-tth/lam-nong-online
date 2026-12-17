#!/usr/bin/env python3
"""Independent check: each shipped audio file is derived from its pinned source. The shipped file (or a 5 s window of it)
is located in the full decoded source by FFT cross-correlation (mono, 22.05 kHz); prints the normalised correlation at the
best offset. Usage: audio_provenance.py <dir with <id>.src> <dir with shipped audio>."""
import subprocess, sys, os, numpy as np
src_dir, ship_dir = sys.argv[1], sys.argv[2]
SR = 22050
def dec(p):
    cmd = ['ffmpeg', '-v', 'error', '-i', p, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-']
    return np.frombuffer(subprocess.run(cmd, capture_output=True, check=True).stdout, dtype=np.float32).astype(np.float64)
def locate(src, tpl):
    n = len(src) + len(tpl)
    N = 1 << (n - 1).bit_length()
    c = np.fft.irfft(np.fft.rfft(src, N) * np.conj(np.fft.rfft(tpl, N)), N)[:len(src)]
    # local energy of src windows for normalisation
    cs = np.concatenate([[0], np.cumsum(src ** 2)])
    L = len(tpl); e = np.sqrt(np.maximum(cs[L:] - cs[:-L], 1e-12)) if len(src) >= L else np.array([np.sqrt(cs[-1])])
    c = c[:len(e)] / (e * np.linalg.norm(tpl) + 1e-12)
    i = int(np.argmax(c)); return float(c[i]), i / SR
ok = True
for f in sorted(os.listdir(src_dir)):
    if not f.endswith('.src'): continue
    k = f[:-4]; src = dec(os.path.join(src_dir, f))
    for ext in ('.ogg', '.mp3'):
        sh = dec(os.path.join(ship_dir, k + ext))
        # template: 5 s from 2 s into the shipped file (music), or the whole (trimmed) effect
        tpl = sh[2 * SR: 7 * SR] if len(sh) > 10 * SR else sh
        nz = np.nonzero(np.abs(tpl) > 1e-4)[0]
        if len(nz): tpl = tpl[nz[0]: nz[-1] + 1]
        if len(tpl) > len(src): tpl = tpl[:len(src)]
        r, at = locate(src, tpl)
        print(f"{k}{ext}: shipped {len(sh)/SR:.2f}s, source {len(src)/SR:.2f}s, best correlation {r:.3f} at {at:.2f}s")
        ok &= r > 0.9
print('ALL DERIVED' if ok else 'SOME NOT MATCHING')
