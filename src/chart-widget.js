// A small line chart of values over the animated map's timeline, in a corner of the map and synced to
// playback: TimelineAnimationWidget calls setTime(t) on every chart in window.__mapCharts as its clock
// moves (and the video exporter's frames go through the same clock, so the video shows it too).
//
// A pop-up, as the Camera panel: the playback bar's chart button (📈) opens and closes it (setOpen /
// isOpen), and so does its ✕. Closed, it takes no room in its corner. It opens with the map when `open`
// is set; in the video (a headless browser) it is always open, the video's own overlays deciding whether
// it shows.
//
// Generic: any series of values on the shared clock. draw_animated_map makes one from a raster series'
// values (the area's mean NDVI per 16 days, rainfall per month...), but nothing here knows about rasters.
//
// Props:
//   series: [{ name, color, starts, ends, values }]: one line each; a value covers [start, end) in
//           timeline seconds and is plotted at the middle of it. null values leave a gap.
//   domain: [start, end] of the x axis in timeline seconds (defaults to the series' own span).
//   labels: [first, last]: text under the two ends of the x axis (e.g. "Jan 2024", "Dec 2024").
//   title:  above the chart, e.g. "Rainfall (mm)"; the value at the current time is shown beside it.
//   chartStyle: 'marker': the whole series, with a dashed line at the current time;
//           'grow': the line drawn up to the current time.
//   open:   open when the map opens (else from the playback bar's chart button).
//   placement: a corner of the map, as deck's other widgets: beside the corner's others (above the legend),
//            out of their flow, so they stay put when it opens and closes. Where the playback bar (#timeline-controls,
//            across the middle of the bottom or top) would cover the chart, on a narrow map, the chart moves
//            up (or down) clear of it; on a wide map, or in the video (no bar), it stays in the corner.

import { Widget } from '@deck.gl/core';
import { MENU_SURFACE } from './widget-theme';

const W = 260, H = 132;                                  // chart area in px, axes and labels included
const PAD = { left: 40, right: 10, top: 8, bottom: 22 };
const FONT = '11px/1.2 system-ui,-apple-system,Segoe UI,sans-serif';
const BAR_GAP = 8;
const CHART_GAP = 4;                                     // px between the chart and the widget below it
const EDGE = 'var(--widget-margin, 12px)';               // deck's gap between its widgets and the map's edge
const REPLACE_MS = 1000;                                 // how often to check its place again (see _place)                                       // px between the chart and the playback bar

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function colorCss(c) {
  if (Array.isArray(c)) {
    const a = c.length > 3 ? c[3] / 255 : 1;
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }
  return c || '#4fc3f7';
}

// Decimals for the whole range, the same for every label: 0.35 (NDVI), 21.5 (degrees), 240 (mm).
function formatter(lo, hi) {
  const span = Math.abs(hi - lo);
  const places = span < 2 ? 2 : span < 20 ? 1 : 0;
  return function (v) { return Number.isFinite(v) ? v.toFixed(places) : '–'; };
}

// The series as points (x = middle of each value's period) in timeline seconds.
function pointsOf(s) {
  const out = [];
  const n = Math.min((s.starts || []).length, (s.ends || []).length, (s.values || []).length);
  for (let i = 0; i < n; i++) {
    out.push({ t: (s.starts[i] + s.ends[i]) / 2, start: s.starts[i], end: s.ends[i], v: s.values[i] });
  }
  return out;
}

export class ChartWidget extends Widget {
  placement = 'bottom-right';
  className = 'map-chart-widget';

  constructor(props) {
    super(props, ChartWidget.defaultProps);
    // A class field would otherwise override the corner the page asked for.
    if (props && props.placement) this.placement = props.placement;
    this._t = 0;
    this._root = null;
    // The video exporter (headless) shows it whenever the video's chart overlay is on.
    this._headless = typeof navigator !== 'undefined' && !!navigator.webdriver;
    this._open = this._headless || !!this.props.open;
    this._parts = null;
    this._prepare();
  }

