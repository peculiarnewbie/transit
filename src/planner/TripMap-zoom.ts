import {
  DomEvent,
  type LatLng,
  type LatLngBoundsExpression,
  type Map as LeafletMap,
  type Point,
} from "leaflet";

// Leaflet 1.9 drops setZoomAround calls during an animated zoom. Use the
// same continuous movement hooks as its touch handler, so the renderer
// transforms existing layers without fetching a grid on every wheel event.
interface PinchMap extends LeafletMap {
  _stop(): void;
  _moveStart(zoom: boolean, noMoveStart: boolean): void;
  _move(center: LatLng, zoom: number, data: { pinch: true; round: false }): void;
  _moveEnd(zoom: boolean): void;
  _limitCenter(center: LatLng, zoom: number, bounds?: LatLngBoundsExpression): LatLng;
  _animatingZoom?: boolean;
}

export function wheelZoom(map: LeafletMap) {
  const camera = map as PinchMap;
  if (
    !camera._stop ||
    !camera._move ||
    !camera._limitCenter ||
    !camera._moveStart ||
    !camera._moveEnd
  )
    return () => {};
  map.scrollWheelZoom.disable();
  const host = map.getContainer();
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let frame = 0;
  let target = 0;
  let previous = 0;
  let lastInput = 0;
  let pointer: Point;
  let anchor: LatLng;

  const finish = () => {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    // A regular zoom event lets GridLayer choose the final integer tile level.
    map.fire("zoom");
    camera._moveEnd(true);
  };
  const tick = (time: number) => {
    const current = map.getZoom();
    const elapsed = Math.max(1, time - previous);
    previous = time;
    const done = time - lastInput >= 80;
    const zoom =
      reduced.matches || done ? target : target + (current - target) * Math.exp(-elapsed / 28);
    if (zoom !== current) {
      const offset = pointer.subtract(map.getSize().divideBy(2));
      const center = map.unproject(map.project(anchor, zoom).subtract(offset), zoom);
      camera._move(camera._limitCenter(center, zoom, map.options.maxBounds), zoom, {
        pinch: true,
        round: false,
      });
    }
    if (done) finish();
    else frame = requestAnimationFrame(tick);
  };

  const wheel = (event: WheelEvent) => {
    const delta = DomEvent.getWheelDelta(event);
    if (!delta) return;
    DomEvent.stop(event);
    if (camera._animatingZoom) return;
    const change = Math.max(-1, Math.min(1, delta / (event.ctrlKey ? 55 : 160)));
    const next = Math.max(
      map.getMinZoom(),
      Math.min(map.getMaxZoom(), (frame ? target : map.getZoom()) + change),
    );
    if (!frame && next === map.getZoom()) return;
    const point = map.mouseEventToContainerPoint(event);
    if (!frame || !point.equals(pointer)) {
      pointer = point;
      anchor = map.containerPointToLatLng(point);
    }
    target = next;
    lastInput = performance.now();
    if (!frame) {
      camera._stop();
      camera._moveStart(true, false);
      previous = lastInput - 12;
      frame = requestAnimationFrame(tick);
    }
  };
  // A drag, double click or programmatic fit takes precedence over inertia.
  host.addEventListener("wheel", wheel, { passive: false });
  host.addEventListener("pointerdown", finish, true);
  map.on("movestart", finish);
  return () => {
    cancelAnimationFrame(frame);
    host.removeEventListener("wheel", wheel);
    host.removeEventListener("pointerdown", finish, true);
    map.off("movestart", finish);
  };
}
