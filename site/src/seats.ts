// Validator seats page: reads /data/seats.json (pipeline/seats.py).
import './theme';

interface Cap {
  units: 'address' | 'operator'; seats: number; max_eb: number; fits: boolean; want: number; lowest_kept: number | null;
  eth_cut: number; operators_cut: { top: number; mid: number; small: number }; nakamoto: number[];
}
interface Tier { operators: number; validators: number; eth: number; addresses: number; rocket_pool: number; lido: number; unattributed: number }
interface Seats {
  epoch: number; date: string; eth: number; validators: number; top_n: number; max_eb: number[]; seats: number[];
  nakamoto: number[]; tiers: Record<'top' | 'mid' | 'small', Tier>;
  curve: { address: number[]; operator: number[]; big_only: number[] };
  floor: { address: number; operator: number };
  most_addresses: [string, number, string][];
  cap: Cap[];
}

const $ = (id: string) => document.getElementById(id)!;
const n = (v: number) => Math.round(v).toLocaleString('en-US');
const k = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : n(v));
const pct = (v: number) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
const NS = 'http://www.w3.org/2000/svg';
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [a, v] of Object.entries(attrs)) e.setAttribute(a, String(v));
  parent?.appendChild(e);
  return e;
}

const LINES = [
  { key: 'big_only', label: 'operators ≥2,048 ETH consolidate', cls: 'l1' },
  { key: 'address', label: 'everyone, per address', cls: 'l2' },
  { key: 'operator', label: 'everyone, pooled per operator', cls: 'l3' },
] as const;

