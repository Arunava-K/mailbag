/**
 * A damped spring for pointer-driven motion. It always starts from the live value
 * and keeps its velocity when retargeted, so an interrupted move never jumps.
 * Draw from `onChange` (write to the DOM through refs, not React state).
 */
export interface SpringTo {
  /** seconds for one undamped cycle: lower is snappier */
  response?: number;
  /** 1 = no overshoot */
  damping?: number;
  /** units per second; omit to keep the current velocity */
  velocity?: number;
  /** runs once the value reaches this target (not if it is retargeted first) */
  onRest?: () => void;
}

export interface Spring {
  readonly value: number;
  to(target: number, options?: SpringTo): void;
  /** jump there, dropping velocity and any pending onRest */
  set(value: number): void;
  /** freeze where it is */
  stop(): void;
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const STEP = 0.002;

/** `precision`: how close (in the value's units) counts as arrived. */
export function spring(initial: number, onChange: (value: number) => void, precision = 0.2): Spring {
  let value = initial;
  let target = initial;
  let velocity = 0;
  let stiffness = 0;
  let drag = 0;
  let frame = 0;
  let last = 0;
  let done: (() => void) | undefined;

  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    velocity = 0;
    done = undefined;
  };
  const set = (v: number) => {
    stop();
    value = target = v;
    onChange(value);
  };

  const step = (now: number) => {
    // Fixed sub-steps keep it stable; the cap stops a background tab from catching up in one leap.
    for (let left = Math.min(0.032, Math.max(0, (now - last) / 1000)); left > 0; left -= STEP) {
      velocity += (-stiffness * (value - target) - drag * velocity) * STEP;
      value += velocity * STEP;
    }
    last = now;
    if (Math.abs(value - target) < precision && Math.abs(velocity) < precision * 20) {
      const rest = done;
      set(target);
      rest?.();
      return;
    }
    onChange(value);
    frame = requestAnimationFrame(step);
  };

  return {
    get value() {
      return value;
    },
    to(next, { response = 0.35, damping = 1, velocity: v, onRest } = {}) {
      if (reducedMotion()) {
        set(next);
        onRest?.();
        return;
      }
      target = next;
      done = onRest;
      if (v !== undefined) velocity = v;
      stiffness = ((2 * Math.PI) / response) ** 2;
      drag = (4 * Math.PI * damping) / response;
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(step);
      }
    },
    set,
    stop,
  };
}

/** How much further a flick at `velocity` (units per second) would coast. */
export function project(velocity: number): number {
  const decay = 0.99;
  return ((velocity / 1000) * decay) / (1 - decay);
}

/** Resistance past an edge: `overshoot` grows ever more slowly, never reaching `dimension`. */
export function rubberband(overshoot: number, dimension: number, constant = 0.35): number {
  const x = Math.abs(overshoot);
  return (Math.sign(overshoot) * (x * dimension * constant)) / (dimension + constant * x);
}
