// Every dataset GeoTally can report. To add one, put its GeoTIFF (EPSG:4326)
// in data/ and add an entry here.
//
//   group  "people" or "livestock": where the result is shown
//   kind   "count"   cell values are totals and are added up
//          "density" cell values are per km² and are multiplied by cell area
//   scale  optional; cell values are multiplied by this (population is stored
//          as tenths of a person to keep the file small)
//   tiles  optional summary file for large tiled rasters. Create it with
//          tools/make_tiles.py so big polygons don't download the whole file.
export const DATASETS = [
  { id: "people", group: "people", label: "People", kind: "count", scale: 0.1, decimals: 0,
    file: "data/population-2025.tif", tiles: "data/population-2025.tiles.json" },
  { id: "chicken", group: "livestock", label: "Chickens", kind: "density", decimals: 0, file: "data/chicken.tif" },
  { id: "goats", group: "livestock", label: "Goats", kind: "density", decimals: 0, file: "data/goats.tif" },
  { id: "cattle", group: "livestock", label: "Cattle", kind: "density", decimals: 0, file: "data/cattle.tif" },
  { id: "buffalo", group: "livestock", label: "Buffalo", kind: "density", decimals: 0, file: "data/buffalo.tif" },
  { id: "sheep", group: "livestock", label: "Sheep", kind: "density", decimals: 0, file: "data/sheep.tif" },
  { id: "all", group: "livestock", label: "All livestock", unit: "LU", kind: "density", decimals: 0, file: "data/livestock_all.tif" },
];

// The dataset whose filled cells decide what counts as covered.
export const COVERAGE_DATASET = "people";
