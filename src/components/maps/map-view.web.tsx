/**
 * Web/Electron implementation of map components using mapbox-gl
 * This file is used on web and Electron platforms
 */
import 'mapbox-gl/dist/mapbox-gl.css';

import mapboxgl from 'mapbox-gl';
import React, { forwardRef, useCallback, useContext, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
// @ts-ignore - react-dom/client types may not be available
import { createRoot } from 'react-dom/client';

import { useDepartmentMapCenter } from '@/lib/map-center';
import { onMapboxAccessTokenChange } from '@/lib/mapbox-token';

import { bindWebMapPress, createWebCameraBridge, readWebCameraChange } from './web-camera-bridge';
import { findWebCameraDeclaration, renderReadyWebMapChildren, resolveWebCameraSettings, type WebCameraDeclaration } from './web-camera-settings';

// Keep mapbox-gl on the token in use (the built-in one, or the server-supplied one once Mapbox has verified
// it), now and on every change. The listener runs inside the token store's state change, before React
// re-renders a map with a style that needs the new token.
onMapboxAccessTokenChange((token) => {
  mapboxgl.accessToken = token;
});

// Prototype-level guard: mapbox-gl's pointer handlers (mouseover/mousemove) call
// Map#unproject synchronously from DOM events. During style load or map teardown the
// transform's elevation/terrain data can be half-initialized, which throws
// "Cannot read properties of undefined (reading '0')" deep in pointRayIntersection.
// The instance-level patch below doesn't cover every internal call path, so guard the
// prototype once for all instances and return a harmless coordinate on failure.
const mapPrototype = mapboxgl.Map.prototype as unknown as { unproject: (point: unknown) => unknown; __unprojectGuarded?: boolean };
if (!mapPrototype.__unprojectGuarded) {
  mapPrototype.__unprojectGuarded = true;
  const protoUnproject = mapPrototype.unproject;
  mapPrototype.unproject = function (point: unknown) {
    try {
      return protoUnproject.call(this, point);
    } catch {
      return new mapboxgl.LngLat(0, 0);
    }
  };
}

// Context to share map instance with child components
export const MapContext = React.createContext<any | null>(null);

// Context to share source ID from source components (ShapeSource, ImageSource, RasterSource) to layer children
const SourceContext = React.createContext<string | null>(null);

// StyleURL constants matching native Mapbox SDK
export const StyleURL = {
  Street: 'mapbox://styles/mapbox/streets-v12',
  Dark: 'mapbox://styles/mapbox/dark-v11',
  Light: 'mapbox://styles/mapbox/light-v11',
  Outdoors: 'mapbox://styles/mapbox/outdoors-v12',
  Satellite: 'mapbox://styles/mapbox/satellite-v9',
  SatelliteStreet: 'mapbox://styles/mapbox/satellite-streets-v12',
};

// UserTrackingMode enum matching native SDK
export enum UserTrackingMode {
  Follow = 'normal',
  FollowWithHeading = 'compass',
  FollowWithCourse = 'course',
}

// Access token setter for compatibility
export const setAccessToken = (token: string) => {
  mapboxgl.accessToken = token;
};

// --- Style conversion helpers ---

function toLinePaint(style: any) {
  const p: Record<string, any> = {};
  if (style?.lineColor !== undefined) p['line-color'] = style.lineColor;
  if (style?.lineWidth !== undefined) p['line-width'] = style.lineWidth;
  if (style?.lineOpacity !== undefined) p['line-opacity'] = style.lineOpacity;
  if (style?.lineDasharray !== undefined) p['line-dasharray'] = style.lineDasharray;
  if (style?.lineBlur !== undefined) p['line-blur'] = style.lineBlur;
  if (style?.lineOffset !== undefined) p['line-offset'] = style.lineOffset;
  return p;
}

function toLineLayout(style: any) {
  const l: Record<string, any> = {};
  if (style?.lineCap !== undefined) l['line-cap'] = style.lineCap;
  if (style?.lineJoin !== undefined) l['line-join'] = style.lineJoin;
  return l;
}

function toFillPaint(style: any) {
  const p: Record<string, any> = {};
  if (style?.fillColor !== undefined) p['fill-color'] = style.fillColor;
  if (style?.fillOpacity !== undefined) p['fill-opacity'] = style.fillOpacity;
  if (style?.fillOutlineColor !== undefined) p['fill-outline-color'] = style.fillOutlineColor;
  if (style?.fillPattern !== undefined) p['fill-pattern'] = style.fillPattern;
  return p;
}

function toCirclePaint(style: any) {
  const p: Record<string, any> = {};
  if (style?.circleRadius !== undefined) p['circle-radius'] = style.circleRadius;
  if (style?.circleColor !== undefined) p['circle-color'] = style.circleColor;
  if (style?.circleOpacity !== undefined) p['circle-opacity'] = style.circleOpacity;
  if (style?.circleStrokeColor !== undefined) p['circle-stroke-color'] = style.circleStrokeColor;
  if (style?.circleStrokeWidth !== undefined) p['circle-stroke-width'] = style.circleStrokeWidth;
  if (style?.circleStrokeOpacity !== undefined) p['circle-stroke-opacity'] = style.circleStrokeOpacity;
  if (style?.circleBlur !== undefined) p['circle-blur'] = style.circleBlur;
  return p;
}

function toSymbolPaint(style: any) {
  const p: Record<string, any> = {};
  if (style?.textColor !== undefined) p['text-color'] = style.textColor;
  if (style?.textHaloColor !== undefined) p['text-halo-color'] = style.textHaloColor;
  if (style?.textHaloWidth !== undefined) p['text-halo-width'] = style.textHaloWidth;
  if (style?.textOpacity !== undefined) p['text-opacity'] = style.textOpacity;
  if (style?.iconColor !== undefined) p['icon-color'] = style.iconColor;
  if (style?.iconOpacity !== undefined) p['icon-opacity'] = style.iconOpacity;
  return p;
}

function toSymbolLayout(style: any) {
  const l: Record<string, any> = {};
  if (style?.textField !== undefined) l['text-field'] = style.textField;
  if (style?.textSize !== undefined) l['text-size'] = style.textSize;
  if (style?.textFont !== undefined) l['text-font'] = style.textFont;
  if (style?.textOffset !== undefined) l['text-offset'] = style.textOffset;
  if (style?.textAnchor !== undefined) l['text-anchor'] = style.textAnchor;
  if (style?.textAllowOverlap !== undefined) l['text-allow-overlap'] = style.textAllowOverlap;
  if (style?.textIgnorePlacement !== undefined) l['text-ignore-placement'] = style.textIgnorePlacement;
  if (style?.textMaxWidth !== undefined) l['text-max-width'] = style.textMaxWidth;
  if (style?.iconImage !== undefined) l['icon-image'] = style.iconImage;
  if (style?.iconSize !== undefined) l['icon-size'] = style.iconSize;
  if (style?.iconAnchor !== undefined) l['icon-anchor'] = style.iconAnchor;
  if (style?.iconOffset !== undefined) l['icon-offset'] = style.iconOffset;
  if (style?.iconAllowOverlap !== undefined) l['icon-allow-overlap'] = style.iconAllowOverlap;
  if (style?.symbolPlacement !== undefined) l['symbol-placement'] = style.symbolPlacement;
  if (style?.symbolSpacing !== undefined) l['symbol-spacing'] = style.symbolSpacing;
  return l;
}

function toRasterPaint(style: any) {
  const p: Record<string, any> = {};
  if (style?.rasterOpacity !== undefined) p['raster-opacity'] = style.rasterOpacity;
  if (style?.rasterFadeDuration !== undefined) p['raster-fade-duration'] = style.rasterFadeDuration;
  if (style?.rasterBrightnessMin !== undefined) p['raster-brightness-min'] = style.rasterBrightnessMin;
  if (style?.rasterBrightnessMax !== undefined) p['raster-brightness-max'] = style.rasterBrightnessMax;
  if (style?.rasterSaturation !== undefined) p['raster-saturation'] = style.rasterSaturation;
  if (style?.rasterContrast !== undefined) p['raster-contrast'] = style.rasterContrast;
  return p;
}

// Safe layer/source removal helpers
function safeRemoveLayer(map: any, id: string) {
  try {
    if (map && !map.__removed && map.getLayer(id)) map.removeLayer(id);
  } catch {
    /* ignore */
  }
}

function safeRemoveSource(map: any, id: string) {
  try {
    if (map && !map.__removed && map.getSource(id)) map.removeSource(id);
  } catch {
    /* ignore */
  }
}

// MapView Props interface
interface MapViewProps {
  style?: React.CSSProperties;
  styleURL?: string;
  onDidFinishLoadingMap?: () => void;
  onPress?: (event: { type: 'Feature'; geometry: { type: 'Point'; coordinates: [number, number] }; properties: { screenPointX: number; screenPointY: number } }) => void;
  onCameraChanged?: (event: { properties: { isUserInteraction: boolean; center: [number, number]; zoom: number } }) => void;
  children?: React.ReactNode;
  testID?: string;
  logoEnabled?: boolean;
  attributionEnabled?: boolean;
  compassEnabled?: boolean;
  zoomEnabled?: boolean;
  rotateEnabled?: boolean;
  scrollEnabled?: boolean;
  pitchEnabled?: boolean;
  /** Initial center [lng, lat] passed to the map constructor so it starts at the right place */
  initialCenter?: [number, number];
  /** Initial zoom level passed to the map constructor */
  initialZoom?: number;
}

// MapView component
export const MapView = forwardRef<any, MapViewProps>(
  (
    {
      style,
      styleURL = StyleURL.Street,
      onDidFinishLoadingMap,
      onPress,
      onCameraChanged,
      children,
      testID,
      logoEnabled = false,
      attributionEnabled = false,
      compassEnabled = true,
      zoomEnabled = true,
      rotateEnabled = true,
      scrollEnabled = true,
      pitchEnabled = true,
      initialCenter,
      initialZoom,
    },
    ref
  ) => {
    const detachPressRef = useRef<(() => void) | null>(null);
    const onPressRef = useRef(onPress);
    onPressRef.current = onPress;
    const declaredCamera = findWebCameraDeclaration(children, Camera);
    const declaredSettings = resolveWebCameraSettings(declaredCamera ?? {});
    const cameraCenter = initialCenter ?? declaredSettings.centerCoordinate;
    const cameraZoom = initialZoom ?? declaredSettings.zoomLevel;
    const mapContainer = useRef<HTMLDivElement>(null);
    const map = useRef<any | null>(null);
    // The map whose style finished loading, and that style. Children render only while it is the style asked
    // for, so a style change unmounts them (taking their sources/layers off the old map) before the rebuild.
    const [loaded, setLoaded] = useState<{ map: any; style: string } | null>(null);
    const isLoaded = loaded !== null && loaded.style === styleURL;
    // The view of a map torn down for a style change, so its replacement opens where the user was.
    const carriedCameraRef = useRef<{ center: [number, number]; zoom: number; bearing: number; pitch: number } | null>(null);
    const [hasSize, setHasSize] = useState(false);
    // Reactive: department config can land after the map is constructed.
    const departmentCenter = useDepartmentMapCenter();
    const appliedDepartmentCenterRef = useRef<string | null>(null);
    const hasUserMovedRef = useRef(false);

    useImperativeHandle(ref, () => ({
      getMap: () => map.current,
    }));

    // Wait until the container has non-zero dimensions before initializing mapbox-gl.
    // Mapbox crashes with "null is not an object (evaluating 'r[3]')" in its
    // projection-matrix code when the container has 0×0 size.
    useEffect(() => {
      const el = mapContainer.current;
      if (!el) return;

      const check = () => {
        if (el.clientWidth > 0 && el.clientHeight > 0) {
          setHasSize(true);
          return true;
        }
        return false;
      };

      // Already has size (common path)
      if (check()) return;

      // Watch for layout via ResizeObserver
      const ro = new ResizeObserver(() => {
        if (check()) {
          ro.disconnect();
        }
      });
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    useEffect(() => {
      if (!hasSize || map.current || !mapContainer.current) return;

      // Double-check the container actually has layout dimensions.
      // mapbox-gl's projection matrix code will throw if the canvas is 0×0.
      const { clientWidth, clientHeight } = mapContainer.current;
      if (clientWidth === 0 || clientHeight === 0) return;

      const carriedCamera = carriedCameraRef.current;
      carriedCameraRef.current = null;
      const builtStyle = styleURL;

      try {
        // Use initialCenter/initialZoom if provided so the map starts at the
        // correct position without needing a programmatic camera move later.
        // A map rebuilt for a style change keeps the previous map's view instead.
        const startCenter = carriedCamera
          ? carriedCamera.center
          : cameraCenter && isFinite(cameraCenter[0]) && isFinite(cameraCenter[1])
            ? cameraCenter
            : ([departmentCenter.longitude, departmentCenter.latitude] as [number, number]); // Department center
        const startZoom = carriedCamera ? carriedCamera.zoom : cameraZoom != null && isFinite(cameraZoom) ? cameraZoom : 4;

        const newMap = new mapboxgl.Map({
          container: mapContainer.current,
          style: builtStyle,
          center: startCenter,
          zoom: startZoom,
          // Match the retained Unit web adapter: avoid globe ray-casting during
          // initial camera placement and pointer interaction; geography is unchanged.
          projection: 'mercator',
          ...(carriedCamera ? { bearing: carriedCamera.bearing, pitch: carriedCamera.pitch } : {}),
          attributionControl: attributionEnabled,
          logoPosition: logoEnabled ? 'bottom-left' : undefined,
          dragRotate: rotateEnabled,
          scrollZoom: zoomEnabled,
          dragPan: scrollEnabled,
          pitchWithRotate: pitchEnabled,
        });

        if (!logoEnabled) {
          // Hide logo via CSS if not enabled
          newMap.on('load', () => {
            const logoEl = mapContainer.current?.querySelector('.mapboxgl-ctrl-logo');
            if (logoEl) {
              (logoEl as HTMLElement).style.display = 'none';
            }
          });
        }

        if (compassEnabled) {
          newMap.addControl(new mapboxgl.NavigationControl({ showCompass: true, showZoom: false }), 'top-right');
        }

        const ensureMercator = () => {
          try {
            newMap.setProjection({ name: 'mercator' });
          } catch {
            // Compatibility with SDK versions without runtime projection switching.
          }
        };
        newMap.on('style.load', ensureMercator);
        newMap.on('load', () => {
          ensureMercator();
          setLoaded({ map: newMap, style: builtStyle });
          onDidFinishLoadingMap?.();
        });

        detachPressRef.current = bindWebMapPress(newMap, () => onPressRef.current);

        newMap.on('moveend', (e: any) => {
          // mapbox-gl propagates eventData from easeTo/flyTo into the event object.
          // We tag all programmatic camera moves with { _programmatic: true } so the
          // moveend handler can distinguish them from real user interactions.
          const wasUser = !e._programmatic;
          if (wasUser) {
            hasUserMovedRef.current = true;
          }
          const cameraChange = readWebCameraChange(newMap, wasUser);
          if (cameraChange) onCameraChanged?.(cameraChange);
        });

        map.current = newMap;

        // Patch unproject to gracefully handle NaN results.
        const origUnproject = newMap.unproject.bind(newMap);
        newMap.unproject = (point: unknown) => {
          try {
            return origUnproject(point);
          } catch {
            return new mapboxgl.LngLat(0, 0);
          }
        };

        // Patch easeTo / flyTo to catch "Invalid LngLat object: (NaN, NaN)" errors
        const origEaseTo = newMap.easeTo.bind(newMap);
        newMap.easeTo = function (options: any, eventData?: any) {
          try {
            return origEaseTo(options, eventData);
          } catch (e: any) {
            if (e?.message?.includes('Invalid LngLat')) return this;
            throw e;
          }
        };

        const origFlyTo = newMap.flyTo.bind(newMap);
        newMap.flyTo = function (options: any, eventData?: any) {
          try {
            return origFlyTo(options, eventData);
          } catch (e: any) {
            if (e?.message?.includes('Invalid LngLat')) return this;
            throw e;
          }
        };

        // Patch the internal _render method to gracefully handle zero-size containers.
        const origRender = newMap._render;
        if (typeof origRender === 'function') {
          newMap._render = function (...args: unknown[]) {
            try {
              // eslint-disable-next-line react/no-this-in-sfc
              const canvas = this.getCanvas?.();
              if (canvas && (canvas.width === 0 || canvas.height === 0)) {
                return this;
              }
              return origRender.apply(this, args);
            } catch {
              return this;
            }
          };
        }

        // Suppress non-fatal mapbox-gl error events
        newMap.on('error', (e: { error?: Error }) => {
          const msg = e.error?.message ?? '';
          if (msg.includes('Invalid LngLat')) return;
          console.warn('[MapView.web] mapbox-gl error:', e.error);
        });
      } catch (e) {
        console.warn('[MapView.web] Failed to initialize mapbox-gl:', e);
      }

      return () => {
        if (map.current) {
          detachPressRef.current?.();
          detachPressRef.current = null;
          const dyingMap = map.current;

          // A style change rebuilds the map; carry the view over to the replacement.
          try {
            const center = dyingMap.getCenter();
            carriedCameraRef.current = { center: [center.lng, center.lat], zoom: dyingMap.getZoom(), bearing: dyingMap.getBearing(), pitch: dyingMap.getPitch() };
          } catch {
            carriedCameraRef.current = null;
          }

          (dyingMap as any).__removed = true;
          map.current = null;

          // Stop pointer events from reaching mapbox's DOM handlers while the map is
          // torn down — a hover racing remove() can otherwise throw from half-destroyed
          // transform internals.
          try {
            const canvas = dyingMap.getCanvas();
            if (canvas) {
              canvas.style.pointerEvents = 'none';
            }
          } catch {
            // Canvas may already be gone
          }

          try {
            dyingMap.remove();
          } catch {
            // remove() can throw if an in-flight interaction is being processed —
            // the map is discarded either way.
          }
        }
        setLoaded(null);
      };
      // Rebuilt, not restyled, when the style changes: setStyle() drops every source and layer the children
      // added at runtime, and they never re-add themselves. A fresh map remounts them against the new style.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hasSize, styleURL]);

    // The constructor center is fixed at build time, and department config can land after that.
    // Recenter when it changes — but only when the caller pinned no initial center and the user
    // has not already moved the map themselves.
    useEffect(() => {
      if (!isLoaded || !map.current) return;
      if (cameraCenter && isFinite(cameraCenter[0]) && isFinite(cameraCenter[1])) return;
      if (declaredCamera?.bounds) return;
      if (hasUserMovedRef.current) return;

      const center = `${departmentCenter.longitude},${departmentCenter.latitude}`;
      if (appliedDepartmentCenterRef.current === center) return;
      appliedDepartmentCenterRef.current = center;

      // Tagged programmatic so moveend does not report this as a user interaction.
      map.current.easeTo({ center: [departmentCenter.longitude, departmentCenter.latitude], duration: 500 }, { _programmatic: true });
    }, [isLoaded, cameraCenter, declaredCamera?.bounds, departmentCenter.longitude, departmentCenter.latitude]);

    // Keep the map canvas in sync with container size changes.
    useEffect(() => {
      if (!map.current || !mapContainer.current) return;

      const safeResize = () => {
        const el = mapContainer.current;
        if (el && el.clientWidth > 0 && el.clientHeight > 0) {
          try {
            map.current?.resize();
          } catch {
            // ignore resize errors during teardown
          }
        }
      };

      safeResize();

      const ro = new ResizeObserver(() => safeResize());
      ro.observe(mapContainer.current);
      return () => ro.disconnect();
    }, [isLoaded]);

    return (
      <div
        ref={mapContainer}
        data-testid={testID}
        style={{
          width: '100%',
          height: '100%',
          position: 'relative',
          ...style,
          // Ensure the container is never zero-height on web
          minHeight: style?.height || style?.minHeight || 100,
        }}
      >
        <MapContext.Provider value={isLoaded ? loaded.map : null}>{renderReadyWebMapChildren(children, Camera, isLoaded)}</MapContext.Provider>
      </div>
    );
  }
);

MapView.displayName = 'MapView';

// Camera Props interface
interface CameraProps extends WebCameraDeclaration {
  ref?: React.Ref<any>;
  animationDuration?: number;
  animationMode?: string;
  followUserLocation?: boolean;
  followUserMode?: string;
  followZoomLevel?: number;
  followPitch?: number;
  /** Fit map to bounds: {ne: [lng, lat], sw: [lng, lat]} */
  bounds?: { ne: [number, number]; sw: [number, number] };
  /** Padding for bounds fitting */
  padding?: { paddingTop?: number; paddingBottom?: number; paddingLeft?: number; paddingRight?: number };
}

// Camera component
export const Camera = forwardRef<any, CameraProps>(
  (
    {
      defaultSettings,
      centerCoordinate: controlledCenter,
      zoomLevel: controlledZoom,
      heading: controlledHeading,
      pitch: controlledPitch,
      animationDuration = 1000,
      animationMode,
      followUserLocation,
      followZoomLevel,
      bounds,
      padding,
    },
    ref
  ) => {
    // Native defaultSettings are initial placement only. Async source updates use
    // controlled props or the ref, not a later replay of the default fallback.
    const initialDefaults = useRef(defaultSettings);
    const { centerCoordinate, zoomLevel, heading, pitch } = resolveWebCameraSettings({
      defaultSettings: initialDefaults.current,
      centerCoordinate: controlledCenter,
      zoomLevel: controlledZoom,
      heading: controlledHeading,
      pitch: controlledPitch,
    });
    const map = useContext(MapContext);
    const geolocateControl = useRef<any | null>(null);
    const initializedMap = useRef<any | null>(null);
    const [cameraReadyMap, setCameraReadyMap] = useState<any | null>(null);

    // This ref exists before map/style load so parent mount effects can queue their
    // source-specified recenter request instead of losing it through an absent ref.
    const bridgeRef = useRef<ReturnType<typeof createWebCameraBridge> | null>(null);
    if (!bridgeRef.current) bridgeRef.current = createWebCameraBridge();
    useImperativeHandle(
      ref,
      () => ({
        setCamera: bridgeRef.current!.setCamera,
        flyTo: bridgeRef.current!.flyTo,
        fitBounds: bridgeRef.current!.fitBounds,
      }),
      []
    );

    // Handle bounds prop (declarative camera fitting)
    useEffect(() => {
      if (!map || !bounds) return;

      const pad = padding ? { top: padding.paddingTop ?? 40, right: padding.paddingRight ?? 40, bottom: padding.paddingBottom ?? 40, left: padding.paddingLeft ?? 40 } : { top: 40, right: 40, bottom: 40, left: 40 };

      try {
        map.fitBounds(
          [
            [bounds.sw[0], bounds.sw[1]],
            [bounds.ne[0], bounds.ne[1]],
          ],
          { padding: pad, duration: animationDuration ?? 0 },
          { _programmatic: true }
        );
      } catch {
        // ignore projection errors
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, bounds, padding]);

    // Handle centerCoordinate / zoomLevel changes
    useEffect(() => {
      if (!map) return;

      if (centerCoordinate && centerCoordinate.length === 2 && isFinite(centerCoordinate[0]) && isFinite(centerCoordinate[1])) {
        if (initializedMap.current !== map) {
          // Passing `bearing: undefined`/`pitch: undefined` into jumpTo still invokes
          // mapbox-gl's bearing/rotation setters, which crash in _calcMatrices while
          // the transform's inverse projection matrix is null during initialization.
          // Only pass keys with real values.
          const cameraOptions: Record<string, unknown> = { center: centerCoordinate as [number, number] };
          if (zoomLevel !== undefined) cameraOptions.zoom = zoomLevel;
          if (heading !== undefined) cameraOptions.bearing = heading;
          if (pitch !== undefined) cameraOptions.pitch = pitch;
          const applyInitialCamera = () => {
            try {
              map.jumpTo(cameraOptions, { _programmatic: true });
              initializedMap.current = map;
              setCameraReadyMap(map);
              return true;
            } catch {
              return false;
            }
          };
          if (!applyInitialCamera()) {
            let rafId: number | undefined;
            let attempts = 0;
            const tick = () => {
              attempts += 1;
              if (applyInitialCamera() || attempts >= 120) return;
              rafId = requestAnimationFrame(tick);
            };
            rafId = requestAnimationFrame(tick);
            return () => {
              if (rafId !== undefined) cancelAnimationFrame(rafId);
            };
          }
          return;
        }

        const cameraOptions: Record<string, unknown> = {
          center: centerCoordinate as [number, number],
          duration: animationDuration,
        };
        if (zoomLevel !== undefined) cameraOptions.zoom = zoomLevel;
        if (heading !== undefined) cameraOptions.bearing = heading;
        if (pitch !== undefined) cameraOptions.pitch = pitch;

        try {
          if (animationMode === 'flyTo') {
            map.flyTo(cameraOptions, { _programmatic: true });
          } else {
            map.easeTo(cameraOptions, { _programmatic: true });
          }
        } catch {
          // Suppress projection-matrix errors during resize/transition
        }
      } else {
        // Bounds-only cameras have no default center to initialize first.
        setCameraReadyMap(map);
      }
    }, [map, centerCoordinate, zoomLevel, heading, pitch, animationDuration, animationMode]);

    useEffect(() => {
      const bridge = bridgeRef.current!;
      // Default placement may need a later animation-frame retry. Flush source
      // requests only after it succeeds, so that retry cannot overwrite the latest
      // incident/command-post recenter. A failed map is never treated as ready.
      bridge.setMap(cameraReadyMap === map ? map : null);
      return () => bridge.setMap(null);
    }, [map, cameraReadyMap]);

    // Handle followUserLocation
    useEffect(() => {
      if (!map || !followUserLocation) return;

      let triggerTimeoutId: any;

      if (!geolocateControl.current) {
        geolocateControl.current = new mapboxgl.GeolocateControl({
          positionOptions: { enableHighAccuracy: true },
          trackUserLocation: true,
          showUserHeading: true,
        });
        map.addControl(geolocateControl.current);
      }

      triggerTimeoutId = setTimeout(() => {
        geolocateControl.current?.trigger();
      }, 100);

      return () => {
        if (triggerTimeoutId) clearTimeout(triggerTimeoutId);
        if (geolocateControl.current) {
          try {
            map.removeControl(geolocateControl.current);
          } catch {
            // map may already be destroyed during route transitions
          }
          geolocateControl.current = null;
        }
      };
    }, [map, followUserLocation, followZoomLevel]);

    return null;
  }
);

Camera.displayName = 'Camera';

// PointAnnotation Props interface
interface PointAnnotationProps {
  id: string;
  coordinate: [number, number];
  title?: string;
  children?: React.ReactNode;
  anchor?: string | { x: number; y: number };
  onSelected?: () => void;
}

/**
 * Native anchors are fractional {x, y} offsets into the marker box; mapbox-gl takes a named anchor instead
 * ('center', 'bottom', 'top-left', ...). Measuring the element to turn the fraction into a pixel offset (the
 * previous approach) always read 0×0, because the marker's React root has not rendered when the marker is
 * created — so every pin ended up centered on its coordinate on web while native sat it on its bottom edge.
 * A string passes straight through (it is already a mapbox-gl anchor).
 */
export function toMarkerAnchor(anchor: string | { x: number; y: number } | undefined | null): string {
  if (typeof anchor === 'string') return anchor;
  if (!anchor || typeof anchor.x !== 'number' || typeof anchor.y !== 'number') return 'center';

  const vertical = anchor.y >= 0.75 ? 'bottom' : anchor.y <= 0.25 ? 'top' : '';
  const horizontal = anchor.x >= 0.75 ? 'right' : anchor.x <= 0.25 ? 'left' : '';

  if (vertical && horizontal) return `${vertical}-${horizontal}`;
  return vertical || horizontal || 'center';
}

// PointAnnotation component
export const PointAnnotation: React.FC<PointAnnotationProps> = ({ id, coordinate, title, children, anchor = { x: 0.5, y: 0.5 }, onSelected }) => {
  const map = useContext(MapContext);
  const markerRef = useRef<any | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const containerRootRef = useRef<any>(null);
  // mapbox-gl only takes the anchor when the marker is constructed, so a changed anchor rebuilds the marker. Keyed on
  // the named anchor (a string), not the anchor object, which callers allocate afresh on every render.
  const markerAnchor = toMarkerAnchor(anchor);

  // Create marker when map/id/anchor are available
  useEffect(() => {
    if (!map || !coordinate) return;

    const container = document.createElement('div');
    container.style.cursor = 'pointer';
    containerRef.current = container;

    const root = createRoot(container);
    containerRootRef.current = root;

    const markerOptions: any = { element: container, anchor: markerAnchor };

    markerRef.current = new mapboxgl.Marker(markerOptions).setLngLat(coordinate).addTo(map);

    if (title) {
      markerRef.current.setPopup(new mapboxgl.Popup().setText(title));
    }

    return () => {
      if (containerRootRef.current) {
        containerRootRef.current.unmount();
        containerRootRef.current = null;
      }
      markerRef.current?.remove();
      markerRef.current = null;
      containerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, id, markerAnchor]);

  // Update coordinate when it changes
  useEffect(() => {
    if (markerRef.current && coordinate && coordinate.length === 2 && isFinite(coordinate[0]) && isFinite(coordinate[1])) {
      markerRef.current.setLngLat(coordinate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordinate?.[0], coordinate?.[1]]);

  // Render children into the marker's React root (again into a rebuilt marker's fresh root)
  useEffect(() => {
    if (containerRootRef.current && children) {
      containerRootRef.current.render(<>{children}</>);
    }
  }, [children, map, id, markerAnchor]);

  // Update click handler (and bind it to a rebuilt marker's new element)
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !onSelected) return;

    container.addEventListener('click', onSelected);
    return () => {
      container.removeEventListener('click', onSelected);
    };
  }, [onSelected, map, id, markerAnchor]);

  return null;
};

// UserLocation component - handled by GeolocateControl in Camera
export const UserLocation: React.FC<{ visible?: boolean; showsUserHeadingIndicator?: boolean }> = ({ visible = true, showsUserHeadingIndicator = true }) => {
  const map = useContext(MapContext);

  useEffect(() => {
    if (!map || !visible) return;

    const geolocate = new mapboxgl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
      showUserHeading: showsUserHeadingIndicator,
    });

    map.addControl(geolocate);

    if (map.loaded()) {
      geolocate.trigger();
    } else {
      const onMapLoad = () => {
        geolocate.trigger();
      };
      map.on('load', onMapLoad);

      return () => {
        try {
          map.off('load', onMapLoad);
          map.removeControl(geolocate);
        } catch {
          /* map may already be destroyed */
        }
      };
    }

    return () => {
      try {
        map.removeControl(geolocate);
      } catch {
        /* map may already be destroyed */
      }
    };
  }, [map, visible, showsUserHeadingIndicator]);

  return null;
};

interface MarkerViewProps {
  id?: string;
  coordinate: [number, number];
  children?: React.ReactNode;
  /** Same fractional anchor as native MarkerView ({ x: 0.5, y: 1 } = bottom-center on the coordinate); default center. */
  anchor?: { x: number; y: number };
  /** Native-only collision flag; DOM markers always overlap, so it is accepted and ignored here. */
  allowOverlap?: boolean;
}

// MarkerView component
export const MarkerView: React.FC<MarkerViewProps> = ({ id, coordinate, children, anchor }) => {
  // The id keys the underlying mapbox-gl marker, so it has to stay stable while the marker moves:
  // PointAnnotation then just calls setLngLat. An id derived from the coordinate tore the marker
  // (and its React root) down and rebuilt it on every live position update.
  const fallbackId = useId();
  return (
    <PointAnnotation id={id ?? `marker-${fallbackId}`} coordinate={coordinate} anchor={anchor}>
      {children}
    </PointAnnotation>
  );
};

// --- Source components ---

interface ShapeSourceProps {
  id: string;
  shape?: GeoJSON.GeoJSON | null;
  children?: React.ReactNode;
  onPress?: (event: { features: any[] }) => void;
}

/**
 * ShapeSource — adds a GeoJSON source to the map and provides its ID to child layers via SourceContext.
 * Layers (LineLayer, FillLayer, etc.) wait for sourceReady before adding themselves.
 */
export const ShapeSource: React.FC<ShapeSourceProps> = ({ id, shape, children, onPress }) => {
  const map = useContext(MapContext);
  const [sourceReady, setSourceReady] = useState(false);
  // Use a ref so the click handler always sees the latest onPress without re-registering
  const onPressRef = useRef(onPress);
  onPressRef.current = onPress;

  // Add/update GeoJSON source
  useEffect(() => {
    if (!map) return;

    const data: GeoJSON.GeoJSON = shape || { type: 'FeatureCollection', features: [] };

    try {
      if (map.getSource(id)) {
        (map.getSource(id) as any).setData(data);
      } else {
        map.addSource(id, { type: 'geojson', data });
      }
      setSourceReady(true);
    } catch (e) {
      console.warn('[ShapeSource] Failed to add source:', id, e);
    }

    return () => {
      setSourceReady(false);
      // Defer source removal so child layer cleanups run first
      setTimeout(() => safeRemoveSource(map, id), 0);
    };
  }, [map, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Update source data when shape changes (without removing/re-adding source)
  useEffect(() => {
    if (!map || !sourceReady) return;
    try {
      const src = map.getSource(id) as any;
      if (src) src.setData(shape || { type: 'FeatureCollection', features: [] });
    } catch {
      /* ignore */
    }
  }, [map, id, shape, sourceReady]);

  // Feature click handler — queries rendered features from this source
  useEffect(() => {
    if (!map || !onPress) return;

    const handleClick = (e: any) => {
      if (!onPressRef.current) return;
      const pt = e.point;
      const bbox: [[number, number], [number, number]] = [
        [pt.x - 8, pt.y - 8],
        [pt.x + 8, pt.y + 8],
      ];
      try {
        const features = map.queryRenderedFeatures(bbox).filter((f: any) => f.source === id);
        if (features.length > 0) onPressRef.current({ features });
      } catch {
        /* ignore */
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [map, id, onPress]);

  return <SourceContext.Provider value={sourceReady ? id : null}>{children}</SourceContext.Provider>;
};

interface ImageSourceProps {
  id: string;
  url: string;
  coordinates: [[number, number], [number, number], [number, number], [number, number]];
  children?: React.ReactNode;
}

/**
 * ImageSource — overlays a georeferenced image on the map.
 * Coordinates: [NW, NE, SE, SW] as [lng, lat] pairs.
 */
export const ImageSource: React.FC<ImageSourceProps> = ({ id, url, coordinates, children }) => {
  const map = useContext(MapContext);
  const [sourceReady, setSourceReady] = useState(false);

  useEffect(() => {
    if (!map || !url) return;

    try {
      if (map.getSource(id)) {
        (map.getSource(id) as any).updateImage({ url, coordinates });
      } else {
        map.addSource(id, { type: 'image', url, coordinates });
      }
      setSourceReady(true);
    } catch (e) {
      console.warn('[ImageSource] Failed to add source:', id, e);
    }

    return () => {
      setSourceReady(false);
      setTimeout(() => safeRemoveSource(map, id), 0);
    };
  }, [map, id, url]); // eslint-disable-line react-hooks/exhaustive-deps

  // Update coordinates if they change
  useEffect(() => {
    if (!map || !sourceReady) return;
    try {
      (map.getSource(id) as any)?.updateImage({ url, coordinates });
    } catch {
      /* ignore */
    }
  }, [map, id, url, coordinates, sourceReady]);

  return <SourceContext.Provider value={sourceReady ? id : null}>{children}</SourceContext.Provider>;
};

interface RasterSourceProps {
  id: string;
  tileUrlTemplates?: string[];
  tileSize?: number;
  children?: React.ReactNode;
}

/**
 * RasterSource — adds a raster tile source to the map.
 */
export const RasterSource: React.FC<RasterSourceProps> = ({ id, tileUrlTemplates, tileSize = 256, children }) => {
  const map = useContext(MapContext);
  const [sourceReady, setSourceReady] = useState(false);

  useEffect(() => {
    if (!map || !tileUrlTemplates?.length) return;

    try {
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'raster', tiles: tileUrlTemplates, tileSize });
      }
      setSourceReady(true);
    } catch (e) {
      console.warn('[RasterSource] Failed to add source:', id, e);
    }

    return () => {
      setSourceReady(false);
      setTimeout(() => safeRemoveSource(map, id), 0);
    };
  }, [map, id, tileUrlTemplates, tileSize]); // eslint-disable-line react-hooks/exhaustive-deps

  return <SourceContext.Provider value={sourceReady ? id : null}>{children}</SourceContext.Provider>;
};

// --- Layer components ---

interface LayerProps {
  id: string;
  style?: any;
}

/**
 * LineLayer — renders line geometry from the parent ShapeSource.
 */
export const LineLayer: React.FC<LayerProps> = ({ id, style }) => {
  const map = useContext(MapContext);
  const sourceId = useContext(SourceContext); // null until source is ready

  useEffect(() => {
    if (!map || !sourceId) return;

    if (!map.getLayer(id)) {
      try {
        map.addLayer({ id, type: 'line', source: sourceId, paint: toLinePaint(style), layout: toLineLayout(style) });
      } catch (e) {
        console.warn('[LineLayer] Failed to add layer:', id, e);
      }
    }

    return () => safeRemoveLayer(map, id);
  }, [map, sourceId, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Update paint when style changes
  useEffect(() => {
    if (!map || !sourceId || !map.getLayer(id)) return;
    try {
      const paint = toLinePaint(style);
      Object.entries(paint).forEach(([key, val]) => map.setPaintProperty(id, key, val));
      const layout = toLineLayout(style);
      Object.entries(layout).forEach(([key, val]) => map.setLayoutProperty(id, key, val));
    } catch {
      /* ignore */
    }
  }, [map, sourceId, id, style]);

  return null;
};

/**
 * FillLayer — renders fill/polygon geometry from the parent ShapeSource.
 */
export const FillLayer: React.FC<LayerProps> = ({ id, style }) => {
  const map = useContext(MapContext);
  const sourceId = useContext(SourceContext);

  useEffect(() => {
    if (!map || !sourceId) return;

    if (!map.getLayer(id)) {
      try {
        map.addLayer({ id, type: 'fill', source: sourceId, paint: toFillPaint(style) });
      } catch (e) {
        console.warn('[FillLayer] Failed to add layer:', id, e);
      }
    }

    return () => safeRemoveLayer(map, id);
  }, [map, sourceId, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!map || !sourceId || !map.getLayer(id)) return;
    try {
      const paint = toFillPaint(style);
      Object.entries(paint).forEach(([key, val]) => map.setPaintProperty(id, key, val));
    } catch {
      /* ignore */
    }
  }, [map, sourceId, id, style]);

  return null;
};

/**
 * CircleLayer — renders point geometry as circles from the parent ShapeSource.
 */
export const CircleLayer: React.FC<LayerProps> = ({ id, style }) => {
  const map = useContext(MapContext);
  const sourceId = useContext(SourceContext);

  useEffect(() => {
    if (!map || !sourceId) return;

    if (!map.getLayer(id)) {
      try {
        map.addLayer({ id, type: 'circle', source: sourceId, paint: toCirclePaint(style) });
      } catch (e) {
        console.warn('[CircleLayer] Failed to add layer:', id, e);
      }
    }

    return () => safeRemoveLayer(map, id);
  }, [map, sourceId, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!map || !sourceId || !map.getLayer(id)) return;
    try {
      const paint = toCirclePaint(style);
      Object.entries(paint).forEach(([key, val]) => map.setPaintProperty(id, key, val));
    } catch {
      /* ignore */
    }
  }, [map, sourceId, id, style]);

  return null;
};

/**
 * SymbolLayer — renders labels and icons from the parent ShapeSource.
 */
export const SymbolLayer: React.FC<LayerProps> = ({ id, style }) => {
  const map = useContext(MapContext);
  const sourceId = useContext(SourceContext);

  useEffect(() => {
    if (!map || !sourceId) return;

    if (!map.getLayer(id)) {
      try {
        map.addLayer({ id, type: 'symbol', source: sourceId, paint: toSymbolPaint(style), layout: toSymbolLayout(style) });
      } catch (e) {
        console.warn('[SymbolLayer] Failed to add layer:', id, e);
      }
    }

    return () => safeRemoveLayer(map, id);
  }, [map, sourceId, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!map || !sourceId || !map.getLayer(id)) return;
    try {
      const paint = toSymbolPaint(style);
      Object.entries(paint).forEach(([key, val]) => map.setPaintProperty(id, key, val));
      const layout = toSymbolLayout(style);
      Object.entries(layout).forEach(([key, val]) => map.setLayoutProperty(id, key, val));
    } catch {
      /* ignore */
    }
  }, [map, sourceId, id, style]);

  return null;
};

/**
 * RasterLayer — renders raster tiles or image overlays from the parent ImageSource/RasterSource.
 */
export const RasterLayer: React.FC<LayerProps> = ({ id, style }) => {
  const map = useContext(MapContext);
  const sourceId = useContext(SourceContext);

  useEffect(() => {
    if (!map || !sourceId) return;

    if (!map.getLayer(id)) {
      try {
        map.addLayer({ id, type: 'raster', source: sourceId, paint: toRasterPaint(style) });
      } catch (e) {
        console.warn('[RasterLayer] Failed to add layer:', id, e);
      }
    }

    return () => safeRemoveLayer(map, id);
  }, [map, sourceId, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!map || !sourceId || !map.getLayer(id)) return;
    try {
      const paint = toRasterPaint(style);
      Object.entries(paint).forEach(([key, val]) => map.setPaintProperty(id, key, val));
    } catch {
      /* ignore */
    }
  }, [map, sourceId, id, style]);

  return null;
};

// Passthrough / no-op components for API compatibility
export const Images: React.FC<any> = () => null;
export const Callout: React.FC<any> = ({ children }) => <>{children}</>;

// Default export matching native structure
export default {
  MapView,
  Camera,
  PointAnnotation,
  UserLocation,
  MarkerView,
  ShapeSource,
  SymbolLayer,
  CircleLayer,
  LineLayer,
  FillLayer,
  Images,
  Callout,
  RasterLayer,
  RasterSource,
  ImageSource,
  StyleURL,
  UserTrackingMode,
  setAccessToken,
};
