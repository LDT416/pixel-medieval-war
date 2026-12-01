declare module 'd3-geo-projection' {
  import type { GeoProjection } from 'd3-geo';
  export interface GeoBonneProjection extends GeoProjection {
    parallel(): number;
    parallel(angle: number): this;
  }
  export function geoBonne(): GeoBonneProjection;
}