class SeatCurve extends HTMLElement {
  draw(d: Seats) {
    const W = 960, H = 360, M = { t: 16, r: 230, b: 40, l: 52 };
    const xs = d.max_eb, top = Math.ceil(Math.max(...d.curve.big_only) / 10000) * 10000;
    const x = (i: number) => M.l + (i / (xs.length - 1)) * (W - M.l - M.r);
    const y = (v: number) => M.t + (1 - v / top) * (H - M.t - M.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Validators needed against MAX_EFFECTIVE_BALANCE' });
    this.appendChild(svg);
    const lo = Math.min(...d.seats), hi = Math.max(...d.seats);
    el('rect', { class: 'zone', x: M.l, y: y(hi), width: W - M.l - M.r, height: y(lo) - y(hi) }, svg);
    const zl = el('text', { class: 'zone-label', x: W - M.r - 8, y: y(hi) + 14, 'text-anchor': 'end' }, svg);
    zl.textContent = `proposed seats: ${k(lo)}–${k(hi)}`;
    const grid = el('g', { class: 'grid axis' }, svg);
    for (let v = 0; v <= top; v += 10000) {
      el('line', { x1: M.l, x2: W - M.r, y1: y(v), y2: y(v) }, grid);
      el('text', { x: M.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, grid).textContent = k(v);
    }
    xs.forEach((m, i) => { el('text', { x: x(i), y: H - 18, 'text-anchor': 'middle' }, grid).textContent = k(m); });
    el('text', { x: (M.l + W - M.r) / 2, y: H - 2, 'text-anchor': 'middle' }, grid).textContent = 'MAX_EFFECTIVE_BALANCE (ETH)';
    const ends: [number, string, string][] = [];
    for (const L of LINES) {
      const vs = d.curve[L.key];
      el('path', { class: `line ${L.cls}`, d: vs.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('') }, svg);
      vs.forEach((v, i) => el('circle', { class: `dot ${L.cls}`, cx: x(i), cy: y(v), r: 4 }, svg));
      ends.push([y(vs[vs.length - 1]), L.label, L.cls]);
    }
    // direct labels at the right, pushed apart
    ends.sort((a, b) => a[0] - b[0]);
    let prev = -Infinity;
    for (const [yy, label, cls] of ends) {
      const yl = Math.max(yy + 4, prev + 16); prev = yl;
      el('text', { class: `end ${cls}`, x: W - M.r + 10, y: yl }, svg).textContent = label;
    }
    // hover: the column under the pointer
    const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; this.appendChild(tip);
    const guide = el('line', { class: 'guide', y1: M.t, y2: H - M.b }, svg);
    guide.style.display = 'none';
    svg.addEventListener('pointermove', (ev) => {
      const r = svg.getBoundingClientRect(), px = ((ev.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(xs.length - 1, Math.round(((px - M.l) / (W - M.l - M.r)) * (xs.length - 1))));
      guide.setAttribute('x1', String(x(i))); guide.setAttribute('x2', String(x(i))); guide.style.display = '';
      tip.hidden = false;
      tip.textContent = `MAX_EB ${n(xs[i])} ETH\n` + LINES.map((L) => `${n(d.curve[L.key][i])}  ${L.label}`).join('\n');
      tip.style.left = `${(x(i) / W) * r.width}px`; tip.style.top = `${r.height * 0.55}px`;
    });
    svg.addEventListener('pointerleave', () => { tip.hidden = true; guide.style.display = 'none'; });
  }
}
customElements.define('seat-curve', SeatCurve);

async function main() {
  const d: Seats = await (await fetch(`${import.meta.env.BASE_URL}data/seats.json`)).json();
  const t = d.tiers, ops = t.top.operators + t.mid.operators + t.small.operators;
  const best = (S: number) => d.cap.filter((c) => c.units === 'address' && c.seats === S).at(-1)!;
  const S0 = Math.min(...d.seats), S1 = Math.max(...d.seats);
  $('s-title').textContent = ops > S0
    ? `There are ${n(ops)} staking operators. A ${n(S0)}-seat validator set can't hold them all.`
    : `${n(ops)} staking operators, ${n(S0)}–${n(S1)} validator seats.`;
  const b0 = best(S0), b1 = best(S1);
  $('s-lede').textContent = `Post-quantum signatures are far larger than today's, so designs under discussion cap the active set at ${n(S0)}–${n(S1)} validators. ` +
    `Keys move to it as compounding (0x02) validators. Even if every operator consolidates, ${n(S1)} seats leave out ${n(b1.operators_cut.small)} of the ${n(t.small.operators)} operators under 2,048 ETH, and ${n(S0)} seats leave out ${n(b0.operators_cut.small)}. ` +
    `That is ${pct(b1.eth_cut / d.eth)}–${pct(b0.eth_cut / d.eth)} of stake, so the Nakamoto coefficient barely moves; it counts the largest operators, not the ones leaving. Data through ${d.date}.`;
  $('t-validators').textContent = k(d.validators);
  $('t-operators').textContent = n(ops);
  $('t-small').textContent = `${n(t.small.operators)} of them under 2,048 ETH`;
  $('t-floor-addr').textContent = k(d.floor.address);
  $('t-floor-op').textContent = k(d.floor.operator);
  $('fresh').textContent = `Pintail data through ${d.date} (epoch ${n(d.epoch)}). Rebuilt daily.`;
  (document.querySelector('seat-curve') as SeatCurve).draw(d);

  // who loses a seat
  let S = S1, U: Cap['units'] = 'address';
  const seatsBox = $('c-seats');
  for (const s of d.seats) {
    const btn = document.createElement('button');
    btn.textContent = `${s / 1000}k seats`; btn.dataset.s = String(s);
    btn.addEventListener('click', () => { S = s; render(); });
    seatsBox.appendChild(btn);
  }
  document.querySelectorAll<HTMLButtonElement>('#c-units button').forEach((b) =>
    b.addEventListener('click', () => { U = b.dataset.u as Cap['units']; render(); }));
  function render() {
    seatsBox.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.s) === S)));
    document.querySelectorAll<HTMLButtonElement>('#c-units button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.u === U)));
    const rows = d.cap.filter((c) => c.units === U && c.seats === S);
    const minM = rows.find((c) => c.fits)?.max_eb, last = rows.at(-1)!;
    $('cut-call').innerHTML = `<strong>${n(S)} seats, ${U === 'address' ? 'per withdrawal address' : 'pooled per operator'}:</strong> ` +
      (last.operators_cut.small
        ? `at least ${n(last.operators_cut.small)} of ${n(t.small.operators)} small operators lose their seat however high MAX_EB goes`
        : `from MAX_EB ${n(rows.find((c) => !c.operators_cut.small && !c.operators_cut.mid)!.max_eb)} ETH every operator keeps a seat`) +
      `. Below ${n(minM ?? 0)} ETH, today's stake does not fit in ${n(S)} validators at all, so even the largest operators lose stake (shaded rows).`;
    const head = `<thead><tr><th>MAX_EB (ETH)</th><th>validators wanting a seat</th><th>lowest balance with a seat</th>` +
      `<th>operators under 2,048 ETH cut</th><th>≥2,048 ETH cut</th><th>top ${d.top_n} cut</th><th>stake cut</th><th>Nakamoto ⅓ / ½ / ⅔</th></tr></thead>`;
    const body = rows.map((c) => `<tr${c.fits ? '' : ' class="nofit"'}><td>${n(c.max_eb)}${c.fits ? '' : ' <small>too small</small>'}</td><td>${n(c.want)}</td><td>${c.lowest_kept ? `${n(c.lowest_kept)} ETH` : 'all fit'}</td>` +
      `<td><span class="bar" style="--w:${c.operators_cut.small / t.small.operators}"></span>${n(c.operators_cut.small)} <small>${pct(c.operators_cut.small / t.small.operators)}</small></td>` +
      `<td>${n(c.operators_cut.mid)}</td><td>${n(c.operators_cut.top)}</td><td>${pct(c.eth_cut / d.eth)}</td>` +
      `<td>${c.nakamoto.join(' / ')}</td></tr>`).join('');
    $('cut-table').innerHTML = head + `<tbody>${body}</tbody>` +
      `<tfoot><tr><td colspan="8">Today, with no cap: ${n(d.validators)} validators, Nakamoto ${d.nakamoto.join(' / ')}.</td></tr></tfoot>`;
  }
  render();