  _prepare() {
    const series = (this.props.series || []).map(function (s) {
      return { name: s.name || '', color: colorCss(s.color), points: pointsOf(s) };
    });
    const vals = [], ts = [];
    series.forEach(function (s) {
      s.points.forEach(function (p) {
        if (Number.isFinite(p.v)) vals.push(p.v);
        ts.push(p.start, p.end);
      });
    });
    let lo = vals.length ? Math.min.apply(null, vals) : 0;
    let hi = vals.length ? Math.max.apply(null, vals) : 1;
    if (!(hi > lo)) { const d = Math.abs(lo) * 0.1 || 1; lo -= d; hi += d; }
    const padV = (hi - lo) * 0.06;
    const dom = this.props.domain && this.props.domain.length === 2 ? this.props.domain
      : [ts.length ? Math.min.apply(null, ts) : 0, ts.length ? Math.max.apply(null, ts) : 1];
    this._series = series;
    this._y = [lo - padV, hi + padV];
    this._ticks = [lo, (lo + hi) / 2, hi];
    this._fmt = formatter(lo, hi);
    this._x = dom[1] > dom[0] ? dom : [dom[0], dom[0] + 1];
  }

  setProps(props) {
    if (super.setProps) super.setProps(props);
    this._prepare();
    this._parts = null;
    this._update();
  }

  onAdd() {
    (window.__mapCharts = window.__mapCharts || []).push(this);
    const self = this;
    this._onResize = function () { self._placed = false; self._update(); };
    window.addEventListener('resize', this._onResize);
  }

  onRemove() {
    const all = window.__mapCharts || [];
    const k = all.indexOf(this);
    if (k >= 0) all.splice(k, 1);
    if (this._onResize) window.removeEventListener('resize', this._onResize);
    this._root = null;
    this._parts = null;
  }

  isOpen() { return this._open; }

  setOpen(open) {
    this._open = !!open;
    if (this._root) this._root.style.display = this._open ? '' : 'none';
    // Every chart finds its place again: one opening or closing moves the ones stacked beyond it.
    (window.__mapCharts || [this]).forEach(function (c) { c._placed = false; c._update(); });
  }

  // The timeline's current time (seconds since its start).
  setTime(t) {
    if (t === this._t && this._parts) return;
    this._t = t;
    this._update();
  }

  _sx(t) {
    const f = (t - this._x[0]) / (this._x[1] - this._x[0]);
    return PAD.left + Math.max(0, Math.min(1, f)) * (W - PAD.left - PAD.right);
  }

  _sy(v) {
    const f = (v - this._y[0]) / (this._y[1] - this._y[0]);
    return H - PAD.bottom - f * (H - PAD.top - PAD.bottom);
  }

