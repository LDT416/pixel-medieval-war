type Point = { x: number; y: number };

export interface GestureCamera {
    distance: () => number;
    eclipse?: () => boolean;
    clampZoom: (d: number) => number;
    zoom: (d: number) => void;
    move: (x: number, z: number) => void;
    touch: () => void;
    rotate: (angle: number) => void;
    /** Optional check whether right-mouse drag should pan the camera (when no friendly units are selected). */
    canRightPan?: () => boolean;
    /** Optional check whether battlefield input is blocked by a modal dialog or focused input. */
    isBlocked?: () => boolean;
}

export function viewElevation(distance: number, eclipse = false) {
    const t = Math.min(1, Math.max(0, (distance - 300) / 600));
    if (eclipse && distance < 220) return (8 + 31 * Math.min(1, Math.max(0, (distance - 110) / 110))) * Math.PI / 180;
    return (39 + 32 * t * t * (3 - 2 * t)) * Math.PI / 180;
}

/** 平面与屏幕射线的交点相对相机注视点的偏移（场景单位）。 */
export function groundOffset(nx: number, ny: number, d: number, aspect: number, eclipse = false) {
    const angle = viewElevation(d, eclipse), f = Math.tan(14 * Math.PI / 180);
    const denom = Math.sin(angle) - ny * f * Math.cos(angle);
    if (eclipse && denom < .08) return { x: d * nx * f * aspect * 4, z: -d * 4 };
    const safeDenom = Math.abs(denom) < 0.08 ? (denom >= 0 ? 0.08 : -0.08) : denom;
    const t = d * Math.sin(angle) / safeDenom;
    return { x: t * nx * f * aspect, z: d * Math.cos(angle) + t * (-Math.cos(angle) - ny * f * Math.sin(angle)) };
}

export class CameraGestures {
    private fingers = new Map<number, Point>();
    private initial: Point | null = null;
    private lastTap: { p: Point; time: number } | null = null;
    private lastMove = 0;
    private velocity = { x: 0, z: 0 };
    private multi = false;
    private mode: 'pan' | 'rotate' = 'pan';
    private rotatePointer = -1;
    private rotateLastX = 0;

    constructor(private canvas: HTMLCanvasElement, private camera: GestureCamera) {
        canvas.addEventListener('pointerdown', this.down);
        canvas.addEventListener('pointermove', this.move);
        canvas.addEventListener('pointerup', e => this.release(e, false));
        canvas.addEventListener('pointercancel', e => this.release(e, true));
        canvas.addEventListener('lostpointercapture', e => this.release(e, true));
        canvas.addEventListener('contextmenu', e => e.preventDefault(), { capture: true });
        canvas.addEventListener('gesturestart', e => e.preventDefault(), { passive: false });
        canvas.addEventListener('wheel', e => {
            if (this.camera.isBlocked?.()) return;
            e.preventDefault();
            camera.touch();
            this.zoomAt(
                { x: e.clientX, y: e.clientY },
                camera.distance() * Math.exp(Math.sign(e.deltaY) * Math.min(.3, Math.abs(e.deltaY) * .0018)),
            );
        }, { passive: false });
    }

    /** Cancel an active touch/pointer camera gesture (used when touch transitions to long-press order drag). */
    cancelPointer(pointerId: number) {
        if (pointerId === this.rotatePointer) {
            this.rotatePointer = -1;
            this.mode = 'pan';
        }
        this.fingers.delete(pointerId);
        this.velocity = { x: 0, z: 0 };
        this.initial = null;
        this.multi = false;
        this.canvas.classList.remove('dragging');
    }

    private offset(p: Point, d: number) {
        const b = this.canvas.getBoundingClientRect();
        return groundOffset(
            (p.x - b.left) / Math.max(1, b.width) * 2 - 1,
            1 - (p.y - b.top) / Math.max(1, b.height) * 2,
            d,
            Math.max(0.2, b.width / Math.max(1, b.height)),
            this.camera.eclipse?.(),
        );
    }

    private zoomAt(at: Point, next: number) {
        const d = this.camera.clampZoom(next), a = this.offset(at, this.camera.distance()), b = this.offset(at, d);
        this.camera.move(a.x - b.x, a.z - b.z);
        this.camera.zoom(d);
    }

    private pair() {
        const [a, b] = this.fingers.values();
        return b ? { p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, span: Math.hypot(a.x - b.x, a.y - b.y) } : { p: a, span: 0 };
    }

