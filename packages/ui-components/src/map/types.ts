import type { Bounds, Region } from './regions';
import type { Point } from './coordinates';

/** What the website's owner set up (server: system_settings/map_source.py). */
export interface MapSource { provider: 'tianditu'; key: string; approval: string }
export type MapLook = 'plan' | 'photo';

/** Things on the map, in WGS 84. Each feature needs `properties.id`; `pick` and `hover` give it back. */
export interface MapLayer {
  id: string;
  kind: 'point' | 'line' | 'area';
  data: { type: 'FeatureCollection'; features: readonly { type: 'Feature'; properties: { id: string; [key: string]: unknown }; geometry: { type: string; coordinates: unknown } }[] };
  /** A colour, or the name of the property that holds the colour of each feature as `{ of: 'colour' }`. */
  color: string | { of: string };
  /** Line width, or the size of a point, in pixels. */
  width?: number;
  dashed?: boolean;
  /** Address of a picture for points; without one they are dots. */
  icon?: string;
  /** From which zoom to which it is shown: 4 shows the country, 6 a province, 9 a city, 15 a place. */
  minZoom?: number;
  maxZoom?: number;
  hidden?: boolean;
  /** Points close together become one with their number, separately in each layer. */
  grouped?: boolean;
}
/** After every movement. `provinces`: codes of all provinces whose extent touches the view, to load data by. `byHand`: the user moved the map, not the page. */
export interface MapView { region: Region; provinces: readonly string[]; bounds: Bounds; zoom: number; byHand: boolean }
export interface Picked { layer: string; id: string; at: Point }
/** A place with a label of its own; what it looks like is up to the page (slot `mark`). For up to a few hundred. */
export interface MapMark { id: string; at: Point }
