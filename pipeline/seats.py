"""Validator seats: how many validators the stake could fit in, and who is cut by a cap on the active set.

usage: python -I seats.py <dataset dir> <site data dir>     writes <site data dir>/seats.json

Post-quantum designs propose a fixed number of validator seats (5,000–16,000). Keys move to the new scheme
as compounding (0x02) validators, which may hold up to MAX_EFFECTIVE_BALANCE. Here every operator
consolidates, then the seats go to the largest balances; ties go against the smallest operators.
A consolidation must be sent from the source's withdrawal address, and the merged stake then withdraws to
the target's address (Electra process_consolidation_request; the target only needs 0x02 credentials). So
merging two addresses hands one owner's stake to the other's address. 'address' keeps each withdrawal
address separate (an operator's customers keep their own funds); 'operator' pools all of an operator's
addresses (one customer behind many addresses, or customers who accept a shared address). Nakamoto counts use history.py's pessimistic method on the
stake that keeps a seat.
"""
import sys, os, json
import numpy as np, pandas as pd, duckdb

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import history as H  # noqa: E402

TOP = 30
MAX_EB = [2048 * 2 ** i for i in range(9)]          # 2,048 … 524,288 ETH
SEATS = [5_000, 8_000, 12_000, 16_000]
TIERS = ['top', 'mid', 'small']                     # top 30 named / other ≥2,048 ETH / under 2,048 ETH

def frame(ds):
    c = duckdb.connect()
    c.sql(f"create table att as select * from '{ds}/attributions.parquet'")
    c.sql(f"create table stk as select * from '{ds}/stake.parquet'")
    e = c.sql(f"select max(epoch) from '{ds}/treemap.parquet'").fetchall()[0][0]
    org, op, raw, vop = H.box_maps(ds)
    own, kinds = H.ownership(ds), H.org_kinds(ds)
    df = H.load(c, e, org, op, raw, vop)
    # entity: named operator merged to its owner, else its organisation in-house (central case), else its cluster
    fold = lambda o: H.HINTS.get(H.FOLD.get(o, o), H.FOLD.get(o, o))
    named = df.op.notna() | (df.org.notna() & ~df.org.isin(H.SOLO))
    ent = np.where(df.op.notna(), df.op, np.where(named, df.org.map(lambda o: fold(o) if isinstance(o, str) else o), df.clustered))
    df['entity'] = [H.owner_at(k, e, own) if n else k for k, n in zip(ent, named)]
    df['named'] = named
    df['bls'] = df.wa.str.startswith('v')
    # 0x00 validators must set an address before they can move; assume one per operator
    df['unit'] = df.entity + '|' + np.where(df.bls, '0x00', df.wa)
    es = df.groupby('entity').eb.sum()
    top = es[df.groupby('entity').named.first()].nlargest(TOP).index
    tier = pd.Series('small', index=es.index)
    tier[es >= 2048] = 'mid'
    tier[tier.index.isin(top)] = 'top'
    df['tier'] = df.entity.map(tier)
    return df, e, own, kinds, tier

def consolidated(stake, M):
    """Validator balances when each unit (stake array) consolidates to MAX_EB M: full validators plus a remainder."""
    k = np.ceil(stake / M).astype(int)
    idx = np.repeat(np.arange(len(stake)), k)
    first = np.r_[0, np.cumsum(k)[:-1]]
    pos = np.arange(k.sum()) - np.repeat(first, k)
    bal = np.where(pos < k[idx] - 1, M, stake[idx] - M * (k[idx] - 1))
    return idx, bal

def seat(df, key, M, S):
    """Fraction of each unit's stake that keeps a seat, with S seats and MAX_EB M."""
    u = df.groupby(key).eb.sum()
    idx, bal = consolidated(u.values, M)
    order = np.lexsort((-u.values[idx], -bal))     # by balance, then the larger unit, both descending
    kept = np.bincount(idx[order[:S]], weights=bal[order[:S]], minlength=len(u))
    return pd.Series(kept / u.values, index=u.index), len(bal), (bal[order[S - 1]] if len(bal) > S else None)

def main():
    ds, out = sys.argv[1:3]
    df, e, own, kinds, tier = frame(ds)
    T = float(df.eb.sum())
    base = H.score(df, e, own, kinds)
    nak = lambda r: [int(r[f'op_n{t}_low']) for t in ('33', '50', '67')]
    res = {'epoch': int(e), 'date': base['date'], 'eth': T, 'validators': len(df), 'top_n': TOP,
           'max_eb': MAX_EB, 'seats': SEATS, 'nakamoto': nak(base), 'tiers': {}}
    for t in TIERS:
        g = df[df.tier == t]
        res['tiers'][t] = {'operators': int(g.entity.nunique()), 'validators': len(g), 'eth': float(g.eb.sum()),
                           'addresses': int(g.unit.nunique()), 'rocket_pool': float(g.eb[g.org == 'rocket-pool'].sum()),
                           'lido': float(g.eb[g.org == 'lido'].sum()), 'unattributed': float(g.eb[g.org.isna()].sum())}
    # how many validators the stake needs, per MAX_EB: by address, and pooled per operator
    units = {'address': df.groupby('unit').eb.sum(), 'operator': df.groupby('entity').eb.sum()}
    res['curve'] = {k: [int(np.ceil(u.values / M).sum()) for M in MAX_EB] for k, u in units.items()}
    res['curve']['big_only'] = [int(np.ceil(df[df.tier != 'small'].groupby('unit').eb.sum().values / M).sum())
                                + int((df.tier == 'small').sum()) for M in MAX_EB]
    res['floor'] = {k: len(u) for k, u in units.items()}
    addr = df.groupby('entity').unit.nunique().sort_values(ascending=False)
    res['most_addresses'] = [[k, int(v), tier[k]] for k, v in addr.head(10).items()]
    ua = units['address']
    res['address_sizes'] = {t: {'units': int((ua.index.map(lambda k: tier[k.split('|')[0]]) == t).sum()),
                                'single_validator': int(((df[df.tier == t].groupby('unit').size()) == 1).sum())} for t in TIERS}
    res['cap'] = []
    for key in ('address', 'operator'):
        col = 'unit' if key == 'address' else 'entity'
        for S in SEATS:
            for M in MAX_EB:
                frac, want, low = seat(df, col, M, S)
                s = df.assign(eb=df.eb * df[col].map(frac))
                s = s[s.eb > 0]
                gone = set(df.entity) - set(s.entity)
                cut = {t: int(sum(tier[x] == t for x in gone)) for t in TIERS}
                res['cap'].append({'units': key, 'seats': S, 'max_eb': M, 'fits': S * M >= T, 'want': want, 'lowest_kept': low,
                                   'eth_cut': T - float(s.eb.sum()), 'operators_cut': cut,
                                   'nakamoto': nak(H.score(s, e, own, kinds))})
                print(key, S, M, cut, round(1 - s.eb.sum() / T, 4), res['cap'][-1]['nakamoto'], flush=True)
    with open(os.path.join(out, 'seats.json'), 'w') as f:
        json.dump(res, f, separators=(',', ':'))

if __name__ == '__main__':
    main()