    private down = (e: PointerEvent) => {
        if (this.camera.isBlocked?.()) return;
        if (e.pointerType === 'mouse') {
            const isMiddle = e.button === 1;
            const isAltLeft = e.button === 0 && e.altKey;
            const isRightPan = e.button === 2 && !e.altKey && !e.ctrlKey && !e.shiftKey && !!this.camera.canRightPan?.();
            if (!isMiddle && !isAltLeft && !isRightPan) return;
            e.preventDefault();

            if (isMiddle && e.altKey) {
                this.camera.touch();
                this.mode = 'rotate';
                this.rotatePointer = e.pointerId;
                this.rotateLastX = e.clientX;
                this.velocity = { x: 0, z: 0 };
                try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
                this.canvas.classList.add('dragging');
                return;
            }

            this.mode = 'pan';
            this.camera.touch();
            const p = { x: e.clientX, y: e.clientY };
            this.fingers.set(e.pointerId, p);
            try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
            this.initial = p;
            this.multi = false;
            this.velocity = { x: 0, z: 0 };
            this.lastMove = e.timeStamp;
            this.canvas.classList.add('dragging');
            return;
        }

        this.mode = 'pan';
        this.camera.touch();
        const p = { x: e.clientX, y: e.clientY };
        this.fingers.set(e.pointerId, p);
        try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        this.initial = this.fingers.size === 1 ? p : null;
        this.multi = this.fingers.size > 1;
        this.velocity = { x: 0, z: 0 };
        this.lastMove = e.timeStamp;
        this.canvas.classList.add('dragging');
    };

    private move = (e: PointerEvent) => {
        if (this.mode === 'rotate' && e.pointerId === this.rotatePointer) {
            const dx = e.clientX - this.rotateLastX;
            this.rotateLastX = e.clientX;
            if (dx !== 0) {
                this.camera.touch();
                this.camera.rotate(-dx * 0.0055);
            }
            return;
        }
        if (!this.fingers.has(e.pointerId)) return;
        const angle = () => {
            const [a, b] = this.fingers.values();
            return b ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
        };
        const before = angle();
        const prev = this.pair();
        this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const next = this.pair();
        if (this.fingers.size === 2) this.camera.rotate(angle() - before);
        const d = this.camera.distance();
        const zoom = next.span > 2 && prev.span > 2 ? this.camera.clampZoom(d * prev.span / next.span) : d;
        const from = this.offset(prev.p, d), to = this.offset(next.p, zoom);
        const dx = from.x - to.x, dz = from.z - to.z;
        const dt = Math.max(8, e.timeStamp - this.lastMove) / 1000;
        this.velocity = { x: dx / dt, z: dz / dt };
        this.lastMove = e.timeStamp;
        this.camera.touch();
        this.camera.move(dx, dz);
        this.camera.zoom(zoom);
    };

    private release(e: PointerEvent, cancel: boolean) {
        if (this.mode === 'rotate' && e.pointerId === this.rotatePointer) {
            this.rotatePointer = -1;
            this.mode = 'pan';
            this.canvas.classList.remove('dragging');
            return;
        }
        if (!this.fingers.delete(e.pointerId)) return;
        if (this.fingers.size) {
            this.initial = null;
            this.velocity = { x: 0, z: 0 };
            return;
        }
        this.canvas.classList.remove('dragging');
        const p = { x: e.clientX, y: e.clientY };
        if (e.pointerType !== 'mouse' && !cancel && !this.multi && this.initial && Math.hypot(p.x - this.initial.x, p.y - this.initial.y) < 7) {
            if (this.lastTap && e.timeStamp - this.lastTap.time < 340 && Math.hypot(p.x - this.lastTap.p.x, p.y - this.lastTap.p.y) < 32) {
                const delta = this.offset(p, this.camera.distance());
                this.camera.move(delta.x, delta.z);
                this.camera.zoom(this.camera.clampZoom(this.camera.distance() * .58));
                this.lastTap = null;
            } else {
                this.lastTap = { p, time: e.timeStamp };
            }
            this.velocity = { x: 0, z: 0 };
        }
        if (cancel || this.multi || e.timeStamp - this.lastMove > 75) this.velocity = { x: 0, z: 0 };
        this.multi = false;
        this.initial = null;
    }

    update(dt: number) {
        if (this.fingers.size || this.mode === 'rotate' || Math.hypot(this.velocity.x, this.velocity.z) < .08) return;
        const fade = Math.exp(-12 * dt), travel = (1 - fade) / 12;
        this.camera.move(this.velocity.x * travel, this.velocity.z * travel);
        this.velocity.x *= fade;
        this.velocity.z *= fade;
    }
}
