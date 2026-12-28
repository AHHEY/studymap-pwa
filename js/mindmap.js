const BRANCH_COLOR_MAP = {
  blue: 'var(--b-blue)',
  teal: 'var(--b-teal)',
  amber: 'var(--b-amber)',
  violet: 'var(--b-violet)',
  rose: 'var(--b-rose)',
  emerald: 'var(--b-emerald)',
};

function resolveColor(c) {
  if (!c) return 'var(--primary)';
  return BRANCH_COLOR_MAP[c] || c;
}

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[m]));
}

export function badgeClass(badge) {
  if (badge === 'fix') return 'badge-fix';
  if (badge === 'exam') return 'badge-exam';
  if (badge === 'note') return 'badge-note';
  if (badge === 'example') return 'badge-example';
  return 'badge-note';
}

export class MindMapController {
  constructor({ viewport, stage, linksEl, nodesEl, onSelect }) {
    this.viewport = viewport;
    this.stage = stage;
    this.linksEl = linksEl;
    this.nodesEl = nodesEl;
    this.onSelect = onSelect;

    this.root = null;
    this.packId = null;
    this.collapsed = new Set();
    this.nodeMap = new Map();
    this.parentMap = new Map();
    this.colorMap = new Map();
    this.posMap = new Map();

    this.selectedId = null;
    this.searchTerm = '';
    this.importantOnly = false;
    this.getNodeMeta = () => ({ status: 'unseen', starred: false, hasNote: false });

    this.scale = 1;
    this.panX = 24;
    this.panY = 24;

    this.pointers = new Map();
    this.isDragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0, panX: 0, panY: 0 };
    this.pinchStart = null;

