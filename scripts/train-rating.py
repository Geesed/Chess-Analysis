"""Trains public/data/rating-model.json, the model behind the Elo estimate (see public/js/rating.js).

    python3 scripts/train-rating.py [seconds=60]     needs numpy and torch; run scripts/build-rating.mjs first

Every position is an exam question. For a position x and a player of level r, the model gives
    P(the move gives away more than cut j) = sigmoid(t_j(x) - b(x) * r),   b > 0
so a stronger player is always expected to give away less, and how much less depends on the position.
A fifth of the players is kept apart, and the figures printed at the end are for them.
"""
import glob, json, math, os, sys, time, zlib
import numpy as np
import torch
import torch.nn as nn

secs = float(sys.argv[1]) if len(sys.argv) > 1 else 60
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
dev = 'mps' if torch.backends.mps.is_available() else 'cuda' if torch.cuda.is_available() else 'cpu'
CUTS = np.array([.005, .015, .03, .05, .08, .12, .18, .27, .40])
J = len(CUTS)
POWER, PULL = .8, 16                    # the same as in rating.js
FROM, STEP = 100, 50
GRID = np.arange(FROM, 3401, STEP)
level = lambda r: (r - 1500) / 400

# ------------------------------------------------------------------ the games
X, about = [], []
for f in sorted(glob.glob(os.path.join(root, 'node_modules/.cache/rating/part*.json'))):
    rows = json.load(open(f))
    a = np.fromfile(f[:-4] + 'f16', dtype=np.float16)
    a = a.reshape(-1, a.size // sum(r[7] for r in rows))
    at = 0
    for r in rows:
        X.append(a[at:at + r[7]]); about.append(r); at += r[7]
held = [zlib.crc32(r[4].encode()) % 10 <= 1 for r in about]
good = [abs(r[3]) <= 15 and r[7] >= 10 for r in about]  # a big rating change: a new account, whose rating says little
pace = lambda r: min(1.5, math.log2((r[5] + 40 * r[6]) / 180) / 3)

def table(idx):
    x = np.concatenate([X[i] for i in idx]).astype(np.float32)
    g = np.repeat(np.arange(len(idx)), [len(X[i]) for i in idx])
    t = np.array([pace(about[i]) for i in idx], np.float32)[g]
    return np.c_[x[:, 1:], t], x[:, 0].astype(float), g, np.array([about[i][2] for i in idx], np.float32)

# ------------------------------------------------------------------ the model
class Model(nn.Module):
    def __init__(s, f):
        super().__init__()
        s.register_buffer('mu', torch.zeros(f)); s.register_buffer('sd', torch.ones(f))
        s.a, s.b, s.c = nn.Linear(f, 48), nn.Linear(48, 32), nn.Linear(32, J + 1)
    def forward(s, x):
        o = s.c(torch.relu(s.b(torch.relu(s.a((x - s.mu) / s.sd)))))
        down = torch.cumsum(nn.functional.softplus(o[:, 1:J]), 1)
        return o[:, :1] - torch.cat([torch.zeros_like(o[:, :1]), down], 1), nn.functional.softplus(o[:, J:] - 1)

def chances(t, b, r):
    q = torch.sigmoid(t - b * r); one = torch.ones_like(q[:, :1])
    return (torch.cat([one, q], 1) - torch.cat([q, 0 * one], 1)).clamp(min=1e-6)

x, loss, g, y = table([i for i in range(len(X)) if good[i] and not held[i]])
print(f'{len(y)} players\' games, {len(x)} moves, on {dev}')
band = np.clip(y // 100, 5, 25).astype(int)
w = 1 / np.maximum(np.bincount(band, minlength=27)[band], len(y) * .012)  # every level counts about as much
W = torch.tensor((w / w.mean())[g], dtype=torch.float32)
R = torch.tensor(level(np.clip(y, 400, 2800))[g], dtype=torch.float32)
cls = np.searchsorted(CUTS, loss, side='right')
xt, ct = torch.tensor(x), torch.tensor(cls)
torch.manual_seed(0)
net = Model(x.shape[1]).to(dev)
net.mu.copy_(xt.mean(0)); net.sd.copy_(xt.std(0).clamp(min=.02))
opt = torch.optim.AdamW(net.parameters(), lr=4e-3, weight_decay=1e-3)
t0, size, done = time.time(), 16384, 0
while done < 1:
    order = torch.randperm(len(x))
    for i in range(0, len(x) - size, size):
        done = (time.time() - t0) / secs
        if done >= 1: break
        for p in opt.param_groups: p['lr'] = 4e-3 * (.02 + .49 * (1 + math.cos(math.pi * done)))
        j = order[i:i + size]
        a = xt[j].to(dev)
        a[:, -1] = torch.where(torch.rand(len(j), device=dev) < .15, torch.full_like(a[:, -1], .6), a[:, -1])  # as if the time control were unknown
        t, b = net(a)
        p = chances(t, b, R[j].to(dev)[:, None]).gather(1, ct[j].to(dev)[:, None])[:, 0]
        l = -(p.log() * W[j].to(dev)).mean()
        opt.zero_grad(); l.backward(); opt.step()
net.eval()

# ------------------------------------------------------------------ what a move costs, and what is usual
cost = np.array([loss[cls == k].mean() for k in range(J + 1)]) ** POWER

def expected(x):
    out = []
    with torch.no_grad():
        for i in range(0, len(x), 50000):
            t, b = net(torch.tensor(x[i:i + 50000]).to(dev))
            out.append(torch.stack([chances(t, b, float(level(r))) for r in GRID], 1).cpu().numpy() @ cost)
    return np.concatenate(out)

idx = [i for i in range(0, len(X), 2) if held[i] and held[i + 1] and X[i].shape[0] >= 8 and X[i + 1].shape[0] >= 8]
hx, hl, hg, hy = table([j for i in idx for j in (i, i + 1)])
E = expected(hx)
usual = expected(x[np.random.default_rng(0).permutation(len(x))[:200000]]).mean(0)

short = lambda t: [float(f'{v:.4g}') for v in np.asarray(t.detach().cpu() if torch.is_tensor(t) else t).flatten().tolist()]
model = {'from': FROM, 'step': STEP, 'cuts': CUTS.tolist(), 'cost': short(cost), 'usual': short(usual), 'mean': short(net.mu), 'scale': short(1 / net.sd),
         'layers': [{'w': short(m.weight), 'b': short(m.bias)} for m in (net.a, net.b, net.c)]}
json.dump(model, open(os.path.join(root, 'public/data/rating-model.json'), 'w'), separators=(',', ':'))

# ------------------------------------------------------------------ how it does on players it hasn't seen
total = np.zeros((len(hy), len(GRID))); np.add.at(total, hg, E)
d = total + PULL * usual - (np.bincount(hg, hl ** POWER, len(hy)) + PULL * usual[list(GRID).index(1500)])[:, None]
elo = np.array([np.interp(0, -v, GRID) for v in d])
print(f'{len(idx)} games apart: agreement with the real rating r = {np.corrcoef(elo, hy)[0, 1]:.2f}')
print('typical estimate by real rating: ' + ', '.join(f'{lo}+ {np.median(elo[(hy >= lo) & (hy < lo + 200)]):.0f}' for lo in range(600, 2600, 200)))
