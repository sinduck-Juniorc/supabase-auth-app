const mountains = [
  {name:'북한산', file:'bukhansan', visits:7533114, center:[126.977,37.658]},
  {name:'지리산', file:'jirisan', visits:3227019, center:[127.677,35.337]},
  {name:'팔공산', file:'palgongsan', visits:3000235, center:[128.695,36.016]},
  {name:'무등산', file:'mudeungsan', visits:2485851, center:[126.988,35.134]},
  {name:'내장산', file:'naejangsan', visits:2206914, center:[126.893,35.480]}
];

class TrekkingMap {
  constructor(canvas, caption) {
    this.canvas = canvas;
    this.caption = caption;
    this.ctx = canvas.getContext('2d');
    this.route = [];
    this.lines = [];
    this.pointers = new Map();
    this.zoom = 1;
    this.offset = [0, 0];
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      this.scaleAt(event.offsetX, event.offsetY, Math.exp(-event.deltaY * .002));
    }, {passive:false});
    canvas.addEventListener('pointerdown', event => {
      canvas.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, [event.offsetX, event.offsetY]);
    });
    canvas.addEventListener('pointermove', event => {
      const before = this.pointers.get(event.pointerId);
      if (!before) return;
      const next = [event.offsetX, event.offsetY];
      const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
      this.pointers.set(event.pointerId, next);
      if (other) {
        const ratio = Math.hypot(next[0]-other[0], next[1]-other[1]) /
          Math.max(1, Math.hypot(before[0]-other[0], before[1]-other[1]));
        this.scaleAt((before[0]+other[0])/2, (before[1]+other[1])/2, ratio);
      }
      this.offset[0] += (next[0]-before[0])/(other ? 2 : 1);
      this.offset[1] += (next[1]-before[1])/(other ? 2 : 1);
      this.draw();
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      canvas.addEventListener(event, e => this.pointers.delete(e.pointerId));
    }
  }

  async select(mountain) {
    if (this.mountain === mountain) return;
    this.mountain = mountain;
    this.lines = [];
    this.bounds = null;
    this.caption.textContent = '등산로를 불러오는 중';
    this.fit();
    try {
      const response = await fetch(mountain.file + '.json');
      if (!response.ok) throw new Error('trail data missing');
      const data = await response.json();
      if (this.mountain !== mountain || !this.canvas.isConnected) return;
      this.lines = data.lines;
      this.bounds = null;
      this.caption.textContent = data.source;
      this.draw();
    } catch {
      if (this.mountain !== mountain) return;
      this.caption.textContent = '기본 등산로 데이터 없음 · GPS 경로 표시 가능';
      this.draw();
    }
  }

  dispose() { this.observer.disconnect(); }

  setRoute(route) {
    this.route = route;
    if (!this.lines.length && this.zoom === 1 && this.offset.every(x => x === 0)) this.bounds = null;
    this.draw();
  }

  fitRoute() {
    if (!this.route.length) return;
    this.bounds = this.extent(this.route);
    this.zoom = 1;
    this.offset = [0, 0];
    this.draw();
  }

  fit() {
    this.bounds = null;
    this.zoom = 1;
    this.offset = [0, 0];
    this.draw();
  }

  scaleAt(x, y, factor) {
    const zoom = Math.min(24, Math.max(.5, this.zoom * factor));
    const ratio = zoom / this.zoom;
    const dx = x - this.canvas.clientWidth / 2;
    const dy = y - this.canvas.clientHeight / 2;
    this.offset = [dx - (dx-this.offset[0])*ratio, dy - (dy-this.offset[1])*ratio];
    this.zoom = zoom;
    this.draw();
  }

  extent(points) {
    const [lon, lat] = this.mountain.center;
    const bounds = points.length ? [Infinity, Infinity, -Infinity, -Infinity]
      : [lon-.028, lat-.022, lon+.028, lat+.022];
    for (const [x,y] of points) {
      bounds[0] = Math.min(bounds[0],x);
      bounds[1] = Math.min(bounds[1],y);
      bounds[2] = Math.max(bounds[2],x);
      bounds[3] = Math.max(bounds[3],y);
    }
    return bounds;
  }

  draw() {
    if (!this.mountain) return;
    const {canvas,ctx} = this;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) {
      canvas.width = Math.round(w*dpr);
      canvas.height = Math.round(h*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.fillStyle = '#e8ecde';
    ctx.fillRect(0,0,w,h);

    this.bounds ||= this.extent(this.lines.length ? this.lines.flat() : this.route);
    const [xmin,ymin,xmax,ymax] = this.bounds;
    const lon = (xmin+xmax)/2, lat = (ymin+ymax)/2;
    const stretch = Math.cos(lat * Math.PI/180);
    const pixelsPerDegree = Math.min((w-40)/Math.max(.0015,(xmax-xmin)*stretch),
      (h-40)/Math.max(.0015,ymax-ymin)) * this.zoom;
    const [dx,dy] = this.offset;
    const project = ([x,y]) => [w/2+dx+(x-lon)*stretch*pixelsPerDegree,
      h/2+dy-(y-lat)*pixelsPerDegree];
    const grid = w > 280 ? 48 : 36;
    ctx.beginPath();
    ctx.strokeStyle = '#d6dfd1';
    ctx.lineWidth = 1;
    for (let x = (dx % grid + grid) % grid; x < w; x+=grid) { ctx.moveTo(x,0); ctx.lineTo(x,h); }
    for (let y = (dy % grid + grid) % grid; y < h; y+=grid) { ctx.moveTo(0,y); ctx.lineTo(w,y); }
    ctx.stroke();
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    for (const line of this.lines) {
      line.forEach((point,i) => i ? ctx.lineTo(...project(point)) : ctx.moveTo(...project(point)));
    }
    ctx.strokeStyle = '#49765c';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (this.route.length) {
      ctx.beginPath();
      this.route.forEach((point,i) => i && point[2] ? ctx.lineTo(...project(point)) : ctx.moveTo(...project(point)));
      ctx.strokeStyle = '#fffdf4';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = '#bd562f';
      ctx.lineWidth = 4;
      ctx.stroke();
      for (const point of [this.route[0], this.route.at(-1)]) {
        ctx.beginPath();
        ctx.arc(...project(point), 5, 0, Math.PI*2);
        ctx.fillStyle = '#bd562f';
        ctx.strokeStyle = '#fffdf4';
        ctx.lineWidth = 2;
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#294a3b';
    ctx.font = 'bold 12px system-ui';
    ctx.fillText('↑ 북', w - 37, 20);
    const targetMeters = 72 * 111195 / pixelsPerDegree;
    const power = 10 ** Math.floor(Math.log10(targetMeters));
    const meters = (targetMeters/power >= 5 ? 5 : targetMeters/power >= 2 ? 2 : 1) * power;
    const length = meters * pixelsPerDegree / 111195;
    ctx.fillText(meters >= 1000 ? meters/1000+' km' : meters+' m', 12, h-17);
    ctx.fillRect(12, h-12, length, 2);
  }
}