  // An SVG path through the points (a gap at null values), up to time `upTo` (Infinity = all of it), the
  // last piece interpolated so the line grows smoothly.
  _path(points, upTo) {
    let d = '', pen = false, prev = null;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!Number.isFinite(p.v)) { pen = false; prev = null; continue; }
      if (p.t > upTo) {
        if (prev && pen) {
          const f = (upTo - prev.t) / (p.t - prev.t);
          d += 'L' + this._sx(upTo).toFixed(1) + ' ' + this._sy(prev.v + (p.v - prev.v) * f).toFixed(1);
        }
        break;
      }
      d += (pen ? 'L' : 'M') + this._sx(p.t).toFixed(1) + ' ' + this._sy(p.v).toFixed(1);
      pen = true; prev = p;
    }
    return d;
  }

  // The value of the period holding time t (the last one started), or null.
  _valueAt(points, t) {
    let v = null;
    for (let i = 0; i < points.length && points[i].start <= t; i++) v = points[i].v;
    return Number.isFinite(v) ? v : null;
  }

  _build(root) {
    const self = this, grow = this.props.chartStyle === 'grow';
    const ticks = this._ticks.map(function (v) {
      const y = self._sy(v).toFixed(1);
      return '<line x1="' + PAD.left + '" x2="' + (W - PAD.right) + '" y1="' + y + '" y2="' + y +
        '" stroke="currentColor" stroke-opacity="0.15"/>' +
        '<text x="' + (PAD.left - 5) + '" y="' + y + '" dy="0.32em" text-anchor="end" fill="currentColor" ' +
        'fill-opacity="0.75">' + escapeHtml(self._fmt(v)) + '</text>';
    }).join('');
    const labels = this.props.labels || [];
    const xl = labels.length ? '<text x="' + PAD.left + '" y="' + (H - 6) + '" fill="currentColor" fill-opacity="0.75">' +
      escapeHtml(labels[0] || '') + '</text><text x="' + (W - PAD.right) + '" y="' + (H - 6) +
      '" text-anchor="end" fill="currentColor" fill-opacity="0.75">' + escapeHtml(labels[labels.length - 1] || '') +
      '</text>' : '';
    const lines = this._series.map(function (s, k) {
      return '<path data-k="' + k + '" d="' + (grow ? '' : self._path(s.points, Infinity)) +
        '" fill="none" stroke="' + escapeHtml(s.color) + '" stroke-width="2" stroke-linejoin="round" ' +
        'stroke-linecap="round"/>' +
        '<circle data-k="' + k + '" r="3" fill="' + escapeHtml(s.color) + '" style="display:none"/>';
    }).join('');
    const names = this._series.length > 1 ? '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:2px;">' +
      this._series.map(function (s) {
        return '<span><span style="display:inline-block;width:10px;height:3px;border-radius:2px;vertical-align:middle;' +
          'margin-right:4px;background:' + escapeHtml(s.color) + '"></span>' + escapeHtml(s.name) + '</span>';
      }).join('') + '</div>' : '';
    root.innerHTML =
      '<div class="map-chart" style="' + MENU_SURFACE + 'padding:8px 10px 6px;font:' + FONT +
      ';pointer-events:auto;">' +
      '<div style="display:flex;justify-content:space-between;gap:12px;font-weight:600;margin-bottom:2px;">' +
      '<span style="flex:1;">' + escapeHtml(this.props.title || '') + '</span><span data-role="value" ' +
      'style="font-variant-numeric:tabular-nums;"></span>' +
      // No close button in the video, where nothing can be clicked.
      (this._headless ? '' : '<button data-role="close" title="Close" style="background:none;border:0;' +
        'color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:0 0 0 4px;">✕</button>') + '</div>' +
      '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" style="display:block;font:' + FONT +
      ';overflow:visible;">' + ticks + xl + lines +
      '<line data-role="marker" y1="' + PAD.top + '" y2="' + (H - PAD.bottom) + '" stroke="currentColor" ' +
      'stroke-opacity="0.8" stroke-dasharray="3 3"' + (grow ? ' style="display:none"' : '') + '/></svg>' + names + '</div>';
    const close = root.querySelector('[data-role="close"]');
    if (close) close.addEventListener('click', function () { self.setOpen(false); });
    this._parts = {
      box: root.querySelector('.map-chart'),
      value: root.querySelector('[data-role="value"]'),
      marker: root.querySelector('[data-role="marker"]'),
      paths: Array.from(root.querySelectorAll('path')),
      heads: Array.from(root.querySelectorAll('circle')),
    };
  }

  // Clear of the playback bar where they overlap: the chart's margin on its edge of the map, just enough.
  // Measured again after a resize, and until the bar is there (it is made once the map has loaded).
  _clearBar() {
    const box = this._parts && this._parts.box, bar = document.getElementById('timeline-controls');
    if (!box || !bar) return false;
    const vert = (this.placement || 'bottom-right').split('-')[0];
    box.style.margin = '0';
    const c = box.getBoundingClientRect(), b = bar.getBoundingClientRect();
    if (!b.width || !c.width) return true;   // hidden (the video): nothing to clear
    const across = c.left < b.right && b.left < c.right;
    const need = vert === 'top' ? b.bottom + BAR_GAP - c.top : c.bottom - (b.top - BAR_GAP);
    if (across && need > 0) box.style['margin' + (vert === 'top' ? 'Top' : 'Bottom')] = Math.ceil(need) + 'px';
    return true;
  }

  // Its place: CHART_GAP beyond the corner's other widgets (the legend: deck gives each its own margin), or
  // EDGE from the map's edge when none shows (the video can hide the legend); then clear of the playback
  // bar. Checked again every REPLACE_MS while it shows, as the legend can come or change after it.
  _place() {
    const root = this._root;
    if (!root || !root.parentElement) return false;
    const vert = (this.placement || 'bottom-right').split('-')[0];
    const siblings = Array.from(root.parentElement.children);
    const others = siblings.some(function (el) {
      return el !== root && !el.classList.contains('map-chart-widget') && el.offsetHeight > 0;
    });
    // Charts earlier in the same corner: this one goes beyond them, so they stack instead of overlapping.
    let stacked = 0;
    for (const el of siblings) {
      if (el === root) break;
      if (el.classList.contains('map-chart-widget') && el.offsetHeight > 0) stacked += el.offsetHeight + CHART_GAP;
    }
    const base = others ? CHART_GAP + 'px' : EDGE;
    root.style[vert === 'top' ? 'marginTop' : 'marginBottom'] = stacked ? 'calc(' + base + ' + ' + stacked + 'px)' : base;
    return stacked ? true : this._clearBar();   // the lowest chart keeps clear of the bar; the rest stack on it
  }

  _update() {
    if (!this._root) return;
    if (!this._parts) { this._build(this._root); this._placed = false; }
    const now = Date.now();
    if (this._open && (!this._placed || now - (this._placedAt || 0) > REPLACE_MS)) {
      this._placed = this._place();
      this._placedAt = now;
    }
    const self = this, t = this._t, P = this._parts, grow = this.props.chartStyle === 'grow';
    if (grow) {
      this._series.forEach(function (s, k) {
        P.paths[k].setAttribute('d', self._path(s.points, t));
        const v = self._valueAt(s.points, t), head = P.heads[k];
        // The head of the line: where it has got to (on the line between two periods' middles).
        const d = P.paths[k].getAttribute('d');
        const m = d && /([\d.]+) ([\d.]+)$/.exec(d);
        if (m && v !== null) {
          head.setAttribute('cx', m[1]); head.setAttribute('cy', m[2]); head.style.display = '';
        } else head.style.display = 'none';
      });
    } else {
      const x = this._sx(t).toFixed(1);
      P.marker.setAttribute('x1', x); P.marker.setAttribute('x2', x);
    }
    if (P.value) {
      const one = this._series.length === 1 ? this._valueAt(this._series[0].points, t) : null;
      P.value.textContent = one === null ? '' : this._fmt(one);
    }
  }

  onRenderHTML(rootElement) {
    if (this._root !== rootElement) { this._root = rootElement; this._parts = null; }
    // Out of the corner's flow, just beyond the corner's other widgets (above the legend in a bottom corner,
    // below the buttons in a top one), so opening and closing it never moves them, as the map clock.
    const [vert, horiz] = (this.placement || 'bottom-right').split('-');
    Object.assign(rootElement.style, {
      position: 'absolute', top: '', bottom: '', left: '', right: '', margin: '0', zIndex: '1',
    });
    rootElement.style[vert === 'top' ? 'top' : 'bottom'] = '100%';
    rootElement.style[horiz === 'left' ? 'left' : 'right'] = EDGE;   // in line with the corner's widgets
    rootElement.style.display = this._open ? '' : 'none';
    this._update();
  }
}

ChartWidget.defaultProps = {
  ...Widget.defaultProps,
  id: 'map-chart',
  placement: 'bottom-right',
  series: [],
  domain: null,
  labels: [],
  title: '',
  chartStyle: 'marker',
  open: false
};
