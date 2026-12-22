export interface MapPlace {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
}

export interface MapMarker {
  id: string;
  name: string;
  /** position of the branch in the list, starting at 1 */
  number: number;
  /** percentage inside the sketch */
  x: number;
  y: number;
}

const SCALE = 20;
const COS_LATITUDE = 0.959; // cos(16.5°): keeps the country's proportions

export const projectPlace = (latitude: number, longitude: number) => ({
  x: (longitude + 70) * COS_LATITUDE * SCALE,
  y: (-9.4 - latitude) * SCALE,
});

/** Simplified border of Bolivia (longitude, latitude), enough for a silhouette. */
const BORDER: readonly (readonly [number, number])[] = [
  [-69.6, -11.0],
  [-68.7, -11.0],
  [-67.7, -10.7],
  [-66.6, -9.9],
  [-65.4, -9.7],
  [-65.3, -10.8],
  [-65.0, -11.7],
  [-63.9, -12.5],
  [-63.0, -12.7],
  [-61.9, -13.5],
  [-61.0, -13.5],
  [-60.4, -13.9],
  [-60.5, -15.1],
  [-60.2, -15.5],
  [-60.2, -16.3],
  [-58.4, -16.3],
  [-58.4, -17.2],
  [-57.8, -17.6],
  [-57.5, -18.2],
  [-57.7, -19.0],
  [-58.2, -19.8],
  [-58.2, -20.2],
  [-59.1, -19.3],
  [-60.0, -19.3],
  [-61.8, -19.6],
  [-62.3, -20.6],
  [-62.3, -22.1],
  [-62.8, -22.0],
  [-63.9, -22.0],
  [-64.3, -22.9],
  [-64.6, -22.2],
  [-65.0, -22.1],
  [-65.8, -22.1],
  [-66.3, -21.8],
  [-67.2, -22.8],
  [-67.9, -22.9],
  [-68.2, -21.5],
  [-68.8, -20.4],
  [-68.4, -19.4],
  [-69.0, -19.0],
  [-69.5, -18.2],
  [-69.3, -17.9],
  [-69.6, -17.3],
  [-69.0, -16.6],
  [-69.4, -15.6],
  [-69.2, -15.2],
  [-68.9, -14.2],
  [-69.0, -13.6],
  [-68.7, -12.5],
];

export const BOLIVIA_OUTLINE = `M${BORDER.map(([longitude, latitude]) => {
  const { x, y } = projectPlace(latitude, longitude);
  return `${x.toFixed(1)} ${y.toFixed(1)}`;
}).join('L')}Z`;

/** Margin of the sketch, in percent, so no marker touches the edge. */
const MARGIN = 18;

/**
 * Places the branches that have coordinates inside a square, keeping their relative position (north up). One point, or several at the
 * same spot, sits in the middle. `number` is the place's position in the full list, so markers match the cards beside the map.
 */
export function relativePositions(places: readonly MapPlace[]): MapMarker[] {
  const located = places.flatMap((place, index) =>
    place.latitude === null || place.longitude === null
      ? []
      : [
          {
            id: place.id,
            name: place.name,
            number: index + 1,
            east: place.longitude * COS_LATITUDE,
            north: place.latitude,
          },
        ],
  );
  if (!located.length) return [];
  const east = located.map((p) => p.east);
  const north = located.map((p) => p.north);
  const span = Math.max(Math.max(...east) - Math.min(...east), Math.max(...north) - Math.min(...north));
  const middleEast = (Math.max(...east) + Math.min(...east)) / 2;
  const middleNorth = (Math.max(...north) + Math.min(...north)) / 2;
  const reach = 100 - 2 * MARGIN;
  return located.map(({ id, name, number, east: e, north: n }) => ({
    id,
    name,
    number,
    x: span ? 50 + ((e - middleEast) / span) * reach : 50,
    y: span ? 50 - ((n - middleNorth) / span) * reach : 50,
  }));
}