  // tiers
  const T = [['top', `top ${d.top_n} named operators`], ['mid', 'other operators with 2,048 ETH or more'], ['small', 'operators under 2,048 ETH']] as const;
  $('tier-table').innerHTML = `<thead><tr><th></th><th>operators</th><th>validators</th><th>stake</th><th>withdrawal addresses</th></tr></thead><tbody>` +
    T.map(([key, label]) => { const r = t[key]; return `<tr><td>${label}</td><td>${n(r.operators)}</td><td>${n(r.validators)} <small>${pct(r.validators / d.validators)}</small></td>` +
      `<td>${k(r.eth)} <small>${pct(r.eth / d.eth)}</small></td><td>${n(r.addresses)}</td></tr>`; }).join('') + '</tbody>';
  const s = t.small;
  $('addr-note').textContent = `Operators under 2,048 ETH are counted per fee-recipient or withdrawal cluster; their stake is ` +
    `${pct(s.unattributed / s.eth)} unattributed (mostly solo stakers), ${pct(s.rocket_pool / s.eth)} Rocket Pool and ${pct(s.lido / s.eth)} Lido. ` +
    `Most withdrawal addresses: ${d.most_addresses.slice(0, 6).map(([e, c]) => `${e} ${n(c)}`).join(', ')}. ` +
    `Many of one operator's addresses may belong to a single customer, who could merge them: a consolidation only needs the source's address to sign, and the stake then withdraws to the target's address. Merging different customers would put their stake behind one address.`;
}

main().catch((e) => { $('s-lede').textContent = `Could not load data: ${e.message}`; });