    this._bindEvents();
  }

  _bindEvents() {
    this.viewport.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.mm-toggle') || e.target.closest('.map-fab-zoom')) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      (e.target.closest('.mm-node') || this.viewport).setPointerCapture(e.pointerId);

      if (this.pointers.size === 1) {
        this.isDragging = true;
        this.dragMoved = false;
        this.dragStart = { x: e.clientX, y: e.clientY, panX: this.panX, panY: this.panY };
        this.pinchStart = null;
      } else if (this.pointers.size === 2) {
        this.isDragging = false;
        this.dragMoved = true;
        const pts = Array.from(this.pointers.values());
        const rect = this.viewport.getBoundingClientRect();
        this.pinchStart = {
          dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
          midX: (pts[0].x + pts[1].x) / 2 - rect.left,
          midY: (pts[0].y + pts[1].y) / 2 - rect.top,
          scale: this.scale,
          panX: this.panX,
          panY: this.panY,
        };
      }
    });

    this.viewport.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size === 2 && this.pinchStart) {
        const pts = Array.from(this.pointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const rect = this.viewport.getBoundingClientRect();
        const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
        const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
        const ratio = dist / this.pinchStart.dist;
        const newScale = Math.min(2.2, Math.max(0.28, this.pinchStart.scale * ratio));
        const worldX = (this.pinchStart.midX - this.pinchStart.panX) / this.pinchStart.scale;
        const worldY = (this.pinchStart.midY - this.pinchStart.panY) / this.pinchStart.scale;
        this.scale = newScale;
        this.panX = midX - worldX * newScale;
        this.panY = midY - worldY * newScale;
        this.applyTransform();
        return;
      }

      if (this.isDragging && this.pointers.size === 1) {
        const dx = e.clientX - this.dragStart.x;
        const dy = e.clientY - this.dragStart.y;
        if (Math.hypot(dx, dy) > 4) this.dragMoved = true;
        this.panX = this.dragStart.panX + dx;
        this.panY = this.dragStart.panY + dy;
        this.applyTransform();
      }
    });

    const endPointer = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.viewport.hasPointerCapture(e.pointerId)) {
        try { this.viewport.releasePointerCapture(e.pointerId); } catch {}
      }
      if (this.pointers.size < 2) this.pinchStart = null;
      if (this.pointers.size === 0) {
        this.isDragging = false;
        setTimeout(() => { this.dragMoved = false; }, 25);
      }
    };
    this.viewport.addEventListener('pointerup', endPointer);
    this.viewport.addEventListener('pointercancel', endPointer);

    this.viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.viewport.getBoundingClientRect();
      this.zoomBy(e.deltaY < 0 ? 1.12 : 0.89, e.clientX - rect.left, e.clientY - rect.top);
    }, { passive: false });
  }

  clear() {
    this.root = null;
    this.selectedId = null;
    this.nodesEl.replaceChildren();
    this.linksEl.replaceChildren();
    for (const map of [this.nodeMap,this.parentMap,this.colorMap,this.posMap,this.collapsed]) map.clear();
  }

  setPack(pack, getNodeMeta) {
    this.packId = pack.id;
    this.root = pack.root;
    this.getNodeMeta = getNodeMeta;
    this.collapsed.clear();
    this.nodeMap.clear();
    this.parentMap.clear();
    this.colorMap.clear();

    const index = (node, parent, depth, color) => {
      const c = depth === 0 ? 'var(--primary)' : (node.branchColor ? resolveColor(node.branchColor) : color);
      this.nodeMap.set(node.id, { node, depth, color: c });
      if (parent) this.parentMap.set(node.id, parent.id);
      this.colorMap.set(node.id, c);
      if (depth >= 2 && node.children && node.children.length > 0) {
        this.collapsed.add(node.id);
      }
      (node.children || []).forEach((ch) => index(ch, node, depth + 1, c));
    };
    index(this.root, null, 0, 'var(--primary)');
    this.selectedId = this.root.id;
    this.render();
    requestAnimationFrame(() => this.fit(true));
  }

  expandAncestors(id) {
    let cur = this.parentMap.get(id);
    while (cur) {
      this.collapsed.delete(cur);
      cur = this.parentMap.get(cur);
    }
  }

  expandToDepth(maxDepth) {
    this.collapsed.clear();
    this.nodeMap.forEach(({ node, depth }) => {
      if (depth >= maxDepth && node.children && node.children.length > 0) {
        this.collapsed.add(node.id);
      }
    });
    this.render();
    requestAnimationFrame(() => this.fit(true));
  }

  expandAll() {
    this.collapsed.clear();
    this.render();
    requestAnimationFrame(() => this.fit(true));
  }

  setSearch(term) {
    this.searchTerm = term || '';
    const t = this.searchTerm.trim().toLowerCase();
    if (t) {
      this.nodeMap.forEach(({ node }) => {
        if (this._matches(node, t)) this.expandAncestors(node.id);
      });
    }
    this.render();
  }

  setImportantOnly(flag) {
    this.importantOnly = Boolean(flag);
    if (this.importantOnly) {
      this.nodeMap.forEach(({ node }) => {
        if (node.badge === 'fix' || node.badge === 'exam') this.expandAncestors(node.id);
      });
    }
    this.render();
  }

  _matches(node, lowerTerm) {
    return [
      node.title,
      node.subtitle,
      node.syntax,
      ...(node.points || []),
    ].filter(Boolean).some((s) => String(s).toLowerCase().includes(lowerTerm));
  }

  focusNode(id) {
    if (!this.nodeMap.has(id)) return;
    this.expandAncestors(id);
    this.selectedId = id;
    this.render();
    const p = this.posMap.get(id);
    if (p) {
      const vw = this.viewport.clientWidth || 360;
      const vh = this.viewport.clientHeight || 500;
      const targetScale = Math.max(this.scale, vw < 640 ? 0.85 : 0.95);
      this.scale = Math.min(1.25, targetScale);
      this.panX = vw / 2 - (p.x + p.w / 2) * this.scale;
      this.panY = vh / 2 - (p.y + p.h / 2) * this.scale;
      this.applyTransform();
    }
  }

  zoomBy(factor, cx, cy) {
    const vw = this.viewport.clientWidth || 360;
    const vh = this.viewport.clientHeight || 500;
    const ax = cx !== undefined ? cx : vw / 2;
    const ay = cy !== undefined ? cy : vh / 2;
    const newScale = Math.min(2.2, Math.max(0.28, this.scale * factor));
    this.panX = ax - ((ax - this.panX) / this.scale) * newScale;
    this.panY = ay - ((ay - this.panY) / this.scale) * newScale;
    this.scale = newScale;
    this.applyTransform();
  }

  fit(readable = false) {
    const vw = this.viewport.clientWidth || 360;
    const vh = this.viewport.clientHeight || 480;
    const sw = parseFloat(this.stage.style.width) || 600;
    const sh = parseFloat(this.stage.style.height) || 400;
    const pad = vw < 640 ? 16 : 28;
    const s = Math.min((vw - pad * 2) / sw, (vh - pad * 2) / sh, 1.0);
    if (readable && this.root && s < .78 && vw < 640 && this.posMap.has(this.root.id)) {
      const pos = this.posMap.get(this.root.id);
      this.scale = .86;
      this.panX = 12 - pos.x * this.scale;
      this.panY = vh / 2 - (pos.y + pos.h/2) * this.scale;
      this.applyTransform();
      return;
    }
    this.scale = Math.max(0.32, s);
    this.panX = Math.max(10, (vw - sw * this.scale) / 2);
    this.panY = Math.max(10, (vh - sh * this.scale) / 2);
    this.applyTransform();
  }

  applyTransform() {
    this.stage.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
  }

  getBreadcrumb(id) {
    const chain = [];
    let cur = id;
    while (cur && this.nodeMap.has(cur)) {
      chain.unshift(this.nodeMap.get(cur).node.title);
      cur = this.parentMap.get(cur);
    }
    return chain;
  }

  render() {
    if (!this.root) return;
    this.nodesEl.innerHTML = '';
    this.linksEl.innerHTML = '';

    const visible = [];
    const collect = (node, depth) => {
      visible.push({ node, depth });
      if (!this.collapsed.has(node.id) && node.children) {
        node.children.forEach((ch) => collect(ch, depth + 1));
      }
    };
    collect(this.root, 0);

    const lower = this.searchTerm.trim().toLowerCase();
    const anyFilter = Boolean(lower) || this.importantOnly;
    const matchedIds = new Set();
    if (lower) {
      this.nodeMap.forEach(({ node }) => {
        if (this._matches(node, lower)) matchedIds.add(node.id);
      });
    }

    const domMap = new Map();
    visible.forEach(({ node, depth }) => {
      const color = this.colorMap.get(node.id);
      const meta = this.getNodeMeta(node.id);
      const el = document.createElement('div');
      el.className = 'mm-node ' + (depth === 0 ? 'mm-node-root' : depth === 1 ? 'mm-node-l1' : 'mm-node-l2');
      if (depth > 0) el.style.borderLeftColor = color;
      if (node.id === this.selectedId) el.classList.add('selected');

      const isHit = lower ? matchedIds.has(node.id) : (this.importantOnly && (node.badge === 'fix' || node.badge === 'exam'));
      if (anyFilter) {
        if (isHit) el.classList.add('matched');
        else if (depth > 0) el.classList.add('dimmed');
      }

      const badges = [];
      if (node.badge && node.badgeLabel) {
        badges.push(`<span class="badge ${badgeClass(node.badge)}">${escapeHtml(node.badgeLabel)}</span>`);
      }
      if (meta.status === 'mastered') {
        badges.push('<span class="badge badge-status-mastered">已掌握</span>');
      } else if (meta.status === 'review') {
        badges.push('<span class="badge badge-status-review">待复习</span>');
      }

      const icons = [];
      if (meta.starred) icons.push('<span style="color:var(--star)">★</span>');
      if (meta.hasNote) icons.push('<span title="有备注">📝</span>');

      el.innerHTML = `
        <div class="mm-node-title">${escapeHtml(node.title)}</div>
        ${node.subtitle ? `<div class="mm-node-sub">${escapeHtml(node.subtitle)}</div>` : ''}
        ${(badges.length || icons.length) ? `
          <div class="mm-node-meta">
            <div style="display:flex; flex-wrap:wrap; gap:4px;">${badges.join('')}</div>
            <div class="mm-node-icons">${icons.join('')}</div>
          </div>` : ''}
      `;

      if (this.mask?.has(node.id)) {
        el.innerHTML = '<div class="mm-node-title">轻点揭晓</div>';
        el.classList.add('masked');
      }
      if (!this.mask && node.children && node.children.length > 0) {
        const btn = document.createElement('button');
        const isCol = this.collapsed.has(node.id);
        btn.className = 'mm-toggle';
        btn.textContent = isCol ? `+${node.children.length}` : '−';
        btn.style.borderColor = color;
        btn.style.color = isCol ? color : 'var(--text-muted)';
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.collapsed.has(node.id)) this.collapsed.delete(node.id);
          else this.collapsed.add(node.id);
          this.render();
        });
        el.appendChild(btn);
      }

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.dragMoved) return;
        if (this.mask) {
          this.reveal(node.id);
          return;
        }
        this.selectedId = node.id;
        this.render();
        if (this.onSelect) this.onSelect(node.id);
      });

      this.nodesEl.appendChild(el);
      domMap.set(node.id, el);
    });

    const gapX = 52;
    const gapY = 14;
    const dims = new Map();
    visible.forEach(({ node }) => {
      const el = domMap.get(node.id);
      dims.set(node.id, { w: el.offsetWidth, h: el.offsetHeight });
    });

    const subH = new Map();
    const calcH = (node) => {
      const { h } = dims.get(node.id);
      if (this.collapsed.has(node.id) || !node.children || !node.children.length) {
        subH.set(node.id, h);
        return h;
      }
      let sum = 0;
      node.children.forEach((ch, i) => {
        sum += calcH(ch);
        if (i > 0) sum += gapY;
      });
      const val = Math.max(h, sum);
      subH.set(node.id, val);
      return val;
    };
    calcH(this.root);

    this.posMap.clear();
    const place = (node, x, topY) => {
      const { w, h } = dims.get(node.id);
      const sh = subH.get(node.id);
      if (this.collapsed.has(node.id) || !node.children || !node.children.length) {
        this.posMap.set(node.id, { x, y: topY + (sh - h) / 2, w, h });
        return;
      }
      let cy = topY;
      const centers = [];
      node.children.forEach((ch) => {
        place(ch, x + w + gapX, cy);
        const cp = this.posMap.get(ch.id);
        centers.push(cp.y + cp.h / 2);
        cy += subH.get(ch.id) + gapY;
      });
      const mid = (centers[0] + centers[centers.length - 1]) / 2;
      this.posMap.set(node.id, { x, y: mid - h / 2, w, h });
    };
    place(this.root, 20, 20);

    let maxX = 0;
    let maxY = 0;
    this.posMap.forEach((p, id) => {
      const el = domMap.get(id);
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
      maxX = Math.max(maxX, p.x + p.w);
      maxY = Math.max(maxY, p.y + p.h);
    });

    const sw = maxX + 54;
    const sh = maxY + 54;
    this.stage.style.width = `${sw}px`;
    this.stage.style.height = `${sh}px`;
    this.linksEl.setAttribute('width', sw);
    this.linksEl.setAttribute('height', sh);

    const svgNS = 'http://www.w3.org/2000/svg';
    const drawEdges = (node) => {
      if (this.collapsed.has(node.id) || !node.children) return;
      const pp = this.posMap.get(node.id);
      node.children.forEach((ch) => {
        const cp = this.posMap.get(ch.id);
        const x1 = pp.x + pp.w;
        const y1 = pp.y + pp.h / 2;
        const x2 = cp.x;
        const y2 = cp.y + cp.h / 2;
        const mx = (x1 + x2) / 2;
        const path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`);
        path.setAttribute('class', 'mm-link' + (anyFilter ? ' dimmed' : ''));
        path.style.stroke = this.colorMap.get(ch.id);
        this.linksEl.appendChild(path);
        drawEdges(ch);
      });
    };
    drawEdges(this.root);
    this.applyTransform();
  }
}
